import type { SemanticDecidedUnit, SemanticDecision } from '@shared/evidence/semanticDecision.js';
import type { SemanticEvidenceReview } from '@shared/evidence/semanticEvidence.js';
import { type SemanticEvidenceLine } from '@shared/evidence/semanticReading.js';
import { holdsWordSequence, segmentSemanticText, semanticWords } from '@shared/evidence/semanticText.js';
import { gamingAnswerClaimsVerifiedCurrentness } from '@shared/gaming/gamingFreshnessDisposition.js';
import { gamingUnansweredPartLabels } from '@shared/gaming/gamingSemanticLane.js';
import { GAMING_OMITTED_DETAILS_NOTICE, gamingAnswerParagraphs, gamingCitedAnswerBlocks, gamingUncoveredPartsNotice } from './gamingAnswerIntegrity.js';

/**
 * What is delivered of a reviewed answer.
 *
 * VERIFIED   every requested fact is given and holds. At most a remark that nobody asked for was left out.
 * QUALIFIED  the same with a limit that the server states: how current the pages are, a condition of the page that the answer left
 *            out, or sources that disagree. A statement that leaves a condition of its own paragraph of the page out is not in it: the
 *            words of the page, which hold both, stand in its place.
 * PARTIAL    the statements that hold, and a notice that something was left out or which part of the question stays open.
 * WITHHELD   nothing. No statement answers a part of the question, or what is left cannot be delivered without misleading.
 *
 * A delivered text holds nothing but statements that both reviews and every
 * check uphold, sentences of a cited page that the backend prints itself, word
 * for word, and server notices. No model writes, repairs or approves it. What
 * is delivered says nothing about the answer as written: whether that one was
 * accepted is recorded beside it (SemanticDecision.accepted).
 */
export type GamingDeliveryOutcome = 'VERIFIED' | 'QUALIFIED' | 'PARTIAL' | 'WITHHELD';
export interface GamingDelivery {
  outcome: Exclude<GamingDeliveryOutcome, 'WITHHELD'>;
  answer: string;
  /** The parts of the question that the answer names as left open. */
  unanswered: string[];
  /** The notice in the answer that names them, or says that the judgments do not agree on whether it covers the whole question. */
  coverageNotice?: string;
  /** Statements of the answer as written that are not in it. */
  removed: number;
  /** Sentences of the pages that the backend added. */
  printed: number;
}

