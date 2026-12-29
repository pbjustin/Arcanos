import type { TrinityStructuredOutputContract } from '@core/logic/trinityTypes.js';
import { gamingPassageClaimsServiceActivity } from '@core/logic/trinityHonesty.js';
import { gamingClearHash } from '@shared/gaming/gamingClearPolicy.js';
import type { GamingClaimDelivery } from '@shared/gaming/gamingPresentedAnswerBinding.js';
import { gamingBlockDependsOn, gamingInstructs, gamingPassageLabel, gamingPassageRelates, gamingReadingPassages, gamingReadingSentences, gamingReportsChange, gamingSameWord,
  gamingStorySentences, hideGamingSentences, omitGamingSentences, printGamingPassage, readGamingRecords,
  type GamingReadingBlock, type GamingReadingPassage, type GamingSentencePlace } from '@shared/gaming/gamingReadingPassages.js';
import { gamingPremiseSentences, gamingSentenceRefutes } from '@shared/gaming/gamingStatementSupport.js';
import { gamingAmountsDisagree, gamingChangeOverrides, gamingNamesSideBySide, gamingQuestionParts, gamingQuestionSubject, gamingStatementIsSibling, gamingStatementsDisagree } from '@shared/gaming/gamingReadingQuestion.js';
import { gamingPassagesAnswer, isGamingSeries, orderGamingSeries, readGamingAskedParts, readGamingPartAnalyses } from '@shared/gaming/gamingAnswerFit.js';
import { buildGamingRequestRequirements, gamingSourceTopicTerms, gamingTermCoverage, type GamingRetrievalPolicyInput } from '@shared/gaming/gamingRetrievalPolicy.js';
import type { GamingStoredKnowledgeContext } from '@shared/gaming/gamingStoredEvidenceCore.js';
import type { GamingCitationResolution, GamingClaimCounts, GamingClaimRejectionReason } from '@shared/gaming/liveValidationObservation.js';
import { isGamingPassagePrintable, isGamingSourcePartiallyExtracted, withoutGamingSourceDates, type GamingEvidenceClaims } from './gamingAnswerIntegrity.js';
import { gamingSelectionRejection } from './gamingEvidenceSelection.js';
import { asksOnlyForGamingReview, compareGamingProposalItem, compareGamingSelection, gamingNamesLeftOut, printGamingProposalReview, type GamingProposal } from './gamingProposalReview.js';
import { asksForGamingChoice, explicitGamingContext, gamingAdviceSchema, GAMING_ADVICE_INSTRUCTIONS, GAMING_REVIEW_PART, judgeGamingAdvice, printGamingRecommendation, quotesGamingPlayer, readGamingAdvice,
  refusedGamingAdvice, type GamingAdvice, type GamingPremise, type GamingStanding } from './gamingRecommendation.js';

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
const ANSWERED = ['fully', 'partly', 'not_stated'] as const;
type Answered = typeof ANSWERED[number];
/** What the reply says about a statement of a draft and the passages that it names for it. The server gives a verdict of its own only where their words show it. */
const VIEWS = ['agrees', 'conflicts', 'limits', 'none'] as const;

/** The records of one page, read as blocks. Structured rows are one block each. */
interface Page { source: number; blocks: GamingReadingBlock[]; partly: boolean }
interface Passage extends GamingReadingPassage { id: string; page: Page; label?: string; rank: number }
/** What an answer says about submitted pages that were read but not confirmed to be about the game and edition. */
export function gamingUnconfirmedPagesNotice(count: number): string {
  return count > 1 ? 'Other submitted pages were not used, because ARCANOS could not confirm that they are about this game and edition. They can say something different.'
    : 'Another submitted page was not used, because ARCANOS could not confirm that it is about this game and edition. It can say something different.';
}

/** Sentences of a passage that are only printed when the reply asks for them. */
interface StoryEntry { item: Passage; places: readonly GamingSentencePlace[] }
/** What the model sees of a page. Only a row with an id can be chosen. */
interface Row { source: number; id?: string; title?: string; heading?: string; text?: string; shown_if_kept?: Record<string, string>; context?: true }
interface Reply { parts: Array<{ evidenceIds: string[]; answered: Answered }>; disagreeing: string[]; keep: string[]; draft: string[][]; views: Array<typeof VIEWS[number] | undefined>; advice: GamingAdvice[] }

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
 * Whether a fact that the strict route prints alone stands beside a sentence
 * that corrects or limits it, or against another accepted page.
 */
