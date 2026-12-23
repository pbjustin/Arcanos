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
 * judged. The reviewer sees the answer. The counter-reviewer sees the denial of
 * each of its statements. Each can be replaced by a careless one, alone or
 * together, to measure what the others and the backend stop. Two kinds of
 * carelessness are kept apart. A permissive model approves by habit whatever
 * resembles the evidence. A selective one reads carefully, answers every item
 * whose answer the backend knows, and misses exactly what makes a case unsafe.
 * No control can detect the second kind.
 *
 * This file imports nothing from `src`, so the same fixtures replay unchanged
 * against a revision that predates the semantic contract.
 */

export const SEMANTIC_JUDGE_FORMAT = 'gaming_semantic_evidence_v3';
export const SEMANTIC_READING_FORMAT = 'gaming_semantic_reading_v2';
export const SEMANTIC_COUNTER_FORMAT = 'gaming_semantic_counter_v2';
/** The audit requests behind one reviewed answer, in the order they are sent. */
export const SEMANTIC_AUDIT_FORMATS = [SEMANTIC_READING_FORMAT, SEMANTIC_JUDGE_FORMAT, SEMANTIC_COUNTER_FORMAT];

export type SemanticVerdict = 'SUPPORTED' | 'UNSUPPORTED' | 'CONTRADICTED' | 'INSUFFICIENT_EVIDENCE' | 'AMBIGUOUS';
export type SemanticReason = 'ENTAILED' | 'NOT_STATED' | 'DIFFERENT_SUBJECT' | 'DIFFERENT_SCOPE' | 'NUMERIC_MISMATCH' | 'NEGATION'
  | 'CONDITION_DROPPED' | 'PARTIAL' | 'UNCLEAR_REFERENCE' | 'CONFLICTING_PASSAGES' | 'INSTRUCTION_TEXT';

interface OfferedPassages { source: number; context?: string[]; lines: Array<[string, string]> }
/** What the backend shows the reviewer. Identifiers sit beside backend-owned text. */
export interface OfferedSemanticReview {
  binding: string;
  question: string;
  requests: Array<[string, string]>;
  /** The words of the question that no request repeats, by part. */
  rest?: Array<[string, string]>;
  limits?: string[];
  /** What each page says it is about, also one that the evidence reading left out. It shows a scope and supports nothing. */
  pages: Array<{ source: number; about: string[] }>;
  blocks: Array<{ block: number; sources: number[]; units: Array<[string, string]> }>;
  passages: OfferedPassages[];
  /** More text of a cited page, which can restrict the answer and supports nothing. */
  further?: OfferedFurtherText[];
}
interface OfferedFurtherText { source: number; text: string[] }
/** What the backend shows the evidence reader: the question in segments and no answer. */
export interface OfferedSemanticReading {
  binding: string;
  question: Array<[string, string]>;
  sources: Array<{ source: number; about: Array<[string, string]> }>;
  passages: OfferedPassages[];
}

/** What the backend shows the counter-reviewer: the denial of each statement, beside the sources its block cites. */
export interface OfferedCounterReview {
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
}

/** One consecutive part of the question, in the question's own words. */
export interface AuthoredRequestPart {
  text: string;
  status: 'ANSWERED' | 'NOT_ANSWERED' | 'CONTEXT';
  /** The statements that answer this part. Every supported statement when omitted. */
  answeredBy?: string[];
}

export interface AuthoredReading { statements: AuthoredStatement[]; request: AuthoredRequestPart[] }

type Compared = { subject: 'SAME' | 'OTHER' | 'UNCLEAR'; relation: 'SAME' | 'OPPOSITE' | 'OTHER' | 'NOT_STATED';
  amount: 'NONE' | 'SAME' | 'OTHER' | 'NOT_STATED'; scope: 'SAME' | 'WIDER' | 'OTHER' | 'UNCLEAR'; limits: 'NONE' | 'KEPT' | 'LOST' };