const PARTLY_COVERED_NOTICE = 'The cited sources may cover this question only in part.';
const SOURCES_DISAGREE = 'The cited sources do not agree on this, and which of them applies now was not established.';
const PAGE_DISAGREES = 'The cited page gives statements that do not agree, and which of them applies was not established.';
/** More than this beside an answer is a page to read and no qualification of it. */
const MAX_PRINTED = 4;
const MAX_PRINTED_CHARS = 400;
const MAX_SHORTENED_CHARS = 700;
const MAX_ANSWER_CHARS = 12_000;
/** Faults that say nothing against the truth of a statement. The player did not ask for it. */
const UNASKED: ReadonlySet<string> = new Set(['STRAY', 'BEYOND_REQUEST']);
const NUMBERED_ITEM = /^[ \t>*_]*(?:\(?(\d{1,3})[.)]|step\s+#?(\d{1,3})\b)/imu;
const LIST_ITEM = /^[ \t>]*(?:[-*+\u2022]\s|\|)/u;

type Block = NonNullable<ReturnType<typeof gamingCitedAnswerBlocks>>[number];
interface Statement { text: string; citations: number[] }
interface DeliveryInput {
  /** The answer as written, with its notices. */
  answer: string;
  blocks: readonly Block[];
  decision: SemanticDecision;
  review: SemanticEvidenceReview;
  question: string;
  qualifications: readonly string[];
  closingNotices: readonly string[];
  sourceUrls: readonly string[];
  /** What is known about each source in order, for a reader who has to weigh one against another. A lower weight comes first. */
  sourceLabels: ReadonlyArray<{ name: string; official: boolean; weight: number }>;
  /** Sources that the answer has to rest on, because the player supplied them. */
  requiredSources: readonly number[];
  /** A text that the server printed is delivered as printed or not at all. */
  whole: boolean;
  /** The reviews were also shown text beside the numbered lines: more of the pages, or the publisher's notes for another release. */
  comparedFurther: boolean;
  /** Paragraphs that cited nothing and were left out before the reviews. */
  uncited: number;
}

const checkOf = (unit: SemanticDecidedUnit) => unit.fault?.by === 'check' ? unit.fault.check : undefined;

/** What the text has said so far, for a statement that refers back to it. Before the first statement it is what the question names. */
interface Thread { readonly broken: boolean; readonly last: readonly string[] }

/**
 * Whether a statement can be read without the ones that were left out before
 * it. The review says what it speaks of. What it does not call by its name has
 * to be what the last statement in the text speaks of, and that statement must
 * not speak of anything else that "it" could then point to.
 */
function readsAlone({ text, things }: SemanticDecidedUnit, first: boolean, thread: Thread, names: ReadonlyMap<string, string>): boolean {
  if (!thread.broken) return true;
  const spoken = things.filter(id => names.has(id));
  // Nothing is known about it. A paragraph of its own is taken to stand by itself.
  if (!spoken.length) return first;
  const words = semanticWords(text);
  const unnamed = spoken.filter(id => !holdsWordSequence(words, semanticWords(names.get(id)!)));
  return !unnamed.length || unnamed.every(id => thread.last.includes(id)) && thread.last.every(id => spoken.includes(id));
}

/**
 * The text of a block without the statements that do not hold. There is none
 * where leaving one out changes what the others say:
 * - a statement below its heading or the column names of its table takes them along;
 * - in running text, a statement that refers to one that is gone goes with it.
 */
function withoutFaults(block: Block, units: readonly SemanticDecidedUnit[], quoted: ReadonlySet<string>, names: ReadonlyMap<string, string>, before: Thread): { text: string; units: string[]; thread: Thread } | undefined {
  let thread = before;
  let text = '';
  let end = 0;
  let held = false;
  const kept: SemanticDecidedUnit[] = [];
  for (const unit of units) {
    const start = block.text.indexOf(unit.text, end);
    if (start < 0) return undefined;
    const gap = block.text.slice(end, start);
    end = start + unit.text.length;
    const first = unit === units[0];
    const item = !first && LIST_ITEM.test(unit.text) && gap.includes('\n');
    if (unit.fault || quoted.has(unit.id) || !item && !readsAlone(unit, first, thread, names)) {
      thread = { broken: true, last: thread.last };
      held = false;
      if (first && unit.text.includes('\n')) return undefined;
      continue;
    }
    thread = { broken: false, last: unit.things };
    text += held ? gap + unit.text : (text && (gap.includes('\n') ? '\n' : ' ')) + unit.text;
    held = true;
    kept.push(unit);
  }
  return kept.length ? { text: kept.length === units.length ? block.text : text, units: kept.map(unit => unit.id), thread } : undefined;
}

/** The blocks that number the steps of one procedure, for each block with a step. A number that does not go on from the last one starts another. */
function proceduresOf(blocks: readonly Block[]): Map<number, number> {
  const found = new Map<number, number>();
  let last = 0;
  let procedure = 0;
  for (const { block, text } of blocks) {
    const [, item, step] = NUMBERED_ITEM.exec(text) ?? [];
    if (!item && !step) continue;
    const number = Number(item ?? step);
    if (number <= last) procedure++;
    found.set(block, procedure);
    last = number;
  }
  return found;
}

/** Decide what is delivered of an answer whose two reviews could be used. Nothing means that it is withheld. */
export function composeGamingDelivery(input: DeliveryInput): GamingDelivery | undefined {
  const { blocks, decision, review, qualifications, closingNotices } = input;
  if (decision.unsettledPage || input.whole && !decision.accepted) return undefined;
  const { inventory, reading } = review;
  const names = new Map(reading.things.map(thing => [thing.id, thing.name]));
  // The steps of a procedure are a whole, in one paragraph or in several.
  const procedures = proceduresOf(blocks);
  const damaged = new Set(decision.units.filter(unit => unit.fault).map(unit => procedures.get(unit.block)));
  const lineOf = new Map(inventory.lines.map(line => [line.id, line]));
  const restricted = (condition: string) => reading.requests.filter(request => request.conditions.includes(condition));
  const unstated = decision.unstated.filter(condition => restricted(condition.id).some(request => decision.answered.some(part => part.text === request.asks)));
  // One paragraph of the page gives these facts together with a condition that nobody found in the answer. A statement of one can be true as
  // far as it goes or deny the condition, and the reviews passed over that once already. The page says it whole, so its words take the place
  // of the statement.
  const besideLimit = (line: SemanticEvidenceLine) => unstated.filter(condition => !condition.found && lineOf.get(condition.line)!.block === line.block);
  const limited = decision.units.filter(unit => !unit.fault && unit.lines.some(line => besideLimit(line)
    .some(condition => condition.line === line.id || restricted(condition.id).some(request => request.lines.includes(line.id)))));
  const quotable = new Set(limited.map(unit => procedures.get(unit.block)).filter(procedure => procedure !== undefined && !damaged.has(procedure)));
  const quoted = new Set([...limited, ...decision.units.filter(unit => !unit.fault && quotable.has(procedures.get(unit.block)))]
    .filter(unit => !procedures.has(unit.block) || quotable.has(procedures.get(unit.block))).map(unit => unit.id));
  const asked = semanticWords(input.question);
  let thread: Thread = { broken: false, last: [...names].filter(([, name]) => holdsWordSequence(asked, semanticWords(name))).map(([id]) => id) };
  const written = blocks.flatMap(block => {
    const units = decision.units.filter(unit => unit.block === block.block);
    const left = procedures.has(block.block) && damaged.has(procedures.get(block.block)) ? undefined : withoutFaults(block, units, quoted, names, thread);
    thread = left?.thread ?? { broken: true, last: thread.last };
    if (!left) return [];
    const used = new Set(decision.units.filter(unit => left.units.includes(unit.id)).flatMap(unit => unit.lines.map(line => line.source)));
    // A citation says which page upholds the text. One that upholds nothing in it says something else.
    return [{ block, text: left.text, units: left.units, citations: block.citations.filter(source => used.has(source)) }];
  });
  const kept = new Set(written.flatMap(row => row.units));
  const upheld = decision.units.filter(unit => kept.has(unit.id));
  /** What the delivered text says, in the words of the answer or of the page. */
  const given = decision.units.filter(unit => kept.has(unit.id) || quoted.has(unit.id));
  const places = new Set(given.flatMap(unit => unit.lines.map(line => line.block)));
  const tied = new Set([...reading.requests.flatMap(request => request.lines), ...reading.conditions.map(condition => condition.line)]);

  const answered = decision.answered.filter(part => part.units.some(id => given.some(unit => unit.id === id))).map(part => part.text);
  const conflicts = [...decision.hidden, ...decision.disclosed.filter(group => !group.every(id => upheld.some(unit => unit.lines.some(line => line.id === id))))]
    .map(group => inventory.lines.filter(line => group.includes(line.id)).sort((left, right) => input.sourceLabels[left.source - 1].weight - input.sourceLabels[right.source - 1].weight));
  // A conflict that the server reports is what the pages have to say about the part of the question that it concerns.
  const reported = reading.requests.filter(request => conflicts.some(lines => lines.some(line => request.lines.includes(line.id)))).map(request => request.asks);
  if (!answered.length && !reported.length) return undefined;

  const removed = decision.units.filter(unit => !kept.has(unit.id));
  // A statement that gave one side of a conflict for the fact. The report of both sides takes its place.
  const rests = (unit: SemanticDecidedUnit, lines: readonly SemanticEvidenceLine[]) => unit.named.length > 0 && unit.named.every(line => lines.includes(line));
  const replaced = removed.filter(unit => (checkOf(unit) === 'CONFLICT_HIDDEN' || unit.fault?.by !== 'check' && unit.fault?.finding === 'UNCLEAR') && conflicts.some(lines => rests(unit, lines)));
  // A condition that nobody stated, and what the page says where a removed sentence stood beside one that stays: it may have limited it.
  // What restricts a statement can also stand in text beside the lines. Its line alone would then say again what was removed.
  const elsewhere = (unit: SemanticDecidedUnit) => input.comparedFurther && unit.fault !== undefined && unit.fault.by !== 'check' && unit.fault.finding === 'CONDITION_MISSING';
  // No page can say that it is still up to date, so no such sentence is repeated after it. Where the player wants no spoilers, only what the
  // reading tied to the question is.
  const showable = (line: SemanticEvidenceLine) => (!review.requestLinesOnly || tied.has(line.id)) && !gamingAnswerClaimsVerifiedCurrentness(line.text);
  const standing = (unit: SemanticDecidedUnit) => !quoted.has(unit.id) ? unit.named.filter(line => places.has(line.block))
    : procedures.has(unit.block) ? unit.lines : unit.lines.filter(line => besideLimit(line).length);
  const restoring = removed.filter(unit => !UNASKED.has(checkOf(unit) ?? '') && !elsewhere(unit)).flatMap(unit => standing(unit).filter(showable).map(line => ({ line, at: unit.block })));
  const wanted = new Set([...unstated.filter(condition => restricted(condition.id).some(request => answered.includes(request.asks))).map(condition => condition.line),
    ...restoring.map(({ line }) => line.id)]);
  const texts = written.map(row => semanticWords(row.text));
  /** These lines as they are printed, or nothing where they are too long or too many. What the text already repeats word for word needs no second time. */
  const print = (ids: Iterable<string>) => {
    const found = printLines(inventory.lines, [...ids], showable)?.filter(({ text }) => !texts.some(words => holdsWordSequence(words, semanticWords(text))));
    return found && found.length + conflicts.length <= MAX_PRINTED ? found : undefined;
  };
  let statements = print(wanted);
  if (!statements) return undefined;
  // A statement that went without a fault of its own is upheld like any other. The page says the same by itself, as far as there is room.
  // The steps that are left of a procedure would pass for all of it.
  for (const unit of removed) {
    const more = unit.fault || damaged.has(procedures.get(unit.block) ?? NaN) || !unit.lines.every(showable) ? undefined : print([...wanted, ...unit.lines.map(line => line.id)]);
    if (!more) continue;
    statements = more;
    for (const line of unit.lines) { wanted.add(line.id); restoring.push({ line, at: unit.block }); }
  }
  /** The last paragraph with one of these statements. */
  const paragraphOf = (units: readonly string[]) => Math.max(0, ...written.filter(row => row.units.some(id => units.includes(id))).map(row => row.block.block));
  /** The last paragraph that rests on one of these places of the pages, or else that answers a request which these lines answer or restrict. */
  const besideOf = (lines: readonly SemanticEvidenceLine[]) => paragraphOf(upheld.filter(unit => unit.lines.some(line => lines.some(item => item.block === line.block))).map(unit => unit.id))
    || paragraphOf(decision.answered.filter(part => reading.requests.some(request => request.asks === part.text && lines.some(line => request.lines.includes(line.id)
      || reading.conditions.some(condition => condition.line === line.id && request.conditions.includes(condition.id))))).flatMap(part => part.units));
  // The words of the page stand where the sentence was that they replace, and otherwise beside what they limit or dispute.
  const printed: Array<{ at: number; rows: Statement[] }> = [
    ...statements.map(({ text, source, block }) => ({ at: restoring.find(({ line }) => line.block === block)?.at || besideOf(inventory.lines.filter(line => line.block === block)) || Infinity,
      rows: [{ text: 'The source states: ' + text, citations: [source] }] })),
    ...conflicts.map(lines => ({ at: replaced.find(unit => rests(unit, lines))?.block ?? (besideOf(lines) || Infinity), rows: printConflict(lines, input.sourceLabels) }))];

  const open = decision.open.filter(part => !reported.includes(part))
    .concat(decision.answered.filter(part => !answered.includes(part.text) && !reported.includes(part.text)).map(part => part.text));
  /** Both reviews uphold it, and the page's own words say it here. */
  const repeated = (unit: SemanticDecidedUnit) => !unit.fault && unit.lines.every(line => wanted.has(line.id));
  const dropped = input.uncited > 0 || removed.some(unit => !UNASKED.has(checkOf(unit) ?? '') && !replaced.includes(unit) && !repeated(unit));
  const unanswered = open.length ? gamingUnansweredPartLabels(open, input.question) : [];
  const coverageNotice = unanswered.length ? gamingUncoveredPartsNotice(unanswered) : decision.partlyCovered ? PARTLY_COVERED_NOTICE : undefined;
  const notices = [dropped ? GAMING_OMITTED_DETAILS_NOTICE : '', coverageNotice ?? ''].filter(Boolean);

  const unchanged = !removed.length && !printed.length && written.every(row => row.citations.length === row.block.citations.length);
  const cite = ({ text, citations }: Statement) => text + ' [' + citations.join(', ') + ']';
  const paragraphs = [...written.map(row => ({ at: row.block.block, text: cite(row) })), ...printed.map(({ at, rows }) => ({ at, text: rows.map(cite).join(' ') }))];
  // The sort keeps the order of two that share a place: what was written, then what is printed beside it.
  const body = unchanged && gamingAnswerParagraphs(input.answer, qualifications, closingNotices)
    || paragraphs.sort((left, right) => left.at === right.at ? 0 : left.at - right.at).map(({ text }) => text);
  const answer = [...qualifications, ...body, ...notices, ...closingNotices].join('\n\n');
  const backendRows = printed.flatMap(item => item.rows);
  const cited = new Set([...written, ...backendRows].flatMap(row => row.citations));
  if (answer.length > MAX_ANSWER_CHARS || input.requiredSources.some(source => !cited.has(source))) return undefined;
  // The whole text is taken apart again. It holds what was upheld and what was printed, each under its own source, and nothing else.
  const checked = gamingCitedAnswerBlocks(answer, qualifications, input.sourceUrls, [...notices, ...closingNotices]);
  if (!checked?.every(block => holdsOnly(block, upheld, backendRows, review.names))) return undefined;
  return { answer, unanswered, ...(coverageNotice ? { coverageNotice } : {}), removed: removed.length + input.uncited, printed: printed.length,
    outcome: open.length || dropped || decision.partlyCovered ? 'PARTIAL' : qualifications.length || printed.length || decision.disclosed.length ? 'QUALIFIED' : 'VERIFIED' };
}

/** The sides of a conflict, each in the words of its page and with what is known about that page. The server does not say which side is right. */
function printConflict(lines: readonly SemanticEvidenceLine[], labels: DeliveryInput['sourceLabels']): Statement[] {
  const onePage = lines.every(line => line.source === lines[0].source);
  return lines.map(({ source, text }, index) => {
    const { name, official } = labels[source - 1];
    const page = onePage ? index ? 'It also' : 'It' : (official ? 'The ' : index ? 'Another ' : 'A ') + name;
    return { citations: [source], text: (index ? '' : (onePage ? PAGE_DISAGREES : SOURCES_DISAGREE) + ' ') + page + ' states: ' + quoted(text) };
  });
}

/** Typographic marks, because a line of a page can hold plain ones. */
const quoted = (text: string) => '\u201C' + text.replace(/\s+/gu, ' ').trim() + '\u201D';

/**
 * Lines of the pages as the backend prints them, by block and in the order of
 * the page. A line that does not open its block can leave out what it is
 * about, so the block is printed from its beginning. A mark stands for what is
 * left out: in a long one what lies between the beginning and the line, and
 * wherever a line before it is not to be shown. There is no result for a line
 * that is too long even so.
 */
function printLines(lines: readonly SemanticEvidenceLine[], wanted: readonly string[], showable: (line: SemanticEvidenceLine) => boolean): Array<{ text: string; source: number; block: number }> | undefined {
  const blocks = [...new Set(lines.filter(line => wanted.includes(line.id)).map(line => line.block))].map(number => {
    const block = lines.filter(line => line.block === number);
    const chosen = (line: SemanticEvidenceLine) => wanted.includes(line.id);
    const print = (part: readonly SemanticEvidenceLine[]) => quoted(part.map((line, index) => (block.indexOf(line) > (index ? block.indexOf(part[index - 1]) + 1 : 0) ? '\u2026 ' : '') + line.text).join(' '));
    const whole = block.slice(0, block.map(chosen).lastIndexOf(true) + 1).filter(line => chosen(line) || showable(line));
    const text = print(whole);
    return { source: block[0].source, block: number, text: text.length <= MAX_PRINTED_CHARS ? text : print(whole.filter((line, index) => !index || chosen(line))) };
  });
  return blocks.some(block => block.text.length > MAX_SHORTENED_CHARS) ? undefined : blocks;
}

/** Whether a block of the delivered text is one that the backend printed, or is made of upheld statements that its own citations cover. */
function holdsOnly(block: Block, upheld: readonly SemanticDecidedUnit[], printed: readonly Statement[], names: readonly string[]): boolean {
  if (printed.some(row => row.text === block.text && String(row.citations) === String(block.citations))) return true;
  const used = new Set<number>();
  const statements = segmentSemanticText(block.text, names);
  return statements.length > 0 && statements.every(({ text }) => {
    // Two paragraphs can say the same on different pages. Each has to be the one that its own pages uphold.
    const unit = upheld.find(item => (item.text === text || item.text.split('\n').includes(text)) && item.lines.every(line => block.citations.includes(line.source)));
    unit?.lines.forEach(line => used.add(line.source));
    return unit !== undefined;
  }) && block.citations.every(source => used.has(source));
}
