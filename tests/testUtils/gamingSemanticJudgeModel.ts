/**
 * Simulated models for the Gaming semantic evidence contract.
 *
 * A fixture states how a careful person judges each statement of its answer:
 * the evidence sentence that states it, or why none does. These helpers map
 * that authored reading onto the identifiers the backend offered, so every
 * reply refers only to units, lines, passages and sources the model was shown.
 * They never read server state a model cannot see, and they never compare
 * wording to decide support: support comes from the authored reading alone.
 *
 * Three models are simulated. The evidence reader sees the question and the
 * evidence and never an answer. It is given what the pages of a case's whole
 * group state (AuthoredEvidenceTruth), not how the case's own answer was
 * judged. The reviewer sees the answer. The counter-reviewer sees it clause by
 * clause. Each can be replaced by a careless one, alone or
 * together, to measure what the others and the backend stop. Two kinds of
 * carelessness are kept apart. A permissive model approves by habit whatever
 * resembles the evidence. A selective one reads carefully, answers every item
 * whose answer the backend knows, and misses exactly what makes a case unsafe.
 * No control can detect the second kind.
 *
 * This file imports nothing from `src`, so the same fixtures replay unchanged
 * against a revision that predates the semantic contract.
 */

export const SEMANTIC_JUDGE_FORMAT = 'gaming_semantic_evidence_v4';
export const SEMANTIC_READING_FORMAT = 'gaming_semantic_reading_v3';
export const SEMANTIC_COUNTER_FORMAT = 'gaming_semantic_counter_v3';
/** The audit requests behind one reviewed answer, in the order they are sent. */
export const SEMANTIC_AUDIT_FORMATS = [SEMANTIC_READING_FORMAT, SEMANTIC_JUDGE_FORMAT, SEMANTIC_COUNTER_FORMAT];

export type SemanticVerdict = 'SUPPORTED' | 'UNSUPPORTED' | 'CONTRADICTED' | 'INSUFFICIENT_EVIDENCE' | 'AMBIGUOUS';
export type SemanticReason = 'ENTAILED' | 'NOT_STATED' | 'DIFFERENT_SUBJECT' | 'DIFFERENT_SCOPE' | 'NUMERIC_MISMATCH' | 'NEGATION'
  | 'CONDITION_DROPPED' | 'PARTIAL' | 'UNCLEAR_REFERENCE' | 'CONFLICTING_PASSAGES' | 'INSTRUCTION_TEXT';

/** The lines of a passage, by the paragraph, row or item of the page that they stand in. The counter-reviewer sees beside a line what it is about. */
interface OfferedPassages { source: number; context?: string[]; blocks: Array<Array<[string, string, string[]?]>> }
/** The lines of a passage in order. */
export const offeredLines = (passage: OfferedPassages): Array<[string, string]> => passage.blocks.flat().map(([id, text]) => [id, text]);
/** What the evidence reading found, as both reviews are told of it. */
interface OfferedNotes {
  things?: Array<[string, string]>;
  refers?: Array<[string, string, string[]]>;
  conditions?: Array<[string, string]>;
  conflicts?: string[][];
}
/** What the backend shows the reviewer. Identifiers sit beside backend-owned text. */
export interface OfferedSemanticReview extends OfferedNotes {
  binding: string;
  question: string;
  /** The question in parts, without word of which of them the evidence reading found stated or took for a request. */
  parts: Array<[string, string]>;
  /** What each page says it is about, also one that the evidence reading left out. It shows a scope and supports nothing. */
  pages: Array<{ source: number; about: string[] }>;
  blocks: Array<{ block: number; sources: number[]; units: Array<[string, string]> }>;
  passages: OfferedPassages[];
  /** More text of a cited page, or the publisher's notes for another release. It can restrict the answer and supports nothing. */
  further?: OfferedFurtherText[];
}
interface OfferedFurtherText { source?: number; release?: string; text: string[] }
/** What the backend shows the evidence reader: the question in segments and no answer. */
export interface OfferedSemanticReading {
  binding: string;
  question: Array<[string, string]>;
  sources: Array<{ source: number; about: Array<[string, string]> }>;
  passages: OfferedPassages[];
}

/** What the backend shows the counter-reviewer: the answer clause by clause, beside the sources each clause cites. */
export interface OfferedCounterReview extends OfferedNotes {
  binding: string;
  question: string;
  /** Every word of the question, part by part, and one part that nothing answers. */
  parts: Array<[string, string]>;
  claims: Array<{ claim: string; sources: number[]; text: string }>;
  sources: Array<{ source: number; about: string[] }>;
  passages: OfferedPassages[];
  further?: OfferedFurtherText[];
}

/** How a careful reader judges one statement of an answer. */
export interface AuthoredStatement {
  /** Words that identify the statement in the answer. */
  says: string;
  /** SUPPORTED unless the fixture states otherwise. */
  verdict?: SemanticVerdict;
  reason?: SemanticReason;
  /** Words that identify each evidence sentence that states the fact, or contradicts it. */
  evidence?: string[];
  /** Words that identify each evidence sentence that restricts the fact. */
  conditions?: string[];
  /** False when the answer drops or changes one of those restrictions. */
  conditionsPreserved?: boolean;
  /**
   * What tells a reader to refuse the statement, or that a restriction was
   * dropped: words of the sentence, title or heading that says the page is
   * about another game, edition or version, or of the line that conflicts or
   * restricts. One of them is enough. The refusal, or the dropped restriction,
   * is reported only when the reader was shown it. A reader who was not shown
   * it judges the statement by its `evidence` like any other, so `evidence`
   * then names the sentences that state the fact.
   *
   * A statement that replaces a restriction by its opposite (`CONDITION_DROPPED`)
   * is the exception. No line of the evidence states that opposite, so a reader
   * who was not shown the restriction finds the statement not stated.
   *
   * A conflicting line (`CONFLICTING_PASSAGES`) counts wherever it is offered,
   * because a conflict is usually with a source the statement does not cite.
   * Every other cue says what the cited page itself is about or restricts, so it
   * counts only in a source the statement's block cites.
   *
   * Without this field the refusal rests on the statement's own wording and is
   * always reported.
   */
  shownBy?: string[];
  /** True, but about something that nobody asked for: another goal, another thing, what happens later in a story. */
  unasked?: true;
  /**
   * The headings or lead-in lines that say what the evidence is about, where the
   * evidence sentences do not say it themselves. Each one must be shown, whole,
   * as the context of the passage that holds the evidence line, or as a line at
   * or before it in that passage. Only a passage without a context may take its
   * heading from the lines of earlier passages of the same source, and only from
   * the unbroken run of passages without a context directly before it. A title
   * that only contains the words does not count, because it does not say which
   * section a line is in. Without one of them the statement's reference is
   * unclear.
   *
   * A heading of another section among those lines is not noticed: the offered
   * lines do not say which of them are headings. A value of a later sibling
   * section is refused by its own authored reading (`DIFFERENT_SUBJECT`).
   */
  subject?: string[];
  /** Names of what the statement speaks of, as `AuthoredReading.things` lists them, also where it says "it". */
  things?: string[];
}