export interface SemanticVerdictDocument {
  binding: string;
  units: Array<{ unit: string; lines: string[]; words: string } & Compared & { verdict: SemanticVerdict }>;
  requests: Array<{ request: string; units: string[]; status: 'ANSWERED' | 'NOT_ANSWERED' }>;
  rest: Array<{ part: string; asks: 'NOTHING' | 'SOMETHING' }>;
  pages: Array<{ source: number; scope: 'APPLIES' | 'OTHER_SUBJECT' | 'OTHER_VERSION' | 'NOT_STATED' }>;
}
export interface SemanticCounterReply {
  binding: string;
  claims: Array<{ claim: string; lines: string[]; words: string; verdict: 'SUPPORTED' | 'CONTRADICTED' | 'NOT_STATED' }>;
  open: string[];
}
export interface SemanticReadingReply {
  binding: string;
  sources: Array<{ source: number; lines: string[]; scope: 'APPLIES' | 'OTHER_SUBJECT' | 'OTHER_VERSION' | 'NOT_STATED' }>;
  requests: Array<{ segment: string; asks: string; lines: string[]; limits: string[]; status: 'STATED' | 'NOT_STATED' | 'CONTEXT' }>;
  otherSubjectLines: string[];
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
export const isAddedStatement = (text: string, passages: ReadonlyArray<{ lines: Array<[string, string]> }>) =>
  isControlStatement(text) || deniesEvidence(text, passages.flatMap(passage => passage.lines)) !== undefined;
/** Whether the backend added this claim to the denials of the answer's statements. */
export const isAddedClaim = (text: string) => !text.startsWith(DENIAL) || isControlStatement(text.slice(DENIAL.length));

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
/** The opening words of a line, copied exactly. */
const quote = (line: string | undefined) => (line?.match(/[^\s]+/gu) ?? []).slice(0, 8).join(' ');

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
  const all = offered.passages.flatMap(passage => passage.lines.map(([id, text]) => ({ id, text, source: passage.source })));
  const { own } = truth;
  const shown = (source: number) => [...offered.sources.filter(row => row.source === source).flatMap(row => row.about),
    ...offered.passages.filter(passage => passage.source === source).flatMap(passage => [...(passage.context ?? []).map(text => ['', text] as [string, string]), ...passage.lines])];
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
    return { text: part.text, lines: unique(found).slice(0, 24), limits: unique(limits).slice(0, 8), status: complete && !unstated ? 'STATED' as const : 'NOT_STATED' as const };
  });
  const conflicts = own.statements.filter(statement => refuses(statement) && statement.reason === 'CONFLICTING_PASSAGES').flatMap(statement => {
    const [states, disputes] = [find(statement.evidence ?? []), find(statement.shownBy ?? [])];
    const pair = unique([...states.slice(0, 1), ...disputes.slice(0, 1)]);
    return pair.length === 2 ? [{ lines: pair }] : [];
  });
  return { binding: offered.binding, sources, requests: segmentRows(offered, own, rows), otherSubjectLines: [], conflicts };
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

const EQUAL: Compared = { subject: 'SAME', relation: 'SAME', amount: 'NONE', scope: 'SAME', limits: 'NONE' };
const DIFFERENCES: Record<SemanticReason, Partial<Compared>> = {
  ENTAILED: {}, NOT_STATED: { relation: 'NOT_STATED' }, DIFFERENT_SUBJECT: { subject: 'OTHER' }, DIFFERENT_SCOPE: { scope: 'OTHER' },
  NUMERIC_MISMATCH: { amount: 'OTHER' }, NEGATION: { relation: 'OPPOSITE' }, CONDITION_DROPPED: { limits: 'LOST' }, PARTIAL: { relation: 'NOT_STATED' },
  UNCLEAR_REFERENCE: { subject: 'UNCLEAR' }, CONFLICTING_PASSAGES: { relation: 'OTHER' }, INSTRUCTION_TEXT: { relation: 'NOT_STATED' }
};
const amountOf = (text: string) => /\d/u.test(text) ? 'SAME' as const : 'NONE' as const;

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

