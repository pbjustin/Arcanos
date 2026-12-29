import { gamingBlockDependsOn, gamingReadingSentences } from '@shared/gaming/gamingReadingPassages.js';
import { gamingChangeOverrides, gamingNamesSideBySide, gamingQuestionParts, gamingQuestionSubject, gamingStatementsDisagree, gamingStatementsEqual, type GamingReadingStatement } from '@shared/gaming/gamingReadingQuestion.js';
import { gamingSourceTopicTerms } from '@shared/gaming/gamingRetrievalPolicy.js';
import { gamingNamesIn, gamingNamesThing } from '@shared/gaming/gamingStatementSupport.js';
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
/** "For an Expert Venture in SWTOR" belongs to the plan. What follows an "or" is another question. */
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
  const same = gamingBlockDependsOn('', item.text) ? [] : statements.filter((statement, at) => gamingStatementsEqual(statement.text, item.text) && !statement.text.includes('?')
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

/** Whether a text names a thing. "Summon Bone Minions" is in a plan that has bone minions. */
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

export interface GamingProposalReview<Passage> {
  noun: GamingProposal['noun'];
  shortened: boolean;
  /** `disputed`: the reply sees a conflict or a limit. It gives no verdict, but stands before what it agrees with. */
  findings: ReadonlyArray<{ finding: GamingProposalFinding<{ text: string }>; passages: readonly Passage[]; disputed: boolean;
    /** For a statement that selects several things: what only the plan names, and what only the passages offer. */
    selection?: { plan: readonly string[]; source: readonly string[] } }>;
  /** Passages with something that the plan does not mention, and the names in them that it lacks. */
  leftOut: ReadonlyArray<{ passage: Passage; names: readonly string[] }>;
  /** Print passages that do not stand in the answer yet. */
  show: (passages: readonly Passage[]) => { printed: string[]; repeated: readonly Passage[] };
  /** The citation of a passage. */
  cite: (passage: Passage) => string;
  /** The sentence of a passage that says most about a statement. */
  point: (passage: Passage, finding: GamingProposalFinding<{ text: string }>) => string;
  recommend: () => string[];
}

/** Print what was found about a draft. The server's own lines carry the verdicts, the acquired text carries its citations. */
export function printGamingProposalReview<Passage>({ noun, shortened, findings, leftOut, show, cite, point, recommend }: GamingProposalReview<Passage>): string[] {
  if (!findings.length) return shortened ? ['The ' + noun + ' was not compared with the accepted sources.'] : [];
  const unchecked = findings.filter(({ finding }) => finding.verdict === 'unchecked');
  const order = Object.keys(VERDICTS);
  const compared = findings.filter(({ finding }) => finding.verdict !== 'unchecked')
    .sort((left, right) => order.indexOf(left.finding.verdict) - order.indexOf(right.finding.verdict) || Number(right.disputed) - Number(left.disputed));
  const missing = (entry: GamingProposalReview<Passage>['leftOut'][number]): string[] => {
    const names = entry.names.length ? 'Not named in the ' + noun + ': ' + entry.names.join(', ') : '';
    const { printed } = show([entry.passage]);
    return printed.length ? [names && names + '.', ...printed].filter(Boolean) : names ? [names + ' ' + cite(entry.passage)] : [];
  };
  const section = (title: string, entries: GamingProposalReview<Passage>['leftOut']) => { const lines = entries.flatMap(missing); return lines.length ? [[title, ...lines].join('\n')] : []; };
  return ['About the ' + noun + ':', ...compared.map(({ finding, passages, selection }) => {
    const { printed, repeated } = show(passages);
    // A passage is printed once. Later only the sentence is named that matters here.
    return ['“' + finding.item.text + '”', VERDICTS[finding.verdict as keyof typeof VERDICTS], ...printed, ...repeated.map(passage => 'As quoted above: ' + point(passage, finding) + ' ' + cite(passage)),
      ...(selection && selection.plan.length + selection.source.length ? [[selection.plan.length ? 'Only the ' + noun + ' names: ' + selection.plan.join(', ') + '.' : '', selection.source.length ? 'Only the source names: ' + selection.source.join(', ') + '.' : ''].filter(Boolean).join(' ')] : [])].join('\n');
  }), ...section('What the ' + noun + ' leaves out:', leftOut.filter(({ names }) => names.length)), ...section('Also in the accepted sources:', leftOut.filter(({ names }) => !names.length)),
  ...recommend(),
  ...(unchecked.length ? [['No matching wording was found in the accepted passages for these statements. They were not checked against a source:',
    ...unchecked.map(({ finding }) => '- “' + finding.item.text + '”')].join('\n')] : []),
  ...(shortened ? ['Other statements of the ' + noun + ' were not compared.'] : [])];
}
