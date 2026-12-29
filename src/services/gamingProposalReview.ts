import { gamingBlockDependsOn, gamingReadingSentences } from '@shared/gaming/gamingReadingPassages.js';
import { gamingChangeOverrides, gamingQuestionSubject, gamingStatementsDisagree, gamingStatementsEqual, type GamingReadingStatement } from '@shared/gaming/gamingReadingQuestion.js';
import { gamingSourceTopicTerms } from '@shared/gaming/gamingRetrievalPolicy.js';
import { gamingStatedSince } from '@shared/gaming/gamingStatedAmounts.js';
import { normalizeGamingDocumentTextBlocks } from '@shared/gaming/gamingDocumentTextNormalization.js';
import { filterGamingDocumentInstructions } from './gamingDocumentExtraction.js';

/**
 * A draft that another assistant wrote for the player's question, as single statements.
 *
 * It is untrusted text. It supports nothing, changes neither the question nor any
 * limit, and only the final stage sees it, after ARCANOS has reasoned on its own.
 */
export interface GamingProposal { items: ReadonlyArray<{ id: string; text: string }>; /** The draft holds statements that are not compared. */ shortened: boolean }

const MAX_DRAFT_CHARS = 6_000;
const MAX_ITEMS = 12;
const MAX_ITEM_CHARS = 300;

/** Read a draft as plain statements that can be quoted. Its own citations and links prove nothing and are dropped. */
export function readGamingProposal(draft: string): GamingProposal {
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
  return { items: readable.slice(0, MAX_ITEMS).map((sentence, index) => ({ id: 'draft_' + (index + 1), text: sentence })),
    shortened: draft.length > MAX_DRAFT_CHARS || readable.length !== sentences.length || readable.length > MAX_ITEMS };
}

/** The draft as a request names it: "this", or "my healing plan". The grapnel or the Ember Ring is no draft. */
const NAMED_DRAFT = String.raw`(?:(?:this|that|it)(?=\W*(?:$|\b(?:and|or|please|for me|over)\b))`
  + String.raw`|(?:this|that|my|our|the|your)\s+(?:[\p{L}'’-]+\s+){0,2}(?:plan|build|draft|setup|loadout|answer|guide|list|order|route|strategy|idea|team|deck|rotation|approach|advice|suggestion)s?\b)`;
const ONLY_REVIEW = new RegExp(String.raw`\b(?:check|review|look (?:at|over)|improve|critique|rate|judge|correct|go over)\s+${NAMED_DRAFT}(?:\s+(?:for\s+me|please|over|and))*`
  + String.raw`(?:\s+(?:tell|let)\s+me\s+(?:know\s+)?(?:what|where|if|whether|how)\b[^.?!]{0,60}\b(?:missing|wrong|right|correct|better|forgot(?:ten)?|improved?|think|works?))?\W*$`
  + String.raw`|\bwhat(?:['’]s|\s+is|\s+am\s+i|\s+did\s+i)\s+(?:missing|wrong|forget|miss)(?:\s+or\s+(?:missing|wrong))?(?:\s+(?:in|from|with|about)\s+${NAMED_DRAFT})?\W*$`
  + String.raw`|\b(?:is|does|are|will)\s+${NAMED_DRAFT}\s+(?:(?:really|actually|look|sound|seem)\s+)?(?:right|correct|good|ok(?:ay)?|hold up|work|sound|make sense)(?:\s+for\s+my\s+(?:[\p{L}-]+\s*){1,3})?\W*$`, 'iu');

/** A request that only asks for the review itself, such as "Can you check this plan and tell me what is missing or wrong?" */
export function asksOnlyForGamingReview(part: string): boolean {
  return ONLY_REVIEW.test(part);
}

export interface GamingProposalFinding<Statement> { item: { id: string; text: string }; verdict: 'same' | 'different' | 'both' | 'related' | 'unchecked'; statements: Statement[] }

/**
 * Set one statement of a draft beside accepted statements, which stand in page
 * order. Only equal wording, or a differing number, denial or excluded name,
 * gives a verdict. Everything else that the final stage points to is shown
 * without one. Equal words confirm nothing where the page asks them, where its
 * next sentence limits or corrects them, where a later change overrides them, or
 * where the draft says "it", which can be another thing.
 */
export function compareGamingProposalItem<Statement extends GamingReadingStatement>(item: { id: string; text: string }, statements: readonly Statement[],
  related: readonly Statement[]): GamingProposalFinding<Statement> {
  const said = { text: item.text, source: 0, headings: [] };
  const subject = gamingQuestionSubject(': ' + item.text);
  const same = gamingBlockDependsOn('', item.text) ? [] : statements.filter((statement, at) => gamingStatementsEqual(gamingStatedSince(statement.text), item.text) && !statement.text.includes('?')
    && !(statements[at + 1]?.source === statement.source && gamingBlockDependsOn(statement.text, statements[at + 1].text)) && !statements.some(other => gamingChangeOverrides(other, statement)));
  const compared = new Map(statements.map(statement => [statement, gamingChangeOverrides(statement, said) ? 'opposite' : gamingStatementsDisagree(said, statement, subject)]));
  const different = statements.filter(statement => compared.get(statement) === 'opposite');
  // A sentence that rules out what the draft names can also state a condition. It is shown without a verdict.
  const about = [...new Set([...statements.filter(statement => compared.get(statement) === 'rules_out'), ...related])];
  return { item, verdict: same.length && different.length ? 'both' : different.length ? 'different' : same.length ? 'same' : about.length ? 'related' : 'unchecked',
    statements: same.length || different.length ? [...same, ...different] : about };
}

const VERDICTS = { same: 'This matches an accepted source:', different: 'This differs from an accepted source:', both: 'The accepted sources do not agree on this:',
  related: 'An accepted source says about this:' } as const;

/** Print what was found about a draft. The server's own lines carry the verdicts, the acquired text carries its citations. */
export function printGamingProposalReview(findings: ReadonlyArray<{ finding: GamingProposalFinding<unknown>; passages: readonly string[] }>,
  leftOut: readonly string[], shortened: boolean): string[] {
  if (!findings.length) return shortened ? ['The draft was not compared with the accepted sources.'] : [];
  const unchecked = findings.filter(({ finding }) => finding.verdict === 'unchecked');
  return ['About the draft:', ...findings.flatMap(({ finding: { item, verdict }, passages }) => verdict === 'unchecked' ? []
    : [['“' + item.text + '”', VERDICTS[verdict], ...passages].join('\n')]),
  ...(leftOut.length ? [['Also in the accepted sources:', ...leftOut].join('\n')] : []),
  ...(unchecked.length ? [['No matching wording was found in the accepted passages for these statements. They were not checked against a source:',
    ...unchecked.map(({ finding }) => '- “' + finding.item.text + '”')].join('\n')] : []),
  ...(shortened ? ['Other statements of the draft were not compared.'] : [])];
}