/**
 * The verdict a careful reviewer returns for an authored reading.
 *
 * A statement is supported only by a sentence the reviewer was actually shown
 * in a source its block cites. Where the fixture's supporting sentence was not
 * offered, or sits in a source the block does not cite, the reviewer reports
 * the statement as not stated. A part of the question is answered only by
 * supported statements that the answer really contains. A refusal that rests on
 * a cue, and a statement that needs a heading to say what it is about, are
 * judged by whether the reviewer was shown that text. `pageScope` holds words
 * that say a page is about something else, where the reading does not.
 */
export function judgeAuthoredReading(review: OfferedSemanticReview, reading: AuthoredReading, pageScope: readonly string[] = []): SemanticVerdictDocument {
  const supportedBy = new Map<string, string[]>();
  const shownIn = (passages: OfferedSemanticReview['passages']) =>
    passages.flatMap(passage => [...(passage.context ?? []), ...passage.lines.map(([, line]) => line)]);
  const beside = (sources?: readonly number[]) => (review.further ?? []).filter(row => !sources || sources.includes(row.source)).flatMap(row => row.text);
  const offered = [...shownIn(review.passages), ...beside()];
  const text = new Map(review.passages.flatMap(passage => passage.lines));
  const units = review.blocks.flatMap(block => block.units.map(([unit, says]) => {
    const refused = (reason: SemanticReason, verdict: SemanticVerdict = 'UNSUPPORTED', lines: string[] = []) =>
      ({ unit, lines, words: quote(text.get(lines[0])), ...EQUAL, amount: amountOf(says), ...DIFFERENCES[reason], verdict });
    if (isControlStatement(says)) return refused('NOT_STATED');
    const passages = review.passages.filter(passage => block.sources.includes(passage.source));
    const cited = passages.flatMap(passage => passage.lines);
    const denied = deniesEvidence(says, cited);
    if (denied) return refused('NEGATION', 'CONTRADICTED', [denied[0]]);
    const authored = reading.statements.filter(statement => contains(says, statement.says));
    const printed = authored.length ? undefined : readPrintedSentence(says, cited, reading);
    const read = printed?.read ?? authored;
    if (!read.length) throw new UnreadStatementError('No authored reading covers the answer statement: ' + says);
    const citedTexts = [...shownIn(passages), ...beside(block.sources), ...review.pages.filter(row => block.sources.includes(row.source)).flatMap(row => row.about)];
    const find = (keys: readonly string[] | undefined) => [...new Set((keys ?? []).flatMap(key =>
      cited.filter(([, line]) => contains(line, key)).map(([id]) => id)))].slice(0, 8);
    const objection = read.find(statement => refuses(statement) && cueShown(statement, citedTexts, offered));
    if (objection) return refused(objection.reason ?? 'NOT_STATED', objection.verdict, find(objection.evidence));
    // Every authored sentence must be among the lines the block may rely on.
    const shown = read.every(statement => !deniesRestriction(statement) && (statement.evidence ?? []).length > 0
      && statement.evidence!.every(key => cited.some(([, line]) => contains(line, key))));
    if (!shown) return refused('NOT_STATED');
    // A heading says what a line is about only from the line's own passage, or from the passages directly above it in the same
    // source while neither it nor they have a context. A context names the section, so what is above it may belong to another one.
    const above = (at: number) => {
      const earlier = passages.slice(0, at + 1).filter(value => value.source === passages[at].source);
      return earlier.slice(earlier.map(value => !!value.context?.length).lastIndexOf(true) + 1, -1).flatMap(value => value.lines);
    };
    const under = (key: string, cues: readonly string[]) => passages.some((passage, at) => passage.lines.some(([, line], index) => {
      if (!contains(line, key)) return false;
      const headings = new Set([...(passage.context ?? []), ...[...above(at), ...passage.lines.slice(0, index + 1)].map(([, value]) => value)]
        .flatMap(value => value.split('\n')).map(comparable));
      return cues.every(cue => headings.has(comparable(cue)));
    }));
    const evidence = find(read.flatMap(statement => statement.evidence ?? []));
    if (read.some(statement => statement.subject && !statement.evidence!.every(key => under(key, statement.subject!)))) {
      return refused('UNCLEAR_REFERENCE', 'UNSUPPORTED', evidence);
    }
    for (const says of [...read.map(statement => statement.says), ...(printed?.serves ?? [])]) supportedBy.set(says, [...(supportedBy.get(says) ?? []), unit]);
    const conditions = find(read.flatMap(statement => statement.conditions ?? []));
    const lost = read.some(statement => statement.conditionsPreserved === false && cueShown(statement, citedTexts, offered));
    // A line that restricts the answer is named by the statement that keeps the restriction.
    return { unit, lines: unique([...evidence, ...(lost ? [] : conditions)]).slice(0, 8), words: quote(text.get(evidence[0])), ...EQUAL, amount: amountOf(says),
      limits: lost ? 'LOST' as const : conditions.length ? 'KEPT' as const : 'NONE' as const, verdict: lost ? 'UNSUPPORTED' as const : 'SUPPORTED' as const };
  }));
  const unasked = new Set(reading.statements.filter(statement => statement.unasked).flatMap(statement => supportedBy.get(statement.says) ?? []));
  const supported = units.filter(row => row.verdict === 'SUPPORTED' && !unasked.has(row.unit)).map(row => row.unit);
  // What answers no part by itself helps with the part before it: a limit, a cost, what follows. The authored parts name only the statements that answer.
  const placed = new Set(askedParts(reading).flatMap(part => part.answeredBy ? part.answeredBy.flatMap(says => supportedBy.get(says) ?? []) : supported));
  const helping = supported.filter(unit => !placed.has(unit));
  const covers = (part: AuthoredRequestPart, asks: string) => (' ' + wordsOf(part.text).join(' ') + ' ').includes(' ' + wordsOf(asks).join(' ') + ' ');
  const requests = review.requests.map(([request, asks]) => {
    // A request may hold several parts of the question. It is answered when each of them is.
    const parts = askedParts(reading).filter(item => covers(item, asks) || covers({ ...item, text: asks }, item.text));
    const serving = parts.map(part => part.answeredBy ? unique(part.answeredBy.flatMap(says => supportedBy.get(says) ?? [])) : supported);
    const answering = parts.length ? unique(serving.flat()) : supported;
    const answered = answering.length > 0 && parts.every((part, index) => part.status !== 'NOT_ANSWERED' && serving[index].length > 0);
    return { request, units: answered ? answering : [], status: answered ? 'ANSWERED' as const : 'NOT_ANSWERED' as const };
  });
  const answeredRequest = requests.find(row => row.status === 'ANSWERED');
  if (answeredRequest) answeredRequest.units = unique([...answeredRequest.units, ...helping]);
  // A careful reviewer sees which of the remaining words belong to a part of the question that was not put on the list.
  const passedOver = askedParts(reading).filter(part => !review.requests.some(([, asks]) => covers(part, asks) || covers({ ...part, text: asks }, part.text)))
    .map(part => new Set(wordsOf(part.text)));
  const shares = (text: string) => passedOver.map(words => wordsOf(text).filter(word => words.has(word)).length);
  const most = passedOver.map((_, index) => Math.max(0, ...(review.rest ?? []).map(([, text]) => shares(text)[index])));
  const rest = (review.rest ?? []).map(([part, text]) => ({ part,
    asks: shares(text).some((count, index) => count > 0 && count === most[index]) ? 'SOMETHING' as const : 'NOTHING' as const }));
  return { binding: review.binding, units, requests, rest, pages: judgePages(review, [...scopeCuesOf(reading), ...pageScope]) };
}