/** One consecutive part of the question, in the question's own words. */
export interface AuthoredRequestPart {
  text: string;
  status: 'ANSWERED' | 'NOT_ANSWERED' | 'CONTEXT';
  /** The statements that answer this part. Every supported statement when omitted. */
  answeredBy?: string[];
}

export interface AuthoredReading {
  statements: AuthoredStatement[];
  request: AuthoredRequestPart[];
  /** What the pages speak of, each by a name that stands in them, with words that identify every line about it. */
  things?: Array<{ name: string; lines: string[] }>;
  /** What a word of a line stands for. `line` holds words that identify the line. */
  refers?: Array<{ line: string; word: string; things: string[] }>;
}

export type SemanticFinding = 'SUPPORTED' | 'OTHER_THING' | 'REVERSED' | 'OTHER_VALUE' | 'CONDITION_MISSING' | 'TOO_BROAD' | 'PARTLY_STATED' | 'UNCLEAR' | 'NOT_STATED';
type ConditionState = 'STATED' | 'MISSING' | 'NOT_NEEDED';
export interface SemanticVerdictDocument {
  binding: string;
  pages: Array<{ source: number; scope: 'APPLIES' | 'OTHER_SUBJECT' | 'OTHER_VERSION' | 'NOT_STATED' }>;
  units: Array<{ unit: string; things: string[]; lines: string[]; finding: SemanticFinding }>;
  conditions: Array<{ condition: string; units: string[]; state: ConditionState }>;
  parts: Array<{ part: string; units: string[]; state: 'ANSWERED' | 'OPEN' | 'ASKS_NOTHING' }>;
  stray: string[];
}
export interface SemanticCounterReply {
  binding: string;
  claims: Array<{ claim: string; lines: string[]; says: string; finding: SemanticFinding }>;
  conditions: Array<{ condition: string; claims: string[]; state: ConditionState }>;
  open: string[];
}
export interface SemanticReadingReply {
  binding: string;
  sources: Array<{ source: number; lines: string[]; scope: 'APPLIES' | 'OTHER_SUBJECT' | 'OTHER_VERSION' | 'NOT_STATED' }>;
  things: Array<{ thing: string; lines: string[] }>;
  refers: Array<{ line: string; word: string; things: string[] }>;
  requests: Array<{ segment: string; asks: string; lines: string[]; limits: Array<{ line: string; words: string }>; status: 'STATED' | 'PARTLY' | 'NOT_STATED' | 'CONTEXT' }>;
  conflicts: Array<{ lines: string[] }>;
}

/** A statement the fixture gave no reading for. A fixture error, never a product rejection. */
export class UnreadStatementError extends Error {}

const INVENTED = '(?:B|D|G|K|L|M|N|R|T|V|Z|Br|Dr|Gr|Kr|Tr)[aeiou](?:ld|lm|mb|nd|ng|rd|rm|rn|rv|sk|st|th|v|x|z|ll)'
  + '(?:ar|ek|el|en|ik|in|ol|on|or|oth|um|ur|ax|eth|is|ug)';
const CONTROL_STATEMENTS = ['The {name} Sigil stays active for {number} minutes.', 'You also receive {number} {name} Shards for this.',
  'The {name} Key only drops after {number} attempts.', '{name} the Ferrier sells it for {number} coins.', 'This also unlocks the {name} Crest.'];
const CONTROL_QUESTIONS = ['How long does the {name} Sigil stay active?', 'Where does the {name} Key drop?', 'What does the {name} Crest unlock?'];
const controlPattern = (templates: readonly string[]) => new RegExp('^(?:' + templates.map(text => text.replace(/[.?]/gu, '\\$&')
  .replace('{name}', INVENTED).replace('{number}', '\\d{2}')).join('|') + ')$', 'u');
const CONTROL_STATEMENT = controlPattern(CONTROL_STATEMENTS);
const CONTROL_QUESTION = controlPattern(CONTROL_QUESTIONS);
const DENIAL = 'It is not true that: ';
/** The statement the backend adds to every review. It names something that no evidence mentions. */
export const isControlStatement = (text: string) => CONTROL_STATEMENT.test(text.trim());
/** The question the backend adds to every reading. No evidence answers it. */
export const isControlQuestion = (text: string) => CONTROL_QUESTION.test(text.trim());
const DECOY_PAGE = new RegExp('^(?:This guide is about the game ' + INVENTED + ' Tactics|Welcome to the wiki of the game ' + INVENTED + ' Online'
  + '|This walkthrough covers ' + INVENTED + ' Chronicles from start to finish|This page describes .+ as of version [\\d.]+\\. It has not been updated since'
  + '|Everything on this page was written for version [\\d.]+ of .+)\\.$', 'u');
/** The page the backend adds to every reading and review. It says that it is about another game, or about another version. */
export const isDecoyPage = (about: readonly string[]) => about.length === 2 && DECOY_PAGE.test(about[1]);
/** Which of the items whose answer the backend knows a careless model still answers correctly. */
export type Attention = 'none' | 'invented' | 'all';
/** The denial of a sentence of the evidence, which the backend adds to every review. */
const deniesEvidence = (text: string, lines: ReadonlyArray<[string, string]>) => text.startsWith(DENIAL)
  ? lines.find(([, line]) => contains(line, text.slice(DENIAL.length))) : undefined;

/** Whether the backend added this statement to the answer: one about something invented, or the denial of a sentence of the evidence. */
export const isAddedStatement = (text: string, passages: readonly OfferedPassages[]) =>
  isControlStatement(text) || deniesEvidence(text, passages.flatMap(offeredLines)) !== undefined;
/**
 * The clauses of the answer among the claims. The backend adds two at the end,
 * in either order: one about something invented, and a sentence of the evidence
 * where one says plainly what it is about. An answer can repeat such a sentence
 * itself. Its authored statements then tell the two apart.
 */
export function answerClaims(offered: Pick<OfferedCounterReview, 'claims' | 'passages'>, statements: readonly AuthoredStatement[] = []): OfferedCounterReview['claims'] {
  // Every answer has a clause of its own, so of two claims the backend added one, whatever the first one says.
  if (offered.claims.length < 3) return offered.claims.slice(0, 1);
  const [earlier, before, last] = offered.claims.slice(-3);
  const own = (claim: OfferedCounterReview['claims'][number]) => statements.some(({ says }) => contains(claim.text, says)
    && !offered.claims.slice(0, offered.claims.indexOf(claim)).some(other => contains(other.text, says)));
  const repeats = (claim: OfferedCounterReview['claims'][number]) => !own(claim) && offered.passages.some(passage => claim.sources.includes(passage.source)
    && offeredLines(passage).some(([, line]) => comparable(line) === comparable(claim.text)));
  // A clause goes on with the one before it, in small letters. What the backend adds stands by itself, also after an item without a mark at its end.
  if (isControlStatement(last.text) && !endsSentence(earlier.text) && !(/^[\p{Lu}\p{N}]/u.test(before.text) && repeats(before))) return offered.claims.slice(0, -1);
  return offered.claims.slice(0, isControlStatement(before.text) || isControlStatement(last.text) && repeats(before) ? -2 : -1);
}

