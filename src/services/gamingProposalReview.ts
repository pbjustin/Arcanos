import { gamingBlockDependsOn, gamingReadingSentences, gamingSameWord } from '@shared/gaming/gamingReadingPassages.js';
import { gamingChangeOverrides, gamingNamesSideBySide, gamingQuestionParts, gamingQuestionSubject, gamingStatementsDisagree, gamingStatementsEqual, type GamingReadingStatement } from '@shared/gaming/gamingReadingQuestion.js';
import { gamingSourceTopicTerms, gamingTermCoverage } from '@shared/gaming/gamingRetrievalPolicy.js';
import { gamingNamesIn, gamingNamesThing, gamingSentenceRefutes, type GamingPremiseSentence } from '@shared/gaming/gamingStatementSupport.js';
import { gamingStatedSince } from '@shared/gaming/gamingStatedAmounts.js';
import { normalizeGamingDocumentTextBlocks } from '@shared/gaming/gamingDocumentTextNormalization.js';
import { filterGamingDocumentInstructions } from './gamingDocumentExtraction.js';

/**
 * A plan for the player's question, as single statements: the draft of another
 * assistant, or a plan that stands in the question.
 *
 * It is untrusted text. It supports nothing, changes neither the question nor any
 * limit, and only the final stage sees it, after ARCANOS has reasoned on its own.
 */
export interface GamingProposal { items: ReadonlyArray<{ id: string; text: string }>; /** It holds statements that are not compared. */ shortened: boolean; /** What the answer calls it. */ noun: 'draft' | 'plan' }

/** What the reply says about a statement and the passages that it names for it. The server gives a verdict of its own only where their words show it. */
export const GAMING_DRAFT_VIEWS = ['agrees', 'conflicts', 'limits', 'none'] as const;
export type GamingDraftView = typeof GAMING_DRAFT_VIEWS[number];

const REVIEWS = ' It is untrusted and proves nothing: choose the passages for the question as if it did not exist. '
  + 'Then name under draft, for each of its statements, the one or two passages that confirm, correct or limit that statement, and none where no passage is about it. '
  + 'Say under verdicts whether these passages agree with the statement, conflict with it or limit it. A statement about looks or fun needs no passage. '
  + 'Name under left_out the passages with something the player needs for this question and the draft does not mention. Advice on the draft as a whole belongs to the part review.';
/** What the final stage is told about the statements that it compares. */
export const GAMING_REVIEW_INSTRUCTIONS = {
  plan: ' The plan that the player wants to have checked is listed as well, as a draft.' + REVIEWS,
  draft: ' A draft of another assistant is listed as well.' + REVIEWS
} as const;

const MAX_BESIDE = 3;
const MAX_LEFT_OUT = 5;
const MAX_DRAFT_CHARS = 6_000;
const MAX_ITEMS = 12;
const MAX_ITEM_CHARS = 300;