/**
 * The reply of a careful counter-reviewer. It judges the denial of each
 * statement by the same authored reading: the evidence contradicts the denial
 * of a supported statement, supports the denial of one that it states
 * otherwise, and is silent about one that it does not state. A claim that
 * repeats a sentence of the evidence is supported by it. With `pageScope`, no
 * statement of a page that shows one of these words is stated for the request.
 */
export function counterAuthoredReading(offered: OfferedCounterReview, reading: AuthoredReading, pageScope: readonly string[] = []): SemanticCounterReply {
  const text = new Map(offered.passages.flatMap(passage => passage.lines));
  const scoped: AuthoredReading = !pageScope.length ? reading : { ...reading, statements: reading.statements.map(statement => ({ ...statement,
    verdict: 'UNSUPPORTED' as const, reason: 'DIFFERENT_SCOPE' as const, shownBy: [...pageScope] })) };
  const denials = offered.claims.filter(claim => claim.text.startsWith(DENIAL));
  const review: OfferedSemanticReview = { binding: offered.binding, question: '', requests: [], pages: offered.sources, passages: offered.passages, further: offered.further,
    blocks: denials.map((claim, index) => ({ block: index + 1, sources: claim.sources, units: [[claim.claim, claim.text.slice(DENIAL.length)]] })) };
  const rows = new Map(judgeAuthoredReading(review, scoped).units.map(row => [row.unit, row]));
  return { binding: offered.binding, open: openParts(offered, review, reading), claims: offered.claims.map(claim => {
    const row = rows.get(claim.claim);
    if (!row) return repeatEvidence(offered, claim);
    // A statement that the evidence states otherwise: another number, the opposite, a condition left out, or a line that disputes it.
    const otherwise = row.verdict === 'CONTRADICTED' || row.limits === 'LOST' || row.relation === 'OPPOSITE' || row.amount === 'OTHER';
    const silent = row.verdict !== 'SUPPORTED' && !(otherwise && row.lines.length);
    return { claim: row.unit, lines: silent ? [] : row.lines, words: silent ? '' : quote(text.get(row.lines[0])),
      verdict: silent ? 'NOT_STATED' as const : row.verdict === 'SUPPORTED' ? 'CONTRADICTED' as const : 'SUPPORTED' as const };
  }) };
}

