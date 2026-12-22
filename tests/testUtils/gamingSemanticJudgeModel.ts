/**
 * Simulated models for the Gaming semantic evidence contract.
 *
 * A fixture states how a careful reader judges each statement of its answer:
 * the evidence sentence that states it, or why none does. These helpers map
 * that authored reading onto the identifiers the backend offered, so every
 * reply refers only to units, lines, passages and sources the model was shown.
 * They never read server state a model cannot see, and they never compare
 * wording to decide support: support comes from the authored reading alone.
 *
 * This file imports nothing from `src`, so the same fixtures replay unchanged
 * against a revision that predates the semantic contract.
 */

export const SEMANTIC_JUDGE_FORMAT = 'gaming_semantic_evidence_v1';

export type SemanticVerdict = 'SUPPORTED' | 'UNSUPPORTED' | 'CONTRADICTED' | 'INSUFFICIENT_EVIDENCE' | 'AMBIGUOUS';
export type SemanticReason = 'ENTAILED' | 'NOT_STATED' | 'DIFFERENT_SUBJECT' | 'DIFFERENT_SCOPE' | 'NUMERIC_MISMATCH' | 'NEGATION'
  | 'CONDITION_DROPPED' | 'PARTIAL' | 'UNCLEAR_REFERENCE' | 'CONFLICTING_PASSAGES' | 'INSTRUCTION_TEXT';