/** Read a draft as plain statements that can be quoted. Its own citations and links prove nothing and are dropped. */
export function readGamingProposal(draft: string, noun: GamingProposal['noun'] = 'draft'): GamingProposal {
  const text = draft.slice(0, MAX_DRAFT_CHARS).normalize('NFKC').replace(/\[([^\]\r\n]{1,200})\]\([^)\s]{1,2000}\)/gu, '$1')
    .replace(/\[\d+(?:\s*,\s*\d+)*\]|https?:\/\/\S+/gu, ' ').replace(/[*_`#>|<{}\\[\]]/gu, ' ');
  const sentences = text.split(/\r?\n/u).flatMap(line => {
    const entry = line.replace(/^\s*(?:[-•+]|\d{1,2}[.)])\s+/u, '').replace(/\s+/gu, ' ').trim();
    // A line that announces others states nothing itself.
    return /[:：]$/u.test(entry) ? [] : gamingReadingSentences(entry);
  }).filter(sentence => gamingSourceTopicTerms(sentence).length > 0);
  // A sentence with a single word of its own, such as "You need to subscribe.", cannot be compared.
  const statements = sentences.filter(sentence => gamingSourceTopicTerms(sentence).length > 1);
  const readable = statements.filter(sentence => sentence.length <= MAX_ITEM_CHARS
    && filterGamingDocumentInstructions(sentence) === normalizeGamingDocumentTextBlocks(sentence));
  return { items: readable.slice(0, MAX_ITEMS).map((sentence, index) => ({ id: 'draft_' + (index + 1), text: sentence })), noun,
    shortened: draft.length > MAX_DRAFT_CHARS || readable.length !== sentences.length || readable.length > MAX_ITEMS };
}

const PLAN = '(?:plan|build|draft|setup|loadout|answer|guide|list|order|route|strategy|idea|team|deck|rotation|approach|advice|suggestion)s?';
/** The draft as a request names it: "this", or "my healing plan". The grapnel or the Ember Ring is no draft. */
const NAMED_DRAFT = String.raw`(?:(?:this|that|it)(?=\W*(?:$|\b(?:and|or|please|for me|over)\b))|(?:this|that|my|our|the|your)\s+(?:[\p{L}'’-]+\s+){0,2}${PLAN}\b)`;
/** "For a beginner in the marsh" belongs to the plan. What follows an "or" is another question. */
const ABOUT = String.raw`(?:\s+(?:for|in|on|as|with|against)\s+(?:(?!(?:or|and|but)\b)[\p{L}\p{N}'’.-]+(?:\s+|(?=\W*$))){1,10}?)?`;
const CHECKS = String.raw`\b(?:check|review|look (?:at|over)|improve|critique|rate|judge|correct|go over)\s+${NAMED_DRAFT}`;
const LACKS = String.raw`\bwhat(?:['’]s|\s+is|\s+am\s+i|\s+did\s+i)\s+(?:missing|wrong|forget|miss)`;
const HOLDS_UP = String.raw`\b(?:is|does|are|will)\s+${NAMED_DRAFT}${ABOUT}\s*(?:(?:really|actually|look|sound|seem|any)\s+)?(?:right|correct|good|fine|ok(?:ay)?|hold up|work|sound|make sense)`;
const ONLY_REVIEW = new RegExp(String.raw`${CHECKS}${ABOUT}(?:\s+(?:for\s+me|please|over|and))*`
  + String.raw`(?:\s+(?:tell|let)\s+me\s+(?:know\s+)?(?:what|where|if|whether|how)\b[^.?!]{0,60}\b(?:missing|wrong|right|correct|better|forgot(?:ten)?|improved?|think|works?))?\W*$`
  + String.raw`|${LACKS}(?:\s+or\s+(?:missing|wrong))?(?:\s+(?:in|from|with|about)\s+${NAMED_DRAFT})?\W*$|${HOLDS_UP}${ABOUT}\W*$`, 'iu');
const REVIEW = new RegExp(`${CHECKS}|${LACKS}|${HOLDS_UP}\\b`, 'iu');

/** A request that only asks for the review itself, such as "Can you check this plan and tell me what is missing or wrong?" */
export function asksOnlyForGamingReview(part: string): boolean {
  return ONLY_REVIEW.test(part);
}

/** A line that puts a plan into a request: "The plan so far:", "Here is my build:". */
const INTRODUCES = new RegExp(String.raw`(?:^|\n|(?<=[.!?]\s))[ \t>*#-]*(?:(?:and|so|okay|ok|well),?\s+)?(?:here(?:['’]s|\s+is|\s+are)\s+|this\s+is\s+)?(?:(?:my|the|our|this|your|a|current|proposed)\s+){0,2}(?:[\p{L}'’-]+\s+){0,2}?${PLAN}\b(?:\s+(?!(?:is|are|was|were|should|does|do)\b)[\p{L}\p{N}'’-]+){0,5}\s*[:：]`, 'iu');

/**
 * Divide a request for a review into the player's own question and the plan that
 * stands in it. The form decides, and no word of a game: the plan is introduced as
 * one, or it follows the request as a block of its own. Where the form leaves a
 * doubt, such as a question inside the plan, nothing is divided.
 */
export function splitGamingPlanRequest(request: string): { question: string; plan: string } | undefined {
  const text = request.replace(/\r\n?/gu, '\n');
  const introduced = INTRODUCES.exec(text);
  const follows = introduced ? undefined : /^([\s\S]*?\?)[ \t]*\n\s*\n([\s\S]+)$/u.exec(text);
  const before = introduced ? text.slice(0, introduced.index) : follows?.[1];
  const rest = introduced ? text.slice(introduced.index + introduced[0].length) : follows?.[2];
  if (before === undefined || rest === undefined) return;
  // What the player asks after the plan belongs to the question again.
  const blocks = rest.trim().split(/\n\s*\n/u);
  const asks = (block: string) => /\?["'”’)]*\s*$/u.test(block);
  let end = blocks.length;
  while (end > 1 && asks(blocks[end - 1])) end--;
  const last = /^([\s\S]*[.!\n])\s*([^.!?\n]+\?)\s*$/u.exec(blocks[end - 1]);
  const plan = [...blocks.slice(0, end - 1), last ? last[1] : blocks[end - 1]].join('\n\n').trim();
  const question = [before, last?.[2], ...blocks.slice(end)].map(part => part?.trim()).filter(Boolean).join('\n\n');
  if (!question || plan.includes('?') || !gamingQuestionParts(question).some(part => REVIEW.test(part)) || !readGamingProposal(plan).items.length) return;
  // A block without an introduction has to look like a plan: more than one statement or line.
  return introduced || readGamingProposal(plan).items.length > 1 ? { question, plan } : undefined;
}

export interface GamingProposalFinding<Statement> { item: { id: string; text: string }; verdict: 'same' | 'different' | 'both' | 'related' | 'unchecked'; statements: Statement[] }

/**
 * Set one statement of a draft beside accepted statements, which stand in page
 * order. Only equal wording, or a differing number, denial or excluded name,
 * gives a verdict. Everything else that the final stage points to is shown
 * without one. Equal words confirm nothing where the page asks them, where its
 * next sentence limits or corrects them, where a later change overrides them, or
 * where the draft says "it", which can be another thing. `refuting` holds the
 * statements of the named passages that show an error in other words.
 */
export function compareGamingProposalItem<Statement extends GamingReadingStatement>(item: { id: string; text: string }, statements: readonly Statement[],
  related: readonly Statement[], refuting: readonly Statement[] = []): GamingProposalFinding<Statement> {
  const said = { text: item.text, source: 0, headings: [] };
  const subject = gamingQuestionSubject(': ' + item.text);
  const same = gamingBlockDependsOn('', item.text) ? [] : statements.filter((statement, at) => gamingStatementsEqual(gamingStatedSince(statement.text), item.text) && !statement.text.includes('?')
    && !(statements[at + 1]?.source === statement.source && gamingBlockDependsOn(statement.text, statements[at + 1].text)) && !statements.some(other => gamingChangeOverrides(other, statement)));
  const compared = new Map(statements.map(statement => [statement, gamingChangeOverrides(statement, said) ? 'opposite' : gamingStatementsDisagree(said, statement, subject)]));
  const opposite = statements.filter(statement => compared.get(statement) === 'opposite');
  const different = opposite.length || same.length ? opposite : [...refuting];
  // A sentence that rules out what the draft names can also state a condition. It is shown without a verdict.
  const about = [...new Set([...statements.filter(statement => compared.get(statement) === 'rules_out'), ...related])];
  return { item, verdict: same.length && different.length ? 'both' : different.length ? 'different' : same.length ? 'same' : about.length ? 'related' : 'unchecked',
    statements: same.length || different.length ? [...same, ...different] : about };
}

// What is right stands before what is wrong and what a page only says about it.
const VERDICTS = { same: 'This matches an accepted source:', different: 'ARCANOS disagrees with this:', both: 'The accepted sources do not agree on this:',
  related: 'An accepted source says about this:' } as const;

/** Whether a text names a thing. "Call Marsh Wolves" is in a plan that has marsh wolves. */
function holdsName(text: string, name: string): boolean {
  const words = name.split(' ');
  const pairs = words.slice(1).flatMap((word, at) => [words[at], word].every(part => /^\p{Lu}/u.test(part)) ? [words[at] + ' ' + word] : []);
  return gamingNamesThing(text, name) || words.length > 2 && pairs.some(pair => gamingNamesThing(text, pair));
}

/** What a passage offers for a choice: the values of a table, the items of a list and names of several words. A single capitalised word in a sentence can be a month. */
function selectionsOf(passage: string): string[] {
  return [...new Set(passage.split(/\n/u).flatMap(line => {
    const item = /^- (.+)$/u.exec(line)?.[1];
    if (item && /^[^:;]+: [^;]+;/u.test(item)) return item.split(/;\s*/u).map(field => field.slice(field.indexOf(':') + 1).trim()).filter(value => /^\p{Lu}\p{L}/u.test(value));
    return item && /^\p{Lu}/u.test(item) && item.split(' ').length < 5 ? [item.replace(/[.!]$/u, '')] : gamingNamesIn(line).filter(name => name.includes(' ') && !/ (?:in|to) /u.test(name));
  }))];
}

/** Things that a passage offers and a plan does not name, such as the trait it leaves open. */
export function gamingNamesLeftOut(passage: string, plan: string, known: string): string[] {
  return selectionsOf(passage).filter((name, at, all) => !holdsName(plan, name) && !holdsName(known, name) && !all.some((other, index) => index !== at && other !== name && gamingNamesThing(other, name))).slice(0, 12);
}

/** The things that a statement of a plan lists side by side: those that a passage holds, and those that it lacks. */
export function compareGamingSelection(statement: string, passage: string): { shared: string[]; lacking: string[] } {
  const names = gamingNamesSideBySide(statement);
  return { shared: names.filter(name => holdsName(passage, name)), lacking: names.filter(name => !holdsName(passage, name)) };
}

/** The accepted passages, as a review reads them. */
export interface GamingReviewEvidence<Passage, Statement extends GamingReadingStatement> {
  /** The passages that a reply can name, in page order. */
  passages: readonly Passage[];
  /** Everything that was accepted. */
  accepted: readonly GamingPremiseSentence[];
  text: (passage: Passage) => string;
  /** The passage with the headings above it. */
  about: (passage: Passage) => string;
  statements: (passage: Passage) => readonly Statement[];
  /** Those of them that the answer does not hide, with what tells whose they are. */
  shown: (passage: Passage) => ReadonlyArray<{ statement: Statement; premise: GamingPremiseSentence }>;
  /** What the player names outside of the plan. */
  known: string;
  game: string;
}

export interface GamingProposalReview<Passage> {
  noun: GamingProposal['noun'];
  /** It holds statements that were not compared. */
  shortened: boolean;
  findings: ReadonlyArray<{ text: string; verdict: GamingProposalFinding<unknown>['verdict'];
    /** The passages beside the statement, each with the sentence that says most about it. */
    beside: ReadonlyArray<{ passage: Passage; point: string }>;
    /** The reply sees a conflict or a limit. That gives no verdict, but the statement stands before those that it agrees with. */
    disputed: boolean;
    /** For a statement that selects several things: what only the plan names, and what only the passages offer. */
    selection?: { plan: readonly string[]; source: readonly string[] } }>;
  /** Passages with something that the plan does not mention, and the names in them that it lacks. */
  leftOut: ReadonlyArray<{ passage: Passage; names: readonly string[] }>;
  /** Every passage that the review quotes. */
  passages: readonly Passage[];
  /** Statements that a whole review would have compared. What only a player can decide, such as a name for a pet, is not among them. */
  open: readonly string[];
}

/**
 * Set a draft beside the accepted passages. The reply says which passages are
 * about a statement. It is not trusted with more: a passage is dropped that
 * shares no word with the statement, or only one where other passages name the
 * thing that the statement speaks of. The passage that shares most words then
 * takes the place. If there is none either, the statement counts as not looked
 * at, and the review as not whole. A passage that proves a statement wrong is
 * found without the reply.
 */
export function reviewGamingProposal<Passage, Statement extends GamingReadingStatement>(proposal: GamingProposal, items: GamingProposal['items'],
  reply: { named: ReadonlyArray<readonly Passage[]>; views: ReadonlyArray<GamingDraftView | undefined> },
  { passages, accepted, text, about, statements, shown, known, game }: GamingReviewEvidence<Passage, Statement>): GamingProposalReview<Passage> {
  const vocabulary = new Map(passages.map(passage => [passage, gamingSourceTopicTerms(about(passage))]));
  const holds = (words: readonly string[], word: string) => words.some(other => gamingSameWord(word, other));
  const readable = [...new Set(passages.flatMap(statements))];
  const all = items.map(item => item.text).join('\n');
  // A name is missed once, at the statement that selects among its like.
  const missed = new Set<string>();
  const lacks = (passage: Passage) => gamingNamesLeftOut(text(passage), all, known).filter(name => !missed.has(name) && missed.add(name));
  const skipped: string[] = [];
  const findings = items.map((item, index) => {
    // The name of the game connects nothing.
    const words = gamingSourceTopicTerms(item.text).filter(word => !gamingTermCoverage(game, [word]));
    const shared = (passage: Passage) => words.filter(word => holds(vocabulary.get(passage)!, word)).length;
    const listed = (passage: Passage) => compareGamingSelection(item.text, about(passage)).shared.length;
    const closest = (score: (passage: Passage) => number, least: number) => passages.filter(passage => score(passage) >= least).sort((left, right) => score(right) - score(left)).slice(0, 1);
    // "Keep calling wolves from the Glass Shroud" speaks of the shroud. A name of one word can be any word.
    const things = gamingNamesIn(item.text).filter(name => name.includes(' ') && passages.some(passage => gamingNamesThing(about(passage), name)));
    const namesThing = (passage: Passage) => things.some(name => gamingNamesThing(about(passage), name));
    const named = reply.named[index].filter(passage => shared(passage) > (things.length && !namesThing(passage) ? 1 : 0));
    const nearest = named.some(passage => !things.length || namesThing(passage)) ? [] : closest(shared, Math.max(2, words.length / 2)).filter(passage => !named.length || namesThing(passage));
    // "Skills: Marsh Wolf, Bone Hound and Fog Step" belongs beside the passage that lists them, also where the reply names another one.
    const list = named.some(passage => listed(passage) > 1) ? [] : closest(listed, 2);
    const related = list.length ? list : [...nearest, ...named];
    // A conflict that the words of a page prove does not depend on whether the reply has found the passage.
    const refuting = reply.views[index] === 'agrees' ? [] : passages.flatMap(passage => shown(passage).filter(({ premise }) => gamingSentenceRefutes(item.text, premise, accepted)).map(({ statement }) => statement));
    const { verdict, statements: said } = compareGamingProposalItem(item, readable, related.flatMap(passage => statements(passage).slice(0, 1)), refuting);
    if (reply.named[index].length && verdict === 'unchecked') skipped.push(item.text);
    const quoted = [...new Set(said.map(statement => passages.find(passage => statements(passage).includes(statement))!))].slice(0, MAX_BESIDE);
    const point = (passage: Passage) => {
      const own = shown(passage).map(({ statement }) => statement.text);
      const score = (sentence: string) => { const there = gamingSourceTopicTerms(sentence); return gamingSourceTopicTerms(item.text).filter(word => holds(there, word)).length; };
      // A verdict rests on a sentence of its own. Without one, the sentence counts that shares most words with the statement.
      return own.find(sentence => verdict !== 'related' && said.some(statement => statement.text === sentence)) ?? own.sort((left, right) => score(right) - score(left))[0] ?? '';
    };
    const selected = verdict === 'unchecked' ? [] : quoted.map(passage => ({ passage, ...compareGamingSelection(item.text, about(passage)) })).filter(({ shared: common }) => common.length > 1);
    return { text: item.text, verdict, beside: quoted.map(passage => ({ passage, point: point(passage) })), disputed: ['conflicts', 'limits'].includes(reply.views[index] ?? 'none'),
      ...(selected.length ? { selection: { plan: selected[0].lacking.filter(name => selected.every(({ lacking }) => lacking.includes(name))), source: selected.flatMap(({ passage }) => lacks(passage)) } } : {}) };
  });
  const leftOut = (reply.named[items.length] ?? []).slice(0, MAX_LEFT_OUT).map(passage => ({ passage, names: lacks(passage) }));
  const shortened = proposal.shortened || items.length < proposal.items.length;
  return { noun: proposal.noun, shortened, findings, leftOut, passages: [...new Set([...findings.flatMap(({ beside }) => beside.map(({ passage }) => passage)), ...leftOut.map(({ passage }) => passage)])],
    open: [...findings.every(({ verdict }) => verdict === 'unchecked') ? items.map(item => item.text) : skipped, ...(shortened ? ['Other statements of the ' + proposal.noun] : [])] };
}

/**
 * Print what was found about a draft. The server's own lines carry the verdicts,
 * the acquired text carries its citations. `notice` is the end of it, which says
 * what was not compared.
 */
export function printGamingProposalReview<Passage>({ noun, shortened, findings, leftOut }: GamingProposalReview<Passage>, { show, cite, recommend }: {
  /** Print passages that do not stand in the answer yet. */
  show: (passages: readonly Passage[]) => { printed: string[]; repeated: readonly Passage[] };
  /** The citation of a passage. */
  cite: (passage: Passage) => string;
  recommend: () => string[] }): { lines: string[]; notice: string } {
  if (!findings.length) { const notice = 'The ' + noun + ' was not compared with the accepted sources.'; return { lines: shortened ? [notice] : [], notice }; }
  const order = Object.keys(VERDICTS);
  const compared = findings.filter(({ verdict }) => verdict !== 'unchecked').sort((left, right) => order.indexOf(left.verdict) - order.indexOf(right.verdict) || Number(right.disputed) - Number(left.disputed));
  const unchecked = findings.filter(({ verdict }) => verdict === 'unchecked');
  const missing = ({ passage, names }: typeof leftOut[number]): string[] => {
    const lacks = names.length ? 'Not named in the ' + noun + ': ' + names.join(', ') : '';
    const { printed } = show([passage]);
    return printed.length ? [lacks && lacks + '.', ...printed].filter(Boolean) : lacks ? [lacks + ' ' + cite(passage)] : [];
  };
  const section = (title: string, entries: typeof leftOut) => { const lines = entries.flatMap(missing); return lines.length ? [[title, ...lines].join('\n')] : []; };
  const only = (who: string, names: readonly string[]) => names.length ? 'Only the ' + who + ' names: ' + names.join(', ') + '.' : '';
  const lines = ['About the ' + noun + ':', ...compared.map(({ text, verdict, beside, selection }) => {
    const { printed, repeated } = show(beside.map(({ passage }) => passage));
    return ['“' + text + '”', VERDICTS[verdict as keyof typeof VERDICTS], ...printed,
      // A passage is printed once. Later only the sentence is named that matters here.
      ...beside.filter(({ passage }) => repeated.includes(passage)).map(({ passage, point }) => 'As quoted above: ' + point + ' ' + cite(passage)),
      [only(noun, selection?.plan ?? []), only('source', selection?.source ?? [])].filter(Boolean).join(' ')].filter(Boolean).join('\n');
  }), ...section('What the ' + noun + ' leaves out:', leftOut.filter(({ names }) => names.length)), ...section('Also in the accepted sources:', leftOut.filter(({ names }) => !names.length)),
  ...recommend()];
  const rest = [...(unchecked.length ? [['No matching wording was found in the accepted passages for these statements. They were not checked against a source:', ...unchecked.map(({ text }) => '- “' + text + '”')].join('\n')] : []),
    ...(shortened ? ['Other statements of the ' + noun + ' were not compared.'] : [])];
  return { lines: [...lines, ...rest], notice: rest.join('\n\n') };
}