export function gamingFactNeedsItsPage(input: GamingRetrievalPolicyInput, facts: ReadonlyArray<{ effect?: string; source: number }>,
  pages: ReadonlyArray<{ source: number; title?: string; text: string }>): boolean {
  const subject = gamingQuestionSubject(input.prompt, input.game);
  const headings = (source: number) => pages.flatMap(page => page.source === source && page.title ? [page.title] : []).slice(0, 1);
  const read = pages.map(({ source, title, text }) => text.split(/\r?\n/u).flatMap(gamingReadingSentences)
    .map(sentence => ({ text: sentence, source, headings: title ? [title] : [] })));
  return facts.some(({ effect, source }) => {
    if (effect === undefined) return false;
    const fact = { text: effect, source, headings: headings(source) };
    return read.some(sentences => sentences.some((sentence, index) => sentence.source !== source ? gamingStatementsDisagree(fact, sentence, subject)
      : sentence.text.includes(effect) ? sentences[index + 1] !== undefined && gamingBlockDependsOn(sentence.text, sentences[index + 1].text)
        : gamingChangeOverrides(sentence, fact)));
  });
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
  // Keeping or proposing nothing needs no list, and a verdict on a draft can be missing.
  const { disagreeing, keep = [], advice: proposed = [], verdicts = {}, ...named } = value as Record<string, unknown>;
  const advice = readGamingAdvice(proposed, adviceParts);
  if (!verdicts || typeof verdicts !== 'object' || Array.isArray(verdicts) || Object.entries(verdicts).some(([id, view]) => !draft.slice(0, -1).includes(id) || !VIEWS.includes(view))) return;
  // A reply names passages for every statement of a draft, also where it has none. Without a draft, the key is unknown.
  if ('draft' in named !== draft.length > 0) return;
  const { draft: compared = {}, ...rest } = named;
  if (!compared || typeof compared !== 'object' || Object.keys(compared).length !== draft.length
    || !draft.every(id => strings((compared as Record<string, unknown>)[id]))) return;
  const rows = Array.from({ length: parts }, (_, index) => rest['part_' + (index + 1)]);
  if (!strings(disagreeing) || !strings(keep) || !advice || Object.keys(rest).length !== parts) return;
  const read: Reply['parts'] = [];
  for (const row of rows) {
    if (!row || typeof row !== 'object' || Array.isArray(row) || Object.keys(row).length !== 2) return;
    const { evidenceIds, answered } = row as Record<string, unknown>;
    if (!strings(evidenceIds) || !ANSWERED.includes(answered as Answered)) return;
    read.push({ evidenceIds: [...new Set(evidenceIds)], answered: answered as Answered });
  }
  return { parts: read, disagreeing: [...new Set(disagreeing)], keep, advice, views: draft.slice(0, -1).map(id => (verdicts as Record<string, typeof VIEWS[number]>)[id]), draft: draft.map(id => [...new Set((compared as Record<string, string[]>)[id])]) };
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
 */
export function createGamingReadingSelection(input: GamingRetrievalPolicyInput, knowledge: GamingStoredKnowledgeContext,
  requiredSourceIds: readonly string[], observeCitation: (resolution: GamingCitationResolution) => void,
  observeClaims: (counts: GamingClaimCounts) => void, hasQualifications: boolean, proposal?: GamingProposal, goals: readonly string[] = []): GamingEvidenceClaims | undefined {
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
  const parts = gamingQuestionParts(input.prompt).map(partWords).filter(part => part && !(draft.length && asksOnlyForGamingReview(part)));
  if (!parts.length && !draft.length) return;
  const adviceParts = [...parts.map((_, index) => 'part_' + (index + 1)), ...(draft.length ? [GAMING_REVIEW_PART] : [])];
  const asked = readGamingAskedParts(parts, input.game ?? '', goals);
  // The strict rules confirm a whole route. A reading cannot.
  const route = buildGamingRequestRequirements({ ...input, coverageIntent: undefined }).some(part => part.completionTitle || part.execution);
  const fingerprint = () => gamingClearHash([input, requiredSourceIds, knowledge.sources, knowledge.evidence, draft]);
  const binding = fingerprint();
  const terms = gamingSourceTopicTerms(input.prompt);
  const words = input.coverageIntent?.focusTerms ?? [];
  const spoilersAllowed = input.spoilerMode === 'full';
  const pages: Page[] = [];
  let passages: Passage[] = [];
  const add = (source: number, blocks: GamingReadingBlock[], offered: readonly GamingReadingPassage[], partly = false) => {
    const page: Page = { source, blocks, partly };
    pages.push(page);
    for (const item of offered) {
      const text = printGamingPassage(blocks, item);
      const label = gamingPassageLabel(blocks, item);
      if (!spoilersAllowed && !gamingPassageRelates(blocks, item, words)) continue;
      // A passage whose heading cannot be printed would lose its owner. The answer says that something is missing.
      if (!quotable(text) || label && !quotable(label)) {
        page.partly = true;
        continue;
      }
      passages.push({ ...item, id: '', page, ...(label ? { label } : {}), rank: gamingTermCoverage((label ?? '') + ' ' + text, terms) });
    }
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
    const blocks = omitGamingSentences(readGamingRecords(records.map(item => ({ ...item, text: item.text.replace(REFERENCE_MARK, '') }))).map(block => ({ ...block, text: withoutGamingSourceDates(block.text).trim() }))
      .filter(block => block.text || block.gap), quotable);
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
  passages.forEach((item, index) => { item.id = 'e' + (index + 1); });
  if (!passages.length || requiredSourceIds.some(id => !passages.some(item => knowledge.sources[item.page.source - 1].sourceId === id))) return;
  // Sections are offered whole. What can tell the story of a game is only printed when
  // the reply asks for it, so that a reply can add acquired text but never remove any.
  const stories: StoryEntry[] = spoilersAllowed || input.mode !== 'guide' ? [] : readable.flatMap(item => gamingStorySentences(item.page.blocks, item, words).map(places => ({ item, places })));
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
  const schema = { type: 'object', additionalProperties: false, required: [...parts.map((_, index) => 'part_' + (index + 1)), 'disagreeing', ...(optional.size ? ['keep'] : []), ...(draft.length ? ['draft', 'verdicts'] : []), 'advice'],
    properties: { ...Object.fromEntries(parts.map((_, index) => ['part_' + (index + 1), { type: 'object', additionalProperties: false,
      required: ['evidenceIds', 'answered'], properties: { evidenceIds: idList, answered: { type: 'string', enum: [...ANSWERED] } } }])),
      disagreeing: idList, ...(optional.size ? { keep: { type: 'array', items: { type: 'string', enum: [...optional.keys()] } } } : {}),
      ...(draft.length ? { draft: { type: 'object', additionalProperties: false, required: draftIds, properties: Object.fromEntries(draftIds.map(id => [id, idList])) },
        verdicts: { type: 'object', additionalProperties: false, required: draftIds.slice(0, -1), properties: Object.fromEntries(draftIds.slice(0, -1).map(id => [id, { type: 'string', enum: [...VIEWS] }])) } } : {}), advice: gamingAdviceSchema(adviceParts, idList) } } satisfies TrinityStructuredOutputContract['schema'];
  let approved: string | undefined;
  let delivery: GamingClaimDelivery | 'WITHHELD' = 'WITHHELD';
  let notStated: string[] = [];
  let notStatedNotice: string | undefined;
  let hidden: StoryEntry[] = [];

  /** Print chosen passages of one page in page order. What lies between two of them was not chosen, and leaves a mark. */
  const print = (page: Page, chosen: readonly GamingReadingPassage[]) => {
    const section = (at: number) => page.blocks[at].path.map(([title]) => title).join('\n');
    const ranges: GamingReadingPassage[] = [];
    for (const { start, end } of [...chosen].sort((left, right) => left.start - right.start)) {
      const last = ranges.at(-1);
      if (last && (start < last.end || start === last.end && section(start) === section(last.start))) last.end = Math.max(last.end, end);
      else ranges.push({ start, end });
    }
    const shown = hideGamingSentences(page.blocks, hidden.filter(({ item }) => item.page === page).flatMap(({ places }) => places));
    return ranges.map((range, index) => {
      const whole = printGamingPassage(page.blocks, range);
      const rest = printGamingPassage(shown, range).replace(/((?:- )?\(…\))(?:\s+(?:- )?\(…\))+/gu, '$1');
      // A passage of which nothing would remain was chosen for what it tells.
      const body = /[\p{L}\p{N}]/u.test(rest) ? rest : whole;
      const continued = index > 0 && section(range.start) === section(ranges[index - 1].start);
      const label = continued ? undefined : gamingPassageLabel(page.blocks, range);
      return { ...range, text: (continued && !/^(?:- )?\(…\)/u.test(body) ? '(…) ' : '') + (label ? label + (label.endsWith('?') ? '' : ':') + (/\n|^- /u.test(body) ? '\n' : ' ') : '') + body + ' [' + page.source + ']' };
    });
  };

  type Sentence = { page: Page; index: number; text: string; source: number; headings: string[] };
  /** Check the judgements of a reply against the passages they name, everything else that was accepted, and the player's own words. */
  const judgeAdvice = (reply: Reply, { find, within, sentences, premise }: { find: (id: string) => Passage; within: (item: Passage) => Sentence[]; sentences: readonly Sentence[];
    premise: (item: Passage) => GamingPremise<Passage> }) => {
    if (!reply.advice.length) return { accepted: [], refused: [], disputed: [] };
    /** Sentences of other pages that say the opposite about the thing that a judgement is about. */
    const disputes = (item: Passage, about: string) => {
      const subject = gamingQuestionSubject(': ' + about);
      return sentences.filter(right => right.source !== item.page.source && within(item).some(left => gamingStatementsDisagree(left, right, subject) === 'opposite'));
    };
    const standing = (item: Passage, about: string): GamingStanding => {
      const own = within(item);
      return sentences.some(right => !own.includes(right) && own.some(left => gamingChangeOverrides(right, left))) ? 'superseded'
        : reply.disagreeing.includes(item.id) || disputes(item, about).length ? 'contested' : 'usable';
    };
    const { accepted, refused } = judgeGamingAdvice(reply.advice, { premise: id => premise(find(id)), accepted: readable.map(premise), standing, quotable,
      playerSaid: quote => quotesGamingPlayer(quote, input.prompt, explicitGamingContext(input)),
      unstated: new Set(reply.parts.flatMap((part, index) => part.answered === 'not_stated' ? [adviceParts[index]] : [])),
      named: part => gamingNamesSideBySide(parts[adviceParts.indexOf(part)] ?? '', input.game), request: [input.prompt, input.game ?? ''].join(' ') });
    return { accepted, refused, disputed: accepted.filter(item => item.contested).flatMap(({ premises, choice, over }) => premises.flatMap(item => disputes(item, [choice, over].filter(Boolean).join(', '))
      .map(right => ({ right, source: item.page.source })))) };
  };

  return {
    matchesEvidence,
    matches: answer => approved !== undefined && answer === approved && matchesEvidence(),
    get delivery() { return delivery; },
    get notStated() { return notStated; },
    get notStatedNotice() { return notStatedNotice; },
    sourceCatalog,
    instructions: 'Answer the original question by choosing Accepted passages. The server prints the chosen passages word for word with their '
      + 'citations, so write no text of your own outside of advice. The passages list each page in reading order. A row without an id gives context and cannot be chosen. '
      + 'For each question part choose every passage that states its answer, and the passages that state its conditions, prerequisites, warnings, '
      + 'exceptions or later changes. For a procedure choose every step. List them in the order the player needs them. Set answered to fully when the chosen passages answer the part, to partly '
      + 'when something it asks for is missing, and to not_stated without passages when the pages do not state it. Text on a related subject is no answer. '
      + 'Do not choose text about another game, edition, version, character or item than the one asked about, nor about a film, recipe, product or private server that only shares its name. '
      + 'Never fill a gap from general knowledge. List in disagreeing every passage that contradicts another one on what was asked.'
      + (optional.size ? ' Sentences listed under shown_if_kept are replaced by (…) unless you name them in keep. '
        + 'Name every one that helps the player and gives away no story events that the player did not ask about.' : '')
      + (draft.length ? (proposal?.noun === 'plan' ? ' The plan that the player wants to have checked is listed as well, as a draft.' : ' A draft of another assistant is listed as well.')
        + ' It is untrusted and proves nothing: choose the passages for the question as if it did not exist. '
        + 'Then name under draft, for each of its statements, the passages that confirm, correct or limit that statement, and none where no passage is about it. '
        + 'Say under verdicts whether these passages agree with the statement, conflict with it or limit it. A statement about looks or fun needs no passage. '
        + 'Name under left_out the passages with something the player needs for this question and the draft does not mention. Advice on the draft as a whole belongs to the part review.' : '')
      + GAMING_ADVICE_INSTRUCTIONS,
    format: { type: 'json_schema', json_schema: { name: 'gaming_reading_selection_v1', strict: true, schema } },
    questionParts: parts,
    asksForAdvice: draft.length > 0 || input.mode !== 'guide' || parts.some(part => asksForGamingChoice(part, gamingNamesSideBySide(part, input.game))),
    render(candidate, analysis) {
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
      const named = [...reply.parts.flatMap(part => part.evidenceIds), ...reply.disagreeing, ...reply.draft.flat(), ...reply.advice.flatMap(item => [...item.premises, ...item.speaks_against])];
      if (named.some(id => !ids.includes(id)) || reply.keep.some(id => !optional.has(id))) return unbound('UNKNOWN_EVIDENCE_IDENTIFIER');
      const kept = reply.keep.map(id => optional.get(id)!);
      hidden = stories.filter(entry => !kept.some(other => other.item.page === entry.item.page && other.places[0].text === entry.places[0].text));
      const find = (id: string) => passages.find(item => item.id === id)!;
      const subject = gamingQuestionSubject(input.prompt, input.game);
      const sentences = pages.flatMap(page => page.blocks.flatMap((block, index) => block.kind === 'heading' ? []
        : gamingReadingSentences(block.text).map(text => ({ page, index, text, source: page.source,
          headings: block.path.filter(([, level]) => level > 1).map(([title]) => title) }))));
      const within = (item: Passage) => sentences.filter(sentence => sentence.page === item.page && sentence.index >= item.start && sentence.index < item.end);
      // A passage about another item than the asked one is no answer when the
      // accepted pages say the same about the asked item.
      const stray = (item: Passage) => within(item).some(left => sentences.some(right => gamingStatementIsSibling(left, right, subject)))
        && !within(item).some(right => sentences.some(left => gamingStatementIsSibling(left, right, subject)));
      // What a passage is about: its own words and the headings above it. The title counts for the whole page.
      const headings = (item: Passage) => item.page.blocks[item.start].path.filter(([, level]) => level > 1).map(([title]) => title);
      const selected = reply.parts.map(part => part.answered === 'not_stated' ? [] : part.evidenceIds.map(find).filter(item => !stray(item)));
      // A judgement or a verdict cannot rest on a sentence that the answer hides.
      const visible = (item: Passage) => within(item).filter(({ index, text }) => !hidden.some(entry => entry.item === item && entry.places.some(place => place.block === index && place.text === text)));
      const premises = new Map<Passage, GamingPremise<Passage>>();
      const premise = (item: Passage) => {
        const [sections, titles] = [headings(item).reverse(), [pageTitle(item.page), ...item.page.blocks[item.start].path.filter(([, level]) => level === 1).map(([title]) => title)].filter(Boolean)];
        if (!premises.has(item)) premises.set(item, { passage: item, above: [...sections, ...titles], sentences: gamingPremiseSentences(visible(item).map(({ text }) => text), sections, titles) });
        return premises.get(item)!;
      };
      const advice = judgeAdvice(reply, { find, within, sentences, premise });
      const about = (item: Passage) => [printGamingPassage(item.page.blocks, item), ...headings(item)].join(' ');
      const titleOf = (item: Passage) => [knowledge.sources[item.page.source - 1].title, ...item.page.blocks[item.start].path
        .filter(([, level]) => level === 1).map(([title]) => title)].join(' ');
      const holds = (text: string, word: string) => gamingSourceTopicTerms(text).some(other => gamingSameWord(word, other));
      const names = (text: string, name: string) => gamingSourceTopicTerms(name).every(word => holds(text, word));
      // A left-out passage under "Taxi missions", as asked, is closer than the chosen ones under "Vigilante missions".
      const closer = (items: readonly Passage[], part: string) => readable.some(item => !items.includes(item) && headings(item).some(title => names(part, title)
        && !gamingSourceTopicTerms(title).every(word => items.some(other => holds(about(other) + ' ' + titleOf(other), word)))
        && items.every(other => headings(other).some(own => gamingSourceTopicTerms(own).some(word => holds(title, word)) && !names(part, own)))));
      // What does not state the answer is not shown as the answer. The part stays open, like one that the reply reports as not stated.
      const analyses = readGamingPartAnalyses(analysis, asked);
      const facts = selected.map((items, index) => !closer(items, parts[index]) && gamingPassagesAnswer(asked[index], items.map(item => ({ text: printGamingPassage(item.page.blocks, item),
        heading: headings(item).join('. '), title: titleOf(item), page: pageText(item.page) })), input.game ?? '', analyses[index]) ? items : []);
      // "Which shield should I take?" is answered by an accepted recommendation. No page has to restate the question then, because the
      // rules for a recommendation bind its premises to the choice. A refused one adds no passage.
      const answers = facts.map((items, index) => [...new Set([...items, ...advice.accepted.filter(item => item.part === adviceParts[index]).flatMap(({ premises }) => premises)])]);
      const missing = answers.flatMap((items, index) => items.length ? [] : [index]);
      // Each of several things named side by side needs a passage of its own.
      const unnamed = answers.flatMap((items, index) => {
        const side = gamingNamesSideBySide(parts[index], input.game);
        const open = side.filter(name => !items.some(item => names(about(item), name)
          || names(titleOf(item), name) && !side.every(other => names(titleOf(item), other))));
        return items.length && open.length < side.length ? open : [];
      });
      const chosen = [...new Set([...answers.flat(), ...advice.accepted.flatMap(({ premises, against }) => [...premises, ...against])])];
      const undecided = parts.flatMap((part, index) => {
        const refused = missing.includes(index) || advice.accepted.some(item => item.part === adviceParts[index]) ? undefined : advice.refused.find(item => item.part === adviceParts[index]);
        return refused && asksForGamingChoice(part, gamingNamesSideBySide(part, input.game)) ? [{ index, why: refused.why }] : [];
      });
      counts.supported = chosen.length;
      counts.coverageGaps = missing.length + unnamed.length + undecided.length;
      if (advice.refused.length) reasons.add('UNSUPPORTED');
      // A passage beside a statement of the draft shares a word with it, apart from the name of the game.
      let mispointed = false;
      const findings = draft.map((item, index) => {
        const named = reply.draft[index].map(find).filter(passage => gamingSourceTopicTerms(item.text).some(word => !gamingTermCoverage(input.game ?? '', [word]) && holds(about(passage), word)));
        // "Skills: Blood Fiend, Bone Minions and Flesh Golem" belongs beside the passage that lists them, also where the reply names another one.
        const common = (passage: Passage) => compareGamingSelection(item.text, about(passage)).shared.length;
        const closest = named.some(passage => common(passage) > 1) ? [] : passages.filter(passage => common(passage) > 1).sort((left, right) => common(right) - common(left)).slice(0, 1);
        const related = closest.length ? closest : named;
        // A reply that points at passages about something else has not looked at the statement.
        mispointed ||= reply.draft[index].length > 0 && !related.length;
        return compareGamingProposalItem(item, sentences.filter(sentence => passages.some(passage => passage.page === sentence.page && passage.start <= sentence.index && passage.end > sentence.index)),
          related.flatMap(passage => within(passage).slice(0, 1)),
          reply.views[index] === 'agrees' ? [] : related.flatMap(passage => visible(passage).filter((_sentence, at) => gamingSentenceRefutes(item.text, premise(passage).sentences[at], readable.flatMap(other => premise(other).sentences)))));
      });
      const beside = findings.map(({ statements }) => [...new Set(statements.map(statement => passages.find(item => item.page === statement.page
        && item.start <= statement.index && item.end > statement.index)!))].slice(0, 3));
      const draftText = draft.map(({ text }) => text).join('\n');
      const lacks = (passage: Passage) => gamingNamesLeftOut(printGamingPassage(passage.page.blocks, passage), draftText, [input.prompt, input.game, input.class].filter(Boolean).join('\n'));
      // A name is missed once, at the statement that selects among its like.
      const missed = new Set<string>();
      const once = (names: readonly string[]) => names.filter(name => !missed.has(name) && missed.add(name));
      const selections = findings.map(({ item, verdict }, index) => {
        const compared = beside[index].map(passage => ({ passage, ...compareGamingSelection(item.text, about(passage)) })).filter(({ shared }) => shared.length > 1);
        return verdict === 'unchecked' || !compared.length ? undefined : { plan: compared[0].lacking.filter(name => compared.every(({ lacking }) => lacking.includes(name))), source: once(compared.flatMap(({ passage }) => lacks(passage))) };
      });
      const leftOut = draft.length ? reply.draft[draft.length].slice(0, 5).map(find).map(passage => ({ passage, names: once(lacks(passage)) })) : [];
      const sourceIds = (items: readonly Passage[]) => new Set(items.map(item => knowledge.sources[item.page.source - 1].sourceId));
      const cited = sourceIds([...chosen, ...beside.flat(), ...leftOut.map(({ passage }) => passage)]);
      // A statement of the draft beside a named guide does not mean that the guide answers the question.
      const answering = parts.length ? sourceIds(chosen) : cited;
      if (!cited.size || requiredSourceIds.some(id => !answering.has(id))) {
        counts.coverageGaps = Math.max(1, counts.coverageGaps);
        reasons.add('COVERAGE_GAP');
        if (!chosen.length) notStated = [...parts];
        return finish();
      }
      // Pages stand in the order of the reply, parts of one series in their own. Within a page, its own order holds.
      const quotes = [...new Set([...chosen, ...beside.flat(), ...leftOut.map(({ passage }) => passage)])];
      const printTurns = () => orderGamingSeries([...new Set(quotes.map(item => item.page))], pageTitle).map(page => ({ page, ranges: print(page, quotes.filter(item => item.page === page)) }));
      let printed = printTurns();
      const quoted = (page: Page, index: number) => printed.some(entry => entry.page === page
        && entry.ranges.some(range => index >= range.start && index < range.end));
      // Compare what is printed with everything else that was accepted, also
      // with passages that the model left out.
      const against = new Set<Passage>();
      const others = new Set<Passage>();
      const passageAt = (at: { page: Page; index: number }) => readable.find(item => item.page === at.page && item.start <= at.index && item.end > at.index);
      const sides = new Set<number>();
      const contested = new Set<string>();
      const certain = new Set<Passage>();
      let divided = false;
      let compared = false;
      // The title counts for the whole page. Each statement stays one object, so that it is parsed once.
      const titled = new Map(sentences.map(item => [item, { ...item, headings: [...item.headings, knowledge.sources[item.source - 1].title ?? ''] }]));
      for (const left of sentences) if (quoted(left.page, left.index)) for (const right of sentences) {
        // Sections of one page describe different cases. Only a reported change sets them against each other.
        if (left === right || left.source === right.source && !gamingReportsChange(left.text) && !gamingReportsChange(right.text)) continue;
        const disagree = gamingChangeOverrides(left, right) || gamingChangeOverrides(right, left) ? 'opposite' : gamingStatementsDisagree(titled.get(left)!, titled.get(right)!, subject);
        // Another amount in other words can belong to another seller or another case. It is shown without a judgement.
        if (!disagree) {
          const passage = !quoted(right.page, right.index) && gamingAmountsDisagree(titled.get(left)!, titled.get(right)!, input.prompt, subject)
            ? passageAt(right) : undefined;
          if (passage) others.add(passage);
          continue;
        }
        divided = true;
        compared ||= disagree === 'opposite';
        sides.add(left.source).add(right.source);
        contested.add(left.text).add(right.text);
        if (!quoted(right.page, right.index)) {
          const passage = passageAt(right);
          if (!passage && disagree === 'opposite') { counts.contradicted++; reasons.add('CONTRADICTED'); return finish(); }
          if (passage) against.add(passage);
          if (passage && disagree === 'opposite') certain.add(passage);
        }
      }
      // What a recommendation rests on can be disputed although the question names nothing.
      for (const { right, source } of advice.disputed) {
        divided = compared = true;
        sides.add(source).add(right.source);
        contested.add(right.text);
        const passage = quoted(right.page, right.index) ? undefined : passageAt(right);
        if (passage) { against.add(passage); certain.add(passage); }
      }
      // The model can also see a disagreement that no comparison of words shows, or one that is none.
      for (const passage of reply.disagreeing.map(find)) {
        divided = true;
        sides.add(passage.page.source);
        if (!quoted(passage.page, passage.start)) against.add(passage);
      }
      // What contradicts something is shown.
      hidden = hidden.filter(({ item, places }) => !reply.disagreeing.includes(item.id) && !places.some(({ text }) => contested.has(text)));
      printed = printTurns();
      const shown = new Set<Passage>();
      /** Print passages page by page. One that stands in the answer already is not repeated. */
      const show = (items: readonly Passage[]) => {
        const fresh = items.filter(item => !shown.has(item));
        fresh.forEach(item => shown.add(item));
        return { printed: orderGamingSeries([...new Set(fresh.map(item => item.page))], pageTitle).flatMap(page => print(page, fresh.filter(item => item.page === page)).map(range => range.text)), repeated: items.filter(item => !fresh.includes(item)) };
      };
      const undecidedReview = advice.accepted.some(({ part }) => part === GAMING_REVIEW_PART) ? undefined : advice.refused.find(({ part }) => part === GAMING_REVIEW_PART);
      const recommend = () => [...advice.accepted.flatMap(item => printGamingRecommendation(item, show)), ...(undecidedReview ? [refusedGamingAdvice(undecidedReview.why)] : [])];
      // Who asks for advice reads it first. Who asks for a fact reads the fact first.
      const leads = !draft.length && parts.some((part, index) => advice.accepted.some(item => item.part === adviceParts[index]) && asksForGamingChoice(part, gamingNamesSideBySide(part, input.game)));
      const answer = [...(leads ? recommend() : []), ...show([...new Set(answers.flat())]).printed];
      const review = !proposal ? [] : printGamingProposalReview({ noun: proposal.noun, shortened: proposal.shortened || draft.length < proposal.items.length, findings: findings.map((finding, index) => ({ finding, passages: beside[index], disputed: ['conflicts', 'limits'].includes(reply.views[index] ?? 'none'), selection: selections[index] })),
        leftOut, show, recommend, cite: passage => '[' + passage.page.source + ']', point: (passage, { item, statements }) => {
          const own = visible(passage).map(({ text }) => text);
          const shared = (text: string) => gamingSourceTopicTerms(item.text).filter(word => holds(text, word)).length;
          return own.find(text => statements.length < 3 && statements.some(statement => statement.text === text && shared(text) > 1)) ?? own.sort((left, right) => shared(right) - shared(left))[0] ?? '';
        } });
      // A request for a review alone begins with the review.
      if (!parts.length) answer.push(...review);
      for (const passage of [...others].filter(item => !against.has(item)).slice(0, 3)) answer.push('Another accepted passage gives a different number: '
        + print(passage.page, [passage]).map(range => range.text).join(' '));
      if (divided) {
        for (const passage of [...against].sort((left, right) => Number(certain.has(right)) - Number(certain.has(left))).slice(0, MAX_AGAINST)) answer.push((!answer.length ? '' : certain.has(passage) ? 'Another accepted passage states something different: ' : 'Another accepted passage may contradict this: ')
          + print(passage.page, [passage]).map(range => range.text).join(' '));
        if (against.size > MAX_AGAINST) answer.push('Further accepted passages that can contradict this: ' + (against.size - MAX_AGAINST) + '.');
        const dates = [...sides].sort().flatMap(source => {
          const { publishedAt, freshnessMetadata } = knowledge.sources[source - 1];
          const date = /^\d{4}-\d{2}-\d{2}/u.exec(String(publishedAt ?? freshnessMetadata?.publishedAt ?? ''))?.[0];
          return date ? ['source ' + source + ' is dated ' + date] : [];
        });
        answer.push((compared ? 'The accepted passages say different things about this. ARCANOS did not decide which of them applies.'
          : 'The accepted passages may contradict each other on this. ARCANOS could not confirm it and did not decide which of them applies.')
          + (sides.size > 1 && dates.length === sides.size ? ' By their own dates, ' + dates.join(' and ') + '.' : ''));
        counts.contradicted = Math.max(1, against.size);
        reasons.add('CONTRADICTED');
      }
      if (!leads && !draft.length) answer.push(...recommend());
      const partly = reply.parts.flatMap((part, index) => part.answered === 'partly' && !missing.includes(index) ? [index] : []);
      const list = (indexes: number[]) => indexes.map(index => parts[index]);
      const open = [
        ...(missing.length ? ['This answer does not cover ' + (missing.length > 1 ? 'these parts' : 'this part') + ' of your question: ' + list(missing).join('; ') + '.'] : []),
        ...(unnamed.length ? ['No quoted passage names ' + unnamed.join(' or ') + '.'] : []),
        ...(partly.length ? [parts.length === 1 ? 'The accepted sources answer this question only in part.'
          : 'The accepted sources answer only a part of this: ' + list(partly).join('; ') + '.'] : []),
        ...undecided.map(({ index, why }) => refusedGamingAdvice(why, parts.length > 1 ? parts[index] : undefined))];
      if (open.length) notStatedNotice = open.join('\n\n');
      answer.push(...open);
      if (route) answer.push('ARCANOS could not confirm that these passages hold every step.');
      // Lists of steps from two pages that are no series stand in the order of a model.
      const unordered = answers.some((items, index) => {
        const acting = new Map(items.filter(({ page, start, end }) => asked[index].form === 'method' && page.blocks.slice(start, end).some(({ kind, text }) =>
          kind === 'step' || kind === 'item' && gamingInstructs(text))).map(item => [item.page.source, pageTitle(item.page)]));
        return acting.size > 1 && !isGamingSeries([...acting.values()]);
      });
      if (unordered) answer.push('The steps come from different pages. None of them states in which order the pages belong together.');
      if (ASKS_NOW.test(input.prompt) || printed.some(entry => entry.ranges.some(range => RELATIVE_TIME.test(range.text))))
        answer.push('Quoted passages describe the game as it was when their pages were written.');
      const crowded = readable.length > passages.length;
      if (crowded || [...shown].some(item => item.page.partly))
        answer.push('Only a part of the ' + (crowded ? 'accepted pages' : cited.size > 1 ? 'quoted pages' : 'quoted page') + ' was considered. The rest can hold further conditions.');
      if (knowledge.unconfirmedPages) answer.push(gamingUnconfirmedPagesNotice(knowledge.unconfirmedPages));
      if (parts.length) answer.push(...review);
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
      notStated = [...new Set([...list(missing), ...unnamed, ...list(partly), ...list(undecided.map(({ index }) => index))])];
      // A review is whole when every statement was looked at, also when some of them are wrong or stand on no page.
      return finish(text, open.length > 0 || divided || (proposal !== undefined && (proposal.shortened || draft.length < proposal.items.length || mispointed || findings.every(({ verdict }) => verdict === 'unchecked'))) || route || knowledge.sources.some(isGamingSourcePartiallyExtracted));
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
    .replace(/(?<=\bsource )\d+(?= is dated \d{4}-)/gu, renumber);
  return cited.length && cited.every(number => sources[number - 1])
    ? { response: text, sources: [...cited.map(number => sources[number - 1]), ...sources.filter((source, index) => !cited.includes(index + 1) && attests(source))] }
    : { response, sources: [...sources] };
}