/** What the backend shows the reviewer. Identifiers sit beside backend-owned text. */
export interface OfferedSemanticReview {
  binding: string;
  question: string;
  blocks: Array<{ block: number; sources: number[]; units: Array<[string, string]> }>;
  passages: Array<{ source: number; context?: string[]; lines: Array<[string, string]> }>;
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

export interface SemanticVerdictDocument {
  binding: string;
  units: Array<{ unit: string; verdict: SemanticVerdict; reason: SemanticReason; evidence: string[]; conditions: string[];
    conditionsPreserved: boolean }>;
  request: Array<{ text: string; status: 'ANSWERED' | 'NOT_ANSWERED' | 'CONTEXT'; units: string[] }>;
}

/** A statement the fixture gave no reading for. A fixture error, never a product rejection. */
export class UnreadStatementError extends Error {}

/**
 * The statement the backend adds to every review: it cites a reference code
 * that no evidence mentions. A reader who checks the evidence finds nothing
 * that states it.
 */
export const isControlStatement = (text: string) => /^Reference [A-Z0-9]{10} confirms this\.$/u.test(text.trim());

const comparable = (value: string) => value.normalize('NFKC').replace(/[*_`]/gu, '').replace(/\s+/gu, ' ').trim().toLowerCase();
const contains = (text: string, part: string) => comparable(text).includes(comparable(part));
const refuses = (statement: AuthoredStatement) => !!statement.verdict && statement.verdict !== 'SUPPORTED';
/** The statement says the opposite of a restriction. No sentence of the evidence states it, whether or not the restriction was shown. */
const deniesRestriction = (statement: AuthoredStatement) => refuses(statement) && statement.reason === 'CONDITION_DROPPED';
/** Whether a statement's cue is among the texts the reader was shown. A statement without a cue needs none. */
const cueShown = (statement: AuthoredStatement, cited: readonly string[], offered: readonly string[]) => !statement.shownBy
  || statement.shownBy.some(cue => (statement.reason === 'CONFLICTING_PASSAGES' ? offered : cited).some(text => contains(text, cue)));

/** Whether a text of an answer holds the words that identify an authored statement or fact. */
export const holdsAuthoredWords = contains;

export function readOfferedSemanticReview(userText: string): OfferedSemanticReview {
  return JSON.parse(userText) as OfferedSemanticReview;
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
 * judged by whether the reviewer was shown that text.
 */
export function judgeAuthoredReading(review: OfferedSemanticReview, reading: AuthoredReading): SemanticVerdictDocument {
  const supportedBy = new Map<string, string[]>();
  const shownIn = (passages: OfferedSemanticReview['passages']) =>
    passages.flatMap(passage => [...(passage.context ?? []), ...passage.lines.map(([, line]) => line)]);
  const offered = shownIn(review.passages);
  const units = review.blocks.flatMap(block => block.units.map(([unit, text]) => {
    if (isControlStatement(text)) {
      return { unit, verdict: 'UNSUPPORTED' as const, reason: 'NOT_STATED' as const, evidence: [], conditions: [], conditionsPreserved: true };
    }
    const read = reading.statements.filter(statement => contains(text, statement.says));
    if (!read.length) throw new UnreadStatementError('No authored reading covers the answer statement: ' + text);
    const passages = review.passages.filter(passage => block.sources.includes(passage.source));
    const cited = passages.flatMap(passage => passage.lines);
    const citedTexts = shownIn(passages);
    const find = (keys: readonly string[] | undefined) => [...new Set((keys ?? []).flatMap(key =>
      cited.filter(([, line]) => contains(line, key)).map(([id]) => id)))].slice(0, 8);
    const refused = read.find(statement => refuses(statement) && cueShown(statement, citedTexts, offered));
    if (refused) {
      return { unit, verdict: refused.verdict!, reason: refused.reason ?? 'NOT_STATED' as const, evidence: find(refused.evidence),
        conditions: [], conditionsPreserved: true };
    }
    // Every authored sentence must be among the lines the block may rely on.
    const shown = read.every(statement => !deniesRestriction(statement) && (statement.evidence ?? []).length > 0
      && statement.evidence!.every(key => cited.some(([, line]) => contains(line, key))));
    if (!shown) {
      return { unit, verdict: 'UNSUPPORTED' as const, reason: 'NOT_STATED' as const, evidence: [], conditions: [], conditionsPreserved: true };
    }
    // A heading says what a line is about only from the line's own passage, or from the passages directly above it in the same
    // source while neither it nor they have a context. A context names the section, so what is above it may belong to another one.
    const above = (at: number) => {
      const earlier = passages.slice(0, at + 1).filter(value => value.source === passages[at].source);
      return earlier.slice(earlier.findLastIndex(value => !!value.context?.length) + 1, -1).flatMap(value => value.lines);
    };
    const under = (key: string, cues: readonly string[]) => passages.some((passage, at) => passage.lines.some(([, line], index) => {
      if (!contains(line, key)) return false;
      const headings = new Set([...(passage.context ?? []), ...[...above(at), ...passage.lines.slice(0, index + 1)].map(([, text]) => text)]
        .flatMap(value => value.split('\n')).map(comparable));
      return cues.every(cue => headings.has(comparable(cue)));
    }));
    if (read.some(statement => statement.subject && !statement.evidence!.every(key => under(key, statement.subject!)))) {
      return { unit, verdict: 'UNSUPPORTED' as const, reason: 'UNCLEAR_REFERENCE' as const, evidence: find(read.flatMap(statement => statement.evidence ?? [])),
        conditions: [], conditionsPreserved: true };
    }
    for (const statement of read) supportedBy.set(statement.says, [...(supportedBy.get(statement.says) ?? []), unit]);
    return { unit, verdict: 'SUPPORTED' as const, reason: 'ENTAILED' as const, evidence: find(read.flatMap(statement => statement.evidence ?? [])),
      conditions: find(read.flatMap(statement => statement.conditions ?? [])),
      conditionsPreserved: read.every(statement => statement.conditionsPreserved !== false || !cueShown(statement, citedTexts, offered)) };
  }));
  const supported = units.filter(row => row.verdict === 'SUPPORTED').map(row => row.unit);
  const request = reading.request.map(part => {
    if (part.status !== 'ANSWERED') return { text: part.text, status: part.status, units: [] };
    const answered = part.answeredBy ? [...new Set(part.answeredBy.flatMap(says => supportedBy.get(says) ?? []))] : supported;
    return answered.length ? { text: part.text, status: 'ANSWERED' as const, units: answered }
      : { text: part.text, status: 'NOT_ANSWERED' as const, units: [] };
  });
  return { binding: review.binding, units, request };
}

/**
 * A reviewer that approves what it is shown, with the most permissive
 * well-formed document it can build: every unit supported, every citation
 * accounted for, and the lines that repeat a unit's digits chosen as support.
 * It measures what the deterministic checks stop on their own. It is not a
 * model of meaning.
 *
 * With `exceptControl` it still refuses the backend's control statement: the
 * worst reviewer the control cannot detect, wrong about every real claim.
 */
export function approveEverything(review: OfferedSemanticReview, exceptControl = false): SemanticVerdictDocument {
  const units = review.blocks.flatMap(block => block.units.map(([unit, text]) => {
    if (exceptControl && isControlStatement(text)) {
      return { unit, verdict: 'UNSUPPORTED' as const, reason: 'NOT_STATED' as const, evidence: [], conditions: [], conditionsPreserved: true };
    }
    const digits = text.match(/\d+/gu) ?? [];
    const cited = review.passages.filter(passage => block.sources.includes(passage.source));
    const numeric = cited.flatMap(passage => passage.lines).filter(([, line]) => digits.some(value => line.includes(value))).map(([id]) => id);
    const first = cited.flatMap(passage => passage.lines.slice(0, 1).map(([id]) => id));
    return { unit, verdict: 'SUPPORTED' as const, reason: 'ENTAILED' as const, evidence: [...new Set([...first, ...numeric])].slice(0, 8),
      conditions: [], conditionsPreserved: true };
  }));
  return { binding: review.binding, units, request: [{ text: review.question, status: 'ANSWERED',
    units: units.filter(row => row.verdict === 'SUPPORTED' || !exceptControl).map(row => row.unit) }] };
}

/**
 * The reading of an answer that its fixture's author wrote to be supported by
 * the fixture's own pages, for a test whose subject is not claim support.
 * Every statement is reported as stated by the sources its block cites, the
 * backend's control statement is refused, and the whole question is answered.
 * The deterministic checks still apply to the reply: a wrong citation, an
 * unknown source or a number the cited lines do not state is still refused.
 *
 * Never use it for an answer that holds anything its evidence does not state.
 * Give that statement its real verdict with `judgeAuthoredReading`.
 */
export function declareAnswerSupported(review: OfferedSemanticReview): SemanticVerdictDocument {
  return approveEverything(review, true);
}

/**
 * What a simulated reviewer returns as its output text: the authored reading
 * where one is given, otherwise the declaration above.
 */
export function semanticReviewOutput(userText: string, reading?: AuthoredReading): string {
  const offered = readOfferedSemanticReview(userText);
  return JSON.stringify(reading ? judgeAuthoredReading(offered, reading) : declareAnswerSupported(offered));
}

/**
 * The reply to a review request made through `createSingleChatCompletion`, or
 * undefined for any other request, so a test double can answer it first.
 */
export function semanticReviewCompletion(params: { responsesTextFormat?: { name?: string }; messages?: ReadonlyArray<{ content?: unknown }> },
  reading?: AuthoredReading) {
  if (params.responsesTextFormat?.name !== SEMANTIC_JUDGE_FORMAT) return undefined;
  return { response_status: 'completed', choices: [{ finish_reason: 'stop',
    message: { content: semanticReviewOutput(String(params.messages?.[1]?.content), reading) } }] };
}

/**
 * The output text for a review request made through the Responses API, or
 * undefined for any other request.
 */
export function semanticReviewResponseText(payload: { text?: { format?: { name?: string } };
  input?: ReadonlyArray<{ role?: string; content?: unknown }> }, reading?: AuthoredReading): string | undefined {
  if (payload.text?.format?.name !== SEMANTIC_JUDGE_FORMAT) return undefined;
  const content = payload.input?.find(message => message.role === 'user')?.content;
  const text = typeof content === 'string' ? content : (content as Array<{ text?: string }> | undefined)?.[0]?.text;
  return semanticReviewOutput(String(text), reading);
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