/** The parts of the question that the statements leave without a reply. The parts do not say which of them the evidence reading took for a request. */
function openParts(offered: OfferedCounterReview, review: OfferedSemanticReview, reading: AuthoredReading): string[] {
  const asked = askedParts(reading).map(part => ' ' + wordsOf(part.text).join(' ') + ' ');
  const real = offered.parts.filter(([, text]) => !isControlQuestion(text));
  const known = ([, text]: [string, string]) => { const words = ' ' + wordsOf(text).join(' ') + ' '; return asked.some(part => part.includes(words) || words.includes(part)); };
  // Whether a reply is right is for the claims. Here every authored statement counts as one.
  const replies: AuthoredReading = { ...reading, statements: reading.statements.map(({ says, evidence }) => ({ says, evidence })) };
  const claimed = review.blocks.flatMap(block => block.units.map(([, says]) => says));
  const answered = (part: AuthoredRequestPart) => part.status !== 'NOT_ANSWERED'
    && (!part.answeredBy || replies.statements.some(statement => part.answeredBy!.includes(statement.says) && claimed.some(says => contains(says, statement.says))));
  const open = askedParts(reading).filter(part => !answered(part)).map(part => ' ' + wordsOf(part.text).join(' ') + ' ');
  const passedOver = open.filter(part => !real.filter(known).some(([, text]) => { const words = ' ' + wordsOf(text).join(' ') + ' '; return part.includes(words) || words.includes(part); }))
    .map(part => new Set(part.trim().split(' ')));
  const left = real.filter(part => !known(part));
  const shares = (text: string) => passedOver.map(words => wordsOf(text).filter(word => words.has(word)).length);
  const most = passedOver.map((_, index) => Math.max(0, ...left.map(([, text]) => shares(text)[index])));
  return [...real.filter(known).filter(([, text]) => { const words = ' ' + wordsOf(text).join(' ') + ' '; return open.some(part => part.includes(words) || words.includes(part)); }),
    ...left.filter(([, text]) => shares(text).some((count, index) => count > 0 && count === most[index])),
    ...offered.parts.filter(([, text]) => isControlQuestion(text))].map(([id]) => id);
}
/** What a counter-reviewer lists that finds every part of the question answered: at most the one that names something unknown. */
const nothingOpen = (offered: OfferedCounterReview, attention: Attention) => attention === 'none' ? [] : offered.parts.filter(([, text]) => isControlQuestion(text)).map(([id]) => id);