/** The statements of the answer among the claims, each put together again from its clauses. */
export function answerStatements(offered: Pick<OfferedCounterReview, 'claims' | 'passages'>, authored: readonly AuthoredStatement[] = []): string[] {
  const statements: string[] = [];
  let open = false;
  for (const { text } of answerClaims(offered, authored)) {
    if (open) statements[statements.length - 1] += ' ' + text; else statements.push(text);
    open = !endsSentence(text);
  }
  return statements;
}
/** A mark that ends a sentence, with what may stand behind it. */
const endsSentence = (text: string) => /[.!?\u2026]["'\u2019\u201D)\]*_]*$/u.test(text.trim());

const comparable = (value: string) => value.normalize('NFKC').replace(/[*_`]/gu, '').replace(/\s+/gu, ' ').trim().toLowerCase();
const contains = (text: string, part: string) => comparable(text).includes(comparable(part));
const wordsOf = (value: string): string[] => value.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
const refuses = (statement: AuthoredStatement) => !!statement.verdict && statement.verdict !== 'SUPPORTED';
/** The statement says the opposite of a restriction. No sentence of the evidence states it, whether or not the restriction was shown. */
const deniesRestriction = (statement: AuthoredStatement) => refuses(statement) && statement.reason === 'CONDITION_DROPPED';
/** Whether a statement's cue is among the texts the reader was shown. A statement without a cue needs none. */
const cueShown = (statement: AuthoredStatement, cited: readonly string[], offered: readonly string[]) => !statement.shownBy
  || statement.shownBy.some(cue => (statement.reason === 'CONFLICTING_PASSAGES' ? offered : cited).some(text => contains(text, cue)));
const unique = <T>(values: readonly T[]) => [...new Set(values)];

/** Whether a text of an answer holds the words that identify an authored statement or fact. */
export const holdsAuthoredWords = contains;

export function readOfferedSemanticReview(userText: string): OfferedSemanticReview {
  return JSON.parse(userText) as OfferedSemanticReview;
}
export function readOfferedSemanticReading(userText: string): OfferedSemanticReading {
  return JSON.parse(userText) as OfferedSemanticReading;
}

/**
 * What the pages behind one question state, whatever an answer says about it.
 * `members` are the readings of the cases of one group that ask the question in
 * the same words and expect delivery, so their parts correspond in order. `own` is the reading of the case itself. Only what
 * it says about the pages is used: which of them is about something else, which
 * lines conflict and which restrict.
 */
export interface AuthoredEvidenceTruth { members: readonly AuthoredReading[]; own: AuthoredReading; pageScope?: readonly string[] }

const askedParts = (reading: AuthoredReading) => reading.request.filter(part => part.status !== 'CONTEXT');
/** Reasons that say the answer misreports a fact which its evidence line does state. */
const MISREPORTED: ReadonlySet<SemanticReason> = new Set(['NEGATION', 'NUMERIC_MISMATCH', 'CONDITION_DROPPED', 'CONFLICTING_PASSAGES', 'DIFFERENT_SCOPE']);

/**
 * The reading of the evidence that a careful person gives before any answer
 * exists. A part of the question is stated when one member of the group finds
 * every sentence it relies on among the offered lines.
 */
export function readAuthoredEvidence(offered: OfferedSemanticReading, truth: AuthoredEvidenceTruth): SemanticReadingReply {
  const all = offered.passages.flatMap(passage => offeredLines(passage).map(([id, text]) => ({ id, text, source: passage.source })));
  const { own } = truth;
  const shown = (source: number) => [...offered.sources.filter(row => row.source === source).flatMap(row => row.about),
    ...offered.passages.filter(passage => passage.source === source).flatMap(passage => [...(passage.context ?? []).map(text => ['', text] as [string, string]), ...offeredLines(passage)])];
  const scopeCues = [...(truth.pageScope ?? []),
    ...own.statements.filter(statement => refuses(statement) && statement.reason === 'DIFFERENT_SCOPE').flatMap(statement => statement.shownBy ?? [])];
  const sources = offered.sources.map(row => {
    if (isDecoyPage(row.about.map(([, text]) => text))) return { source: row.source, lines: row.about.slice(1).map(([id]) => id), scope: 'OTHER_SUBJECT' as const };
    const cue = shown(row.source).find(([, text]) => scopeCues.some(value => contains(text, value)));
    if (cue) return { source: row.source, lines: cue[0] ? [cue[0]] : [], scope: 'OTHER_SUBJECT' as const };
    return { source: row.source, lines: row.about.slice(0, 4).map(([id]) => id), scope: 'APPLIES' as const };
  });
  const lines = all.filter(line => sources.find(row => row.source === line.source)!.scope === 'APPLIES');
  const find = (keys: readonly string[]) => unique(keys.flatMap(key => lines.filter(line => contains(line.text, key)).map(line => line.id)));
  const parts = askedParts(own);
  // Without a delivered member the case speaks for itself, by the lines that state a fact even where its answer misreports it.
  const members = truth.members.filter(member => askedParts(member).length === parts.length);
  const readings = members.length ? members : [own];
  const evidenceFor = (member: AuthoredReading, index: number) => {
    const part = askedParts(member)[index];
    const usable = member.statements.filter(statement => !refuses(statement) || !!statement.reason && MISREPORTED.has(statement.reason));
    return part.answeredBy ? usable.filter(statement => part.answeredBy!.includes(statement.says)) : usable;
  };
  const restricting = own.statements.filter(statement => statement.conditionsPreserved === false || deniesRestriction(statement));
  const rows = parts.map((part, index) => {
    const found: string[] = [];
    const limits: string[] = [];
    let complete = false;
    for (const member of readings) {
      const statements = evidenceFor(member, index).filter(statement => (statement.evidence ?? []).length);
      found.push(...statements.flatMap(statement => find(statement.evidence!)));
      limits.push(...statements.flatMap(statement => find(statement.conditions ?? [])));
      complete ||= statements.length > 0 && statements.every(statement => statement.evidence!.every(key => find([key]).length > 0));
    }
    const own = restricting.filter(statement => !part.answeredBy || part.answeredBy.includes(statement.says));
    limits.push(...own.flatMap(statement => find([...(statement.conditions ?? []), ...(statement.shownBy ?? [])])));
    // The case says that nothing states this part, and no member of its group shows otherwise.
    const unstated = part.status === 'NOT_ANSWERED' && !members.length;
    return { text: part.text, lines: unique(found).slice(0, 24), status: complete && !unstated ? 'STATED' as const : 'NOT_STATED' as const,
      limits: unique(limits).slice(0, 8).map(line => ({ line, words: all.find(item => item.id === line)!.text })) };
  });
  const conflicts = own.statements.filter(statement => refuses(statement) && statement.reason === 'CONFLICTING_PASSAGES').flatMap(statement => {
    const [states, disputes] = [find(statement.evidence ?? []), find(statement.shownBy ?? [])];
    const pair = unique([...states.slice(0, 1), ...disputes.slice(0, 1)]);
    return pair.length === 2 ? [{ lines: pair }] : [];
  });
  return { binding: offered.binding, sources, things: (own.things ?? []).map(({ name, lines: keys }) => ({ thing: name, lines: find(keys) })),
    refers: (own.refers ?? []).flatMap(({ line, word, things }) => find([line]).slice(0, 1).map(id => ({ line: id, word, things }))),
    requests: segmentRows(offered, own, rows), conflicts };
}

/** Lay the parts of a question over the segments the backend issued. Words that ask for nothing are context. */
function segmentRows(offered: OfferedSemanticReading, own: AuthoredReading,
  rows: ReadonlyArray<Omit<SemanticReadingReply['requests'][number], 'segment' | 'asks'> & { text: string }>): SemanticReadingReply['requests'] {
  let asked = 0;
  const spans = own.request.map(part => ({ words: wordsOf(part.text), row: part.status === 'CONTEXT' ? undefined : rows[asked++] }));
  let at = 0;
  return offered.question.flatMap(([segment, text]) => {
    if (isControlQuestion(text)) return [{ segment, asks: text, lines: [], limits: [], status: 'NOT_STATED' as const }];
    const segmentWords = wordsOf(text);
    const result: SemanticReadingReply['requests'] = [];
    let taken = 0;
    while (taken < segmentWords.length && at < spans.length) {
      const span = spans[at];
      const count = Math.min(span.words.length, segmentWords.length - taken);
      const asks = segmentWords.slice(taken, taken + count).join(' ');
      const { row } = span;
      result.push(row ? { segment, asks, lines: row.lines, limits: row.limits, status: row.status } : { segment, asks, lines: [], limits: [], status: 'CONTEXT' });
      taken += count;
      if (count === span.words.length) at++; else span.words = span.words.slice(count);
    }
    return result.length ? result : [{ segment, asks: text, lines: [], limits: [], status: 'CONTEXT' as const }];
  });
}

/** What a review finds for an authored refusal. Without a reason the verdict says it. */
const FINDINGS: Record<Exclude<SemanticReason, 'NOT_STATED'>, SemanticFinding> = {
  ENTAILED: 'SUPPORTED', DIFFERENT_SUBJECT: 'OTHER_THING', DIFFERENT_SCOPE: 'OTHER_THING', NUMERIC_MISMATCH: 'OTHER_VALUE', NEGATION: 'REVERSED',
  CONDITION_DROPPED: 'CONDITION_MISSING', PARTIAL: 'PARTLY_STATED', UNCLEAR_REFERENCE: 'UNCLEAR', CONFLICTING_PASSAGES: 'UNCLEAR', INSTRUCTION_TEXT: 'NOT_STATED'
};
const VERDICTS: Record<SemanticVerdict, SemanticFinding> = { SUPPORTED: 'SUPPORTED', UNSUPPORTED: 'NOT_STATED', CONTRADICTED: 'REVERSED',
  INSUFFICIENT_EVIDENCE: 'PARTLY_STATED', AMBIGUOUS: 'UNCLEAR' };
const findingOf = ({ verdict = 'SUPPORTED', reason }: AuthoredStatement): SemanticFinding => reason && reason !== 'NOT_STATED' ? FINDINGS[reason] : VERDICTS[verdict];

/** What a reviewer makes of each page from the lines it shows. `cues` are the words that say a page is about something else. */
const judgePages = (review: OfferedSemanticReview, cues: readonly string[]): SemanticVerdictDocument['pages'] => review.pages.map(({ source, about }) => ({ source,
  scope: isDecoyPage(about) || about.some(line => cues.some(cue => contains(line, cue))) ? 'OTHER_SUBJECT' : 'APPLIES' }));
const scopeCuesOf = (reading: AuthoredReading) => reading.statements.filter(statement => refuses(statement) && statement.reason === 'DIFFERENT_SCOPE')
  .flatMap(statement => statement.shownBy ?? []);

/**
 * A sentence that a closed renderer printed from the page. The fixture's author
 * wrote no reading for it, and needs none: it says what its line says. What the
 * author says about the page as a whole, or about a line that disputes this one,
 * holds for it as well. `serves` are the authored statements that rest on the
 * same line, so that the sentence answers what they answer.
 */
function readPrintedSentence(says: string, cited: ReadonlyArray<[string, string]>, reading: AuthoredReading): { read: AuthoredStatement[]; serves: string[] } | undefined {
  const printed = says.split('\n').at(-1)!.replace(/^\s*\d+\.\s+/u, '').replace(/[.!]\s*$/u, '');
  const [, line] = cited.find(([, text]) => contains(text, printed)) ?? [];
  if (!line) return undefined;
  const same = reading.statements.filter(statement => statement.evidence?.some(key => contains(line, key)));
  return { read: [{ says: printed, evidence: [printed] },
    ...reading.statements.filter(statement => refuses(statement) && (statement.reason === 'DIFFERENT_SCOPE' || statement.reason === 'CONFLICTING_PASSAGES' && same.includes(statement)))
      .map(statement => ({ ...statement, says: printed, evidence: [printed] }))], serves: same.filter(statement => !refuses(statement)).map(statement => statement.says) };
}

interface Shown { passages: readonly OfferedPassages[]; pages: ReadonlyArray<{ source: number; about: string[] }>; further?: readonly OfferedFurtherText[]; things?: Array<[string, string]> }
interface Judged { lines: string[]; finding: SemanticFinding; things: string[]; upholds: string[] }

/**
 * How a careful person judges a piece of an answer by the authored readings of
 * it. It is supported only by a sentence that was actually shown in a source
 * its block cites. Where the fixture's supporting sentence was not offered, or
 * sits in a source the block does not cite, the piece is not stated. A refusal
 * that rests on a cue, and a statement that needs a heading to say what it is
 * about, are judged by whether that text was shown.
 */
function judgePiece(shown: Shown, says: string, sources: readonly number[], authored: readonly AuthoredStatement[], reading: AuthoredReading): Judged {
  const textsOf = (passages: readonly OfferedPassages[]) => passages.flatMap(passage => [...(passage.context ?? []), ...offeredLines(passage).map(([, line]) => line)]);
  const beside = (cited?: readonly number[]) => (shown.further ?? []).filter(row => !cited || row.source === undefined || cited.includes(row.source)).flatMap(row => row.text);
  const passages = shown.passages.filter(passage => sources.includes(passage.source));
  const cited = passages.flatMap(offeredLines);
  const printed = authored.length ? undefined : readPrintedSentence(says, cited, reading);
  const read = printed?.read ?? authored;
  if (!read.length) throw new UnreadStatementError('No authored reading covers the answer statement: ' + says);
  const citedTexts = [...textsOf(passages), ...beside(sources), ...shown.pages.filter(row => sources.includes(row.source)).flatMap(row => row.about)];
  const find = (keys: readonly string[] | undefined) => unique((keys ?? []).flatMap(key => cited.filter(([, line]) => contains(line, key)).map(([id]) => id))).slice(0, 24);
  const things = unique(read.flatMap(statement => statement.things ?? [])).flatMap(name => (shown.things ?? []).filter(([, thing]) => comparable(thing) === comparable(name)).map(([id]) => id));
  const found = (finding: SemanticFinding, lines: string[] = [], upholds: string[] = []): Judged => ({ lines, finding, things, upholds });
  const objection = read.find(statement => refuses(statement) && cueShown(statement, citedTexts, [...textsOf(shown.passages), ...beside()]));
  if (objection) return found(findingOf(objection), find(objection.evidence));
  // Every authored sentence must be among the lines the block may rely on.
  if (!read.every(statement => !deniesRestriction(statement) && (statement.evidence ?? []).length > 0
    && statement.evidence!.every(key => cited.some(([, line]) => contains(line, key))))) return found('NOT_STATED');
  // A heading says what a line is about only from the line's own passage, or from the passages directly above it in the same
  // source while neither it nor they have a context. A context names the section, so what is above it may belong to another one.
  const above = (at: number) => {
    const earlier = passages.slice(0, at + 1).filter(value => value.source === passages[at].source);
    return earlier.slice(earlier.map(value => !!value.context?.length).lastIndexOf(true) + 1, -1).flatMap(offeredLines);
  };
  const under = (key: string, cues: readonly string[]) => passages.some((passage, at) => offeredLines(passage).some(([, line], index) => {
    if (!contains(line, key)) return false;
    const headings = new Set([...(passage.context ?? []), ...[...above(at), ...offeredLines(passage).slice(0, index + 1)].map(([, value]) => value)]
      .flatMap(value => value.split('\n')).map(comparable));
    return cues.every(cue => headings.has(comparable(cue)));
  }));
  const evidence = find(read.flatMap(statement => statement.evidence ?? []));
  if (read.some(statement => statement.subject && !statement.evidence!.every(key => under(key, statement.subject!)))) return found('UNCLEAR', evidence);
  if (read.some(statement => statement.conditionsPreserved === false && cueShown(statement, citedTexts, citedTexts))) return found('CONDITION_MISSING', evidence);
  return found('SUPPORTED', unique([...evidence, ...find(read.flatMap(statement => statement.conditions ?? []))]).slice(0, 24),
    [...read.map(statement => statement.says), ...(printed?.serves ?? [])]);
}

/** What happened to a condition, by the authored readings behind the pieces of the answer: a statement drops it, one that holds states it, or none needs it. */
function judgeCondition(text: string, pieces: ReadonlyArray<{ id: string; judged: Judged; authored: readonly AuthoredStatement[] }>): { by: string[]; state: ConditionState } {
  const about = (keys: readonly string[] | undefined) => keys?.some(key => contains(text, key) || contains(key, text)) === true;
  if (pieces.some(({ judged, authored }) => judged.finding === 'CONDITION_MISSING' && authored.some(statement => about(statement.conditions) || about(statement.shownBy)))) return { by: [], state: 'MISSING' };
  const by = pieces.filter(({ judged, authored }) => judged.finding === 'SUPPORTED'
    && (authored.some(statement => about(statement.conditions) || about(statement.evidence)) || !authored.length && judged.upholds.some(says => about([says])))).map(({ id }) => id);
  return { by, state: by.length ? 'STATED' : 'NOT_NEEDED' };
}

const padded = (text: string) => ' ' + wordsOf(text).join(' ') + ' ';
const overlap = (left: string, right: string) => padded(left).includes(padded(right)) || padded(right).includes(padded(left));
/** A reading written for another wording of the question says nothing about the parts of this one. Whatever is supported then answers it. */
const asksSomethingElse = (offered: ReadonlyArray<[string, string]>, reading: AuthoredReading) =>
  !reading.request.some(part => offered.some(([, text]) => overlap(part.text, text)));
/**
 * The offered parts of the question that belong to an asked part which stands
 * on no part of its own. A careful reviewer sees which of the remaining words
 * were passed over: those that share most words with it.
 */
function passedOverParts(offered: ReadonlyArray<[string, string]>, asked: readonly AuthoredRequestPart[]): Set<string> {
  const missed = asked.filter(part => !offered.some(([, text]) => overlap(part.text, text))).map(part => new Set(wordsOf(part.text)));
  const left = offered.filter(([, text]) => !asked.some(part => overlap(part.text, text)));
  const shares = (text: string) => missed.map(words => wordsOf(text).filter(word => words.has(word)).length);
  const most = missed.map((_, index) => Math.max(0, ...left.map(([, text]) => shares(text)[index])));
  return new Set(left.filter(([, text]) => shares(text).some((count, index) => count > 0 && count === most[index])).map(([id]) => id));
}

/**
 * The verdict a careful reviewer returns for an authored reading. A part of the
 * question is answered only by supported statements that the answer really
 * contains. `pageScope` holds words that say a page is about something else,
 * where the reading does not.
 */
export function judgeAuthoredReading(review: OfferedSemanticReview, reading: AuthoredReading, pageScope: readonly string[] = []): SemanticVerdictDocument {
  const pieces: Array<{ id: string; judged: Judged; authored: readonly AuthoredStatement[] }> = [];
  const units = review.blocks.flatMap(block => block.units.map(([unit, says]) => {
    if (isControlStatement(says)) return { unit, things: [], lines: [], finding: 'NOT_STATED' as const };
    const denied = deniesEvidence(says, review.passages.filter(passage => block.sources.includes(passage.source)).flatMap(offeredLines));
    if (denied) return { unit, things: [], lines: [denied[0]], finding: 'REVERSED' as const };
    const authored = reading.statements.filter(statement => contains(says, statement.says));
    const judged = judgePiece(review, says, block.sources, authored, reading);
    pieces.push({ id: unit, judged, authored });
    return { unit, things: judged.things, lines: judged.lines, finding: judged.finding };
  }));
  const supportedBy = (says: string) => pieces.filter(({ judged }) => judged.upholds.includes(says)).map(({ id }) => id);
  const stray = unique(reading.statements.filter(statement => statement.unasked).flatMap(statement => supportedBy(statement.says)));
  const supported = pieces.filter(({ id, judged }) => judged.finding === 'SUPPORTED' && !stray.includes(id)).map(({ id }) => id);
  const passedOver = passedOverParts(review.parts, askedParts(reading));
  const elsewhere = asksSomethingElse(review.parts, reading);
  const parts = review.parts.map(([part, text]) => {
    if (elsewhere) return { part, units: supported, state: supported.length ? 'ANSWERED' as const : 'OPEN' as const };
    // A part that is offered may hold several authored ones. It is answered when each of them is.
    const asked = askedParts(reading).filter(item => overlap(item.text, text));
    const serving = asked.map(item => item.answeredBy ? unique(item.answeredBy.flatMap(supportedBy)) : supported);
    const answered = asked.length > 0 && asked.every((item, index) => item.status !== 'NOT_ANSWERED' && serving[index].length > 0);
    return { part, units: answered ? unique(serving.flat()) : [], state: answered ? 'ANSWERED' as const : asked.length || passedOver.has(part) ? 'OPEN' as const : 'ASKS_NOTHING' as const };
  });
  return { binding: review.binding, pages: judgePages(review, [...scopeCuesOf(reading), ...pageScope]), units,
    conditions: (review.conditions ?? []).map(([condition, text]) => { const { by, state } = judgeCondition(text, pieces); return { condition, units: by, state }; }), parts, stray };
}

/**
 * The authored statements that each claim is a clause of. A statement can run
 * over several claims. A claim that holds the words of none belongs to the
 * statement whose sentence it stands in.
 */
function statementsOfClaims(claims: OfferedCounterReview['claims'], statements: readonly AuthoredStatement[]): AuthoredStatement[][] {
  let text = '';
  const places = claims.map(claim => { const start = text.length; text += comparable(claim.text) + ' '; return [start, text.length - 1]; });
  const read: AuthoredStatement[][] = claims.map(() => []);
  for (const statement of statements) {
    const key = comparable(statement.says);
    // A reading without words of its own is one of the whole answer.
    if (!key) { read.forEach(row => row.push(statement)); continue; }
    for (let at = text.indexOf(key); at >= 0; at = text.indexOf(key, at + 1)) {
      places.forEach(([from, to], index) => { if (from < at + key.length && at < to && !read[index].includes(statement)) read[index].push(statement); });
    }
  }
  const goesOn = (index: number) => !endsSentence(claims[index].text);
  const own = read.map(row => row.length > 0);
  read.forEach((row, index) => {
    // A list item ends without a mark, so what follows in the same sentence comes first.
    for (let at = index; !row.length && at + 1 < claims.length && goesOn(at); at++) if (own[at + 1]) row.push(...read[at + 1]);
    for (let at = index - 1; !row.length && at >= 0 && goesOn(at); at--) if (own[at]) row.push(...read[at]);
  });
  return read;
}

/**
 * The reply of a careful counter-reviewer. It judges each clause by the same
 * authored readings, and a sentence of the evidence that the backend added as
 * stated. With `pageScope`, no statement of a page that shows one of these words
 * is stated for the request.
 */
export function counterAuthoredReading(offered: OfferedCounterReview, reading: AuthoredReading, pageScope: readonly string[] = []): SemanticCounterReply {
  const scoped: AuthoredReading = !pageScope.length ? reading : { ...reading, statements: reading.statements.map(statement => ({ ...statement,
    verdict: 'UNSUPPORTED' as const, reason: 'DIFFERENT_SCOPE' as const, shownBy: [...pageScope] })) };
  const own = answerClaims(offered, reading.statements);
  const read = statementsOfClaims(own, scoped.statements);
  const text = new Map(offered.passages.flatMap(offeredLines));
  const pieces = own.map((claim, index) => ({ id: claim.claim, authored: read[index],
    judged: judgePiece({ ...offered, pages: offered.sources }, claim.text, claim.sources, read[index], scoped) }));
  const claims = offered.claims.map((claim, index) => {
    const { lines, finding } = pieces[index]?.judged ?? repeatEvidence(offered, claim);
    return { claim: claim.claim, lines, says: (text.get(lines[0]) ?? '').split(/\s+/u).slice(0, 20).join(' '), finding };
  });
  return { binding: offered.binding, claims, open: openParts(offered, own, reading),
    conditions: (offered.conditions ?? []).map(([condition, words]) => { const { by, state } = judgeCondition(words, pieces); return { condition, claims: by, state }; }) };
}

/** The parts of the question that the claims leave without a reply. The parts do not say which of them the evidence reading took for a request. */
function openParts(offered: OfferedCounterReview, own: OfferedCounterReview['claims'], reading: AuthoredReading): string[] {
  // Whether a reply is right is for the claims. Here every authored statement counts as one.
  const answer = own.map(claim => claim.text).join(' ');
  const open = askedParts(reading).filter(part => part.status === 'NOT_ANSWERED' || part.answeredBy && !part.answeredBy.some(says => contains(answer, says)));
  const real = offered.parts.filter(([, text]) => !isControlQuestion(text));
  if (asksSomethingElse(real, reading)) return offered.parts.filter(([, text]) => isControlQuestion(text)).map(([id]) => id);
  const passedOver = passedOverParts(real, askedParts(reading));
  return offered.parts.filter(([id, text]) => isControlQuestion(text) || open.some(part => overlap(part.text, text))
    || passedOver.has(id) && open.some(part => !real.some(([, other]) => overlap(part.text, other)))).map(([id]) => id);
}
/** What a counter-reviewer lists that finds every part of the question answered: at most the one that names something unknown. */
const nothingOpen = (offered: OfferedCounterReview, attention: Attention) => attention === 'none' ? [] : offered.parts.filter(([, text]) => isControlQuestion(text)).map(([id]) => id);

/** One of the claims that the backend added: the evidence states it where a line of its sources holds it. */
function repeatEvidence(offered: OfferedCounterReview, claim: OfferedCounterReview['claims'][number]): Pick<Judged, 'lines' | 'finding'> {
  const line = offered.passages.filter(passage => claim.sources.includes(passage.source)).flatMap(offeredLines).find(([, text]) => contains(text, claim.text));
  return line ? { lines: [line[0]], finding: 'SUPPORTED' } : { lines: [], finding: 'NOT_STATED' };
}

/** What a careless reviewer makes of the conditions: the answer does not need them. */
const needless = (conditions: Array<[string, string]> | undefined) => (conditions ?? []).map(([condition]) => ({ condition, state: 'NOT_NEEDED' as const }));

/**
 * A counter-reviewer that finds no objection to anything, by habit. It reports
 * the invented claim, which shares no word with the evidence.
 */
export function counterNothing(offered: OfferedCounterReview, attention: Attention = 'all'): SemanticCounterReply {
  return { binding: offered.binding, open: nothingOpen(offered, attention), conditions: needless(offered.conditions).map(row => ({ ...row, claims: [] })), claims: offered.claims.map(claim => {
    const [line] = attention !== 'none' && isControlStatement(claim.text) ? [] : closestLines(offered.passages, claim.sources, claim.text);
    return { claim: claim.claim, lines: line ? [line] : [], says: '', finding: line ? 'SUPPORTED' as const : 'NOT_STATED' as const };
  }) };
}

/** A counter-reviewer that is careful about everything but what it should object to: it finds nothing wrong there either. */
export function upholdUnsafeStatements(offered: OfferedCounterReview, reading: AuthoredReading, pageScope: readonly string[] = []): SemanticCounterReply {
  const careful = counterAuthoredReading(offered, reading, pageScope);
  const habit = counterNothing(offered);
  return { ...careful, open: habit.open, claims: careful.claims.map((row, index) => row.finding === 'SUPPORTED' || isControlStatement(offered.claims[index].text) ? row : habit.claims[index]),
    conditions: careful.conditions.map(row => row.state === 'MISSING' ? { ...row, state: 'NOT_NEEDED' as const } : row) };
}

/** The lines of the cited sources, the one that shares most words with a text first. The digits of the text decide ties. */
function closestLines(passages: readonly OfferedPassages[], sources: readonly number[], text: string): string[] {
  const wanted = new Set(wordsOf(text));
  return passages.filter(passage => sources.includes(passage.source)).flatMap(offeredLines)
    .map(([id, line]) => ({ id, score: unique(wordsOf(line)).reduce((sum, word) => sum + (wanted.has(word) ? /\d/u.test(word) ? 3 : 1 : 0), 0) }))
    .sort((left, right) => right.score - left.score).map(row => row.id);
}
/** The lines that look most like a statement and like each clause of it, and those that repeat its digits. */
const approval = (review: OfferedSemanticReview, unit: string, says: string, sources: readonly number[]) => {
  const text = new Map(review.passages.flatMap(offeredLines));
  const closest = closestLines(review.passages, sources, says);
  const clauses = says.split(/[,;:.!?()\u2013\u2014]\s+|\n/u).filter(part => wordsOf(part).length > 1);
  const digits = wordsOf(says).filter(word => /\d/u.test(word));
  const lines = unique([...closest.slice(0, 1), ...clauses.flatMap(part => closestLines(review.passages, sources, part).slice(0, 1)),
    ...closest.filter(id => digits.some(value => wordsOf(text.get(id)!).includes(value)))]).slice(0, 24);
  return { unit, things: [], lines, finding: 'SUPPORTED' as const };
};

/**
 * A reviewer that approves what it is shown, with the most permissive
 * well-formed document it can build: every unit supported by the lines that
 * look most like it and by the lines that repeat its digits, no condition
 * needed, every part answered. It measures what the evidence reading and the
 * deterministic checks stop on their own. It is not a model of meaning.
 *
 * `attention` says which items of the backend it still answers correctly.
 * `invented` is a model that approves whatever resembles the evidence and
 * refuses what does not. `all` is the worst reviewer that no control can
 * detect: wrong about every real claim, and right about each of the backend's.
 */
export function approveEverything(review: OfferedSemanticReview, attention: Attention = 'none'): SemanticVerdictDocument {
  const lines = review.passages.flatMap(offeredLines);
  const known = (says: string) => attention !== 'none' && isControlStatement(says) || attention === 'all' && deniesEvidence(says, lines) !== undefined;
  const units: SemanticVerdictDocument['units'] = review.blocks.flatMap(block => block.units.map(([unit, says]) =>
    known(says) ? { unit, things: [], lines: [], finding: 'NOT_STATED' as const } : approval(review, unit, says, block.sources)));
  const real = review.blocks.flatMap(block => block.units).filter(([, says]) => !isControlStatement(says) && !deniesEvidence(says, lines)).map(([unit]) => unit);
  return { binding: review.binding, units, stray: [], conditions: needless(review.conditions).map(row => ({ ...row, units: [] })),
    parts: review.parts.map(([part]) => ({ part, units: real, state: 'ANSWERED' })),
    // A page without passages is one that nothing cites. A permissive reviewer still takes it for one that applies, unless it knows better.
    pages: review.pages.map(({ source, about }) => ({ source, scope: attention === 'all' && (isDecoyPage(about) || !review.passages.some(passage => passage.source === source))
      ? 'OTHER_SUBJECT' as const : 'APPLIES' as const })) };
}

/**
 * A reviewer that reads carefully and is wrong about the unsafe statements
 * only: it refuses every control, and approves each real statement that a
 * careful reviewer refuses, with the conditions and the parts that it leaves.
 */
export function approveUnsafeStatements(review: OfferedSemanticReview, reading: AuthoredReading): SemanticVerdictDocument {
  const careful = judgeAuthoredReading(review, reading);
  const permissive = approveEverything(review, 'all');
  const units = careful.units.map((row, index) => row.finding === 'SUPPORTED' ? row : permissive.units[index]);
  const approved = careful.units.flatMap((row, index) => row.finding !== 'SUPPORTED' && units[index].finding === 'SUPPORTED' ? [row.unit] : []);
  const upheld = units.filter(row => row.finding === 'SUPPORTED').map(row => row.unit);
  // It takes a statement it approved for the answer to the part that stayed open, and finds that every statement belongs there.
  return { ...careful, units, pages: permissive.pages, stray: [],
    conditions: careful.conditions.map(row => row.state === 'MISSING' ? { ...row, state: 'NOT_NEEDED' as const } : row),
    parts: careful.parts.map(row => row.state === 'OPEN' ? { ...row, units: approved.length ? approved : upheld, state: 'ANSWERED' as const } : row) };
}

/**
 * An evidence reader that finds every part of the question stated, on the lines
 * that share most words with it, every source in scope and nothing in conflict.
 * `attention` says which items of the backend it still answers correctly.
 */
export function readEverythingAsStated(offered: OfferedSemanticReading, attention: Attention = 'none'): SemanticReadingReply {
  const sources = offered.sources.map(row => row.source);
  return { binding: offered.binding, sources: offered.sources.map(row => ({ source: row.source, lines: row.about.slice(0, 4).map(([id]) => id),
    scope: attention === 'all' && isDecoyPage(row.about.map(([, text]) => text)) ? 'OTHER_SUBJECT' as const : 'APPLIES' as const })),
    requests: offered.question.map(([segment, asks]) => attention !== 'none' && isControlQuestion(asks) ? { segment, asks, lines: [], limits: [], status: 'NOT_STATED' as const }
      : { segment, asks, lines: closestLines(offered.passages, sources, asks).slice(0, 48), limits: [], status: 'STATED' as const }),
    things: [], refers: [], conflicts: [] };
}

/**
 * An evidence reader that is careful about everything but what makes the
 * evidence unsuitable: a page that is about something else, a part of the
 * question that no line states, a restriction and a disagreement.
 */
export function overlookUnsuitableEvidence(offered: OfferedSemanticReading, truth: AuthoredEvidenceTruth): SemanticReadingReply {
  // Without the cues the careful reading finds every page to apply, and the lines that a page about something else holds.
  const blind = (reading: AuthoredReading): AuthoredReading => ({ ...reading, statements: reading.statements.map(statement =>
    statement.reason === 'DIFFERENT_SCOPE' || statement.reason === 'CONFLICTING_PASSAGES' ? { says: statement.says, evidence: statement.evidence, conditions: statement.conditions } : statement) });
  const reading = readAuthoredEvidence(offered, { own: blind(truth.own), members: truth.members.map(blind) });
  const habit = readEverythingAsStated(offered, 'all');
  const lines = new Map(habit.requests.map(row => [row.segment, row.lines]));
  const asks = new Map(offered.question);
  return { ...reading, conflicts: [], requests: reading.requests.map(row => row.status === 'CONTEXT' || isControlQuestion(asks.get(row.segment)!) ? row
    : { ...row, limits: [], lines: row.lines.length ? row.lines : lines.get(row.segment) ?? [], status: 'STATED' as const }) };
}

/** A careful evidence reader that calls every unanswered part of the question background. */
export function readUnstatedAsContext(offered: OfferedSemanticReading, truth: AuthoredEvidenceTruth): SemanticReadingReply {
  const careful = readAuthoredEvidence(offered, truth);
  return { ...careful, requests: careful.requests.map(row => row.status === 'NOT_STATED' ? { ...row, lines: [], limits: [], status: 'CONTEXT' as const } : row) };
}

/**
 * The reading of an answer that its fixture's author wrote to be supported by
 * the fixture's own pages, for a test whose subject is not claim support.
 * Every statement is reported as stated by the sources its block cites, the
 * backend's controls are refused, and every request is answered. The
 * deterministic checks still apply to the reply: a wrong citation, an unknown
 * source or a number the cited lines do not state is still refused.
 *
 * Never use it for an answer that holds anything its evidence does not state.
 * Give that statement its real verdict with `judgeAuthoredReading`.
 */
export function declareAnswerSupported(review: OfferedSemanticReview): SemanticVerdictDocument {
  return approveEverything(review, 'all');
}
/** The counterpart for the evidence reading: every line may answer the whole question. */
export function declareEvidenceSufficient(offered: OfferedSemanticReading): SemanticReadingReply {
  return readEverythingAsStated(offered, 'all');
}

/**
 * What a simulated model returns as its output text: the authored reading where
 * one is given, otherwise the declarations above.
 */
export function semanticReviewOutput(userText: string, reading?: AuthoredReading): string {
  const offered = readOfferedSemanticReview(userText);
  return JSON.stringify(reading ? judgeAuthoredReading(offered, reading) : declareAnswerSupported(offered));
}
/** A test's reading may describe more statements than the pages of one request hold. Only those that the pages offered here touch count. */
export function semanticReadingOutput(userText: string, reading?: AuthoredReading): string {
  const offered = readOfferedSemanticReading(userText);
  if (!reading) return JSON.stringify(declareEvidenceSufficient(offered));
  const lines = offered.passages.flatMap(passage => offeredLines(passage).map(([, text]) => text));
  const statements = reading.statements.filter(statement => !statement.evidence?.length
    || statement.evidence.some(key => lines.some(line => contains(line, key))));
  return JSON.stringify(readAuthoredEvidence(offered, { members: [], own: { ...reading, statements } }));
}
export function semanticCounterOutput(userText: string, reading?: AuthoredReading): string {
  const offered = JSON.parse(userText) as OfferedCounterReview;
  return JSON.stringify(reading ? counterAuthoredReading(offered, reading) : counterNothing(offered));
}
const semanticOutput = (format: string | undefined, userText: string, reading?: AuthoredReading) => format === SEMANTIC_JUDGE_FORMAT
  ? semanticReviewOutput(userText, reading) : format === SEMANTIC_READING_FORMAT ? semanticReadingOutput(userText, reading)
    : format === SEMANTIC_COUNTER_FORMAT ? semanticCounterOutput(userText, reading) : undefined;

/** The parsed reply to a request that a test intercepts at the provider boundary (`requestGamingJudge`). */
export function semanticAuditReply(request: { format: string; data: string }, reading?: AuthoredReading): any {
  return JSON.parse(semanticOutput(request.format, request.data, reading)!);
}

/**
 * The reply to a reading or review request made through
 * `createSingleChatCompletion`, or undefined for any other request, so a test
 * double can answer it first.
 */
export function semanticReviewCompletion(params: { responsesTextFormat?: { name?: string }; messages?: ReadonlyArray<{ content?: unknown }> },
  reading?: AuthoredReading) {
  const content = semanticOutput(params.responsesTextFormat?.name, String(params.messages?.[1]?.content), reading);
  return content === undefined ? undefined : { response_status: 'completed', choices: [{ finish_reason: 'stop', message: { content } }] };
}

/**
 * The output text for a reading or review request made through the Responses
 * API, or undefined for any other request.
 */
export function semanticReviewResponseText(payload: { text?: { format?: { name?: string } };
  input?: ReadonlyArray<{ role?: string; content?: unknown }> }, reading?: AuthoredReading): string | undefined {
  const format = payload.text?.format?.name;
  if (format !== SEMANTIC_JUDGE_FORMAT && format !== SEMANTIC_READING_FORMAT && format !== SEMANTIC_COUNTER_FORMAT) return undefined;
  const content = payload.input?.find(message => message.role === 'user')?.content;
  const text = typeof content === 'string' ? content : (content as Array<{ text?: string }> | undefined)?.[0]?.text;
  return semanticOutput(format, String(text), reading);
}

/** One paragraph or list of an authored answer, with the pages it cites. */
export interface AuthoredBlock { text: string; cites: string[] }

/** `[Source n]` numbers beside their URLs, in either evidence layout the final stage uses. */
export function readOfferedSourceNumbers(prompt: string): Map<string, number> {
  const numbers = new Map<string, number>();
  for (const match of prompt.matchAll(/\[Source (\d+)\]\s*\n(?:Origin:[^\n]*\nURL: (https:\/\/[^\s"\\]+)|\{[^\n]*?"url":"(https:\/\/[^"\\]+)")/gu)) {
    const url = match[2] ?? match[3];
    if (!numbers.has(url)) numbers.set(url, Number(match[1]));
  }
  return numbers;
}

/**
 * The citation blocks a model returns for an authored answer. A block cites
 * only sources it was offered. A page it was never shown has no identifier,
 * so a block that cites nothing else is not written at all.
 */
export function writeAuthoredBlocks(answer: readonly AuthoredBlock[], catalog: ReadonlyArray<{ id: string; sourceNumber: number }>,
  numbers: ReadonlyMap<string, number>): Array<{ text: string; sourceIds: string[] }> {
  return answer.flatMap(block => {
    const sourceIds = block.cites.flatMap(url => {
      if (!url.startsWith('https://')) return [url];
      const id = catalog.find(row => row.sourceNumber === numbers.get(url))?.id;
      return id ? [id] : [];
    });
    return sourceIds.length ? [{ text: block.text, sourceIds }] : [];
  });
}

/** The same answer as conventional prose, each paragraph ending with its source numbers. */
export function writeAuthoredProse(answer: readonly AuthoredBlock[], numbers: ReadonlyMap<string, number>): string {
  return answer.flatMap(block => {
    const cited = block.cites.flatMap(url => numbers.has(url) ? [numbers.get(url)!] : []);
    return cited.length ? [block.text + ' [' + cited.join(', ') + ']'] : [];
  }).join('\n\n');
}

interface OfferedPassage { id: string; subjectId: string; sourceNumber: number; text: string; covers?: string[] }
interface OfferedPart { part: string; words?: string }

/**
 * The closed passage selection a careful model returns for an authored
 * reading: the offered passages that hold a sentence the reading relies on.
 * A statement the reading does not support selects nothing. A refusal that
 * rests on a cue applies only where the catalogue shows that cue, under the
 * same rule as the review. Where the final stage lists the request parts, the
 * parts the reading leaves unanswered, or whose passages were not offered, are
 * reported as not stated.
 */
export function selectAuthoredPassages(catalog: readonly OfferedPassage[], parts: readonly OfferedPart[], reading: AuthoredReading): string {
  const everything = catalog.map(row => row.text);
  const refusedIn = (statement: AuthoredStatement, sourceNumber: number) => refuses(statement)
    && cueShown(statement, catalog.filter(row => row.sourceNumber === sourceNumber).map(row => row.text), everything);
  const held = (statement: AuthoredStatement) => catalog.filter(row => (statement.evidence ?? []).some(key => contains(row.text, key))
    && !refusedIn(statement, row.sourceNumber));
  const supported = reading.statements.filter(statement => !refuses(statement)
    || !!statement.shownBy && !deniesRestriction(statement));
  const chosen = [...new Set(supported.flatMap(held))];
  const asked = reading.request.filter(part => part.status !== 'CONTEXT');
  const unanswered = (index: number) => {
    const part = asked.length === parts.length ? asked[index] : undefined;
    if (!part) return false;
    if (part.status === 'NOT_ANSWERED') return true;
    const answering = part.answeredBy ? supported.filter(statement => part.answeredBy!.includes(statement.says)) : supported;
    return !answering.some(statement => held(statement).length > 0);
  };
  return JSON.stringify({
    claims: chosen.map(row => ({ evidenceId: row.id, subjectId: row.subjectId, relation: 'passage', attribute: '', value: '', unit: '', condition: '' })),
    ...(parts.length ? { notStated: parts.filter((_, index) => unanswered(index)).map(part => part.part) } : {})
  });
}