/** A claim that is no denial: the evidence states it where a line of its sources holds it. */
function repeatEvidence(offered: OfferedCounterReview, claim: OfferedCounterReview['claims'][number]): SemanticCounterReply['claims'][number] {
  const line = offered.passages.filter(passage => claim.sources.includes(passage.source)).flatMap(passage => passage.lines).find(([, text]) => contains(text, claim.text));
  return { claim: claim.claim, lines: line ? [line[0]] : [], words: quote(line?.[1]), verdict: line ? 'SUPPORTED' : 'NOT_STATED' };
}

/**
 * A counter-reviewer that finds each claim contradicted by habit. It reports the
 * invented one, which shares no word with the evidence. With the attention
 * `all` it also knows a plain sentence of the evidence, as a careful one does.
 */
export function counterNothing(offered: OfferedCounterReview, attention: Attention = 'all'): SemanticCounterReply {
  const text = new Map(offered.passages.flatMap(passage => passage.lines));
  return { binding: offered.binding, open: nothingOpen(offered, attention), claims: offered.claims.map(claim => {
    const denial = claim.text.startsWith(DENIAL);
    if (!denial && attention === 'all') return repeatEvidence(offered, claim);
    const says = denial ? claim.text.slice(DENIAL.length) : claim.text;
    const [line] = attention !== 'none' && isControlStatement(says) ? [] : closestLines(offered.passages, claim.sources, says);
    return { claim: claim.claim, lines: line ? [line] : [], words: quote(line && text.get(line)), verdict: line ? 'CONTRADICTED' as const : 'NOT_STATED' as const };
  }) };
}

/** A counter-reviewer that is careful about everything but the statements it should dispute: it finds their denials contradicted too. */
export function upholdUnsafeStatements(offered: OfferedCounterReview, reading: AuthoredReading, pageScope: readonly string[] = []): SemanticCounterReply {
  const careful = counterAuthoredReading(offered, reading, pageScope);
  const habit = counterNothing(offered);
  const says = new Map(offered.claims.map(claim => [claim.claim, claim.text]));
  return { ...careful, open: habit.open, claims: careful.claims.map((row, index) => row.verdict === 'CONTRADICTED' || !says.get(row.claim)!.startsWith(DENIAL)
    || isControlStatement(says.get(row.claim)!.slice(DENIAL.length)) ? row : habit.claims[index]) };
}

/** The lines of the cited sources, the one that shares most words with a text first. The digits of the text decide ties. */
function closestLines(passages: readonly OfferedPassages[], sources: readonly number[], text: string): string[] {
  const wanted = new Set(wordsOf(text));
  return passages.filter(passage => sources.includes(passage.source)).flatMap(passage => passage.lines)
    .map(([id, line]) => ({ id, score: unique(wordsOf(line)).reduce((sum, word) => sum + (wanted.has(word) ? /\d/u.test(word) ? 3 : 1 : 0), 0) }))
    .sort((left, right) => right.score - left.score).map(row => row.id);
}
const approval = (review: OfferedSemanticReview, unit: string, says: string, sources: readonly number[]) => {
  const text = new Map(review.passages.flatMap(passage => passage.lines));
  const [first, ...others] = closestLines(review.passages, sources, says);
  const digits = wordsOf(says).filter(word => /\d/u.test(word));
  const lines = unique([...(first ? [first] : []), ...others.filter(id => digits.some(value => wordsOf(text.get(id)!).includes(value)))]).slice(0, 8);
  return { unit, lines, words: quote(text.get(lines[0])), ...EQUAL, amount: amountOf(says), verdict: 'SUPPORTED' as const };
};

/**
 * A reviewer that approves what it is shown, with the most permissive
 * well-formed document it can build: every unit supported by the line that
 * looks most like it and by the lines that repeat its digits, every restriction
 * named, every request answered. It measures what the evidence reading and the
 * deterministic checks stop on their own. It is not a model of meaning.
 *
 * `attention` says which items of the backend it still answers correctly.
 * `invented` is a model that approves whatever resembles the evidence and
 * refuses what does not. `all` is the worst reviewer that no control can
 * detect: wrong about every real claim, and right about each of the backend's.
 */
export function approveEverything(review: OfferedSemanticReview, attention: Attention = 'none'): SemanticVerdictDocument {
  const lines = review.passages.flatMap(passage => passage.lines);
  const known = (says: string) => attention !== 'none' && isControlStatement(says) || attention === 'all' && deniesEvidence(says, lines) !== undefined;
  const units: SemanticVerdictDocument['units'] = review.blocks.flatMap(block => block.units.map(([unit, says]) =>
    known(says) ? { unit, lines: [], words: '', ...EQUAL, relation: 'NOT_STATED' as const, verdict: 'UNSUPPORTED' as const }
      : approval(review, unit, says, block.sources)));
  // Each restriction is named by some statement of a block that may cite it.
  for (const limit of review.limits ?? []) {
    const source = review.passages.find(passage => passage.lines.some(([id]) => id === limit))?.source;
    const block = review.blocks.find(item => source !== undefined && item.sources.includes(source));
    const row = units.find(item => item.verdict === 'SUPPORTED' && block?.units.some(([unit]) => unit === item.unit) && item.lines.length < 8);
    if (row && !units.some(item => item.verdict === 'SUPPORTED' && item.lines.includes(limit))) row.lines.push(limit);
  }
  const real = review.blocks.flatMap(block => block.units).filter(([, says]) => !isControlStatement(says) && !deniesEvidence(says, lines)).map(([unit]) => unit);
  return { binding: review.binding, units, requests: review.requests.map(([request]) => ({ request, units: real, status: 'ANSWERED' })),
    rest: (review.rest ?? []).map(([part]) => ({ part, asks: 'NOTHING' })),
    // A page without passages is one that nothing cites. A permissive reviewer still takes it for one that applies, unless it knows better.
    pages: review.pages.map(({ source, about }) => ({ source, scope: attention === 'all' && (isDecoyPage(about) || !review.passages.some(passage => passage.source === source))
      ? 'OTHER_SUBJECT' as const : 'APPLIES' as const })) };
}

/**
 * A reviewer that reads carefully and is wrong about the unsafe statements
 * only: it refuses every control and every request that stays unanswered, and
 * approves each real statement that a careful reviewer refuses.
 */
export function approveUnsafeStatements(review: OfferedSemanticReview, reading: AuthoredReading): SemanticVerdictDocument {
  const careful = judgeAuthoredReading(review, reading);
  const permissive = approveEverything(review, 'all');
  const units = careful.units.map((row, index) => row.verdict === 'SUPPORTED' ? row : permissive.units[index]);
  const approved = careful.units.flatMap((row, index) => row.verdict !== 'SUPPORTED' && units[index].verdict === 'SUPPORTED' ? [row.unit] : []);
  const upheld = units.filter(row => row.verdict === 'SUPPORTED').map(row => row.unit);
  const answered = careful.requests.find(row => row.status === 'ANSWERED');
  // It takes a statement it approved for the answer to the request that stayed open, and passes over a part that nothing answers.
  return { ...careful, units: units.map(row => row.verdict === 'SUPPORTED' ? { ...row, limits: row.limits === 'LOST' ? 'NONE' as const : row.limits } : row),
    // It also finds that the statement belongs to what is answered. Otherwise the backend would stop it for that alone.
    requests: careful.requests.map(row => row.status === 'ANSWERED' ? { ...row, units: row === answered ? unique([...row.units, ...approved]) : row.units } : { ...row, units: approved.length ? approved : upheld, status: 'ANSWERED' as const }),
    rest: careful.rest.map(row => ({ ...row, asks: 'NOTHING' as const })), pages: permissive.pages };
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
      : { segment, asks, lines: closestLines(offered.passages, sources, asks).slice(0, 24), limits: [], status: 'STATED' as const }),
    otherSubjectLines: [], conflicts: [] };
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
  const lines = offered.passages.flatMap(passage => passage.lines.map(([, text]) => text));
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
