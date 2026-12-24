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
const NUMBER_WORDS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const NUMBERED_ITEM = new RegExp('^[ \\t>*_]*(?:\\(?(\\d{1,3})[.)]|step\\s+#?(\\d{1,3}|' + NUMBER_WORDS.join('|') + ')\\b|\\(?([a-j])\\)\\s)', 'imu');
/** Which step a line says it is. */
function stepNumber(text: string): number | undefined {
  const [, item, step, letter] = NUMBERED_ITEM.exec(text) ?? [];
  if (letter) return letter.toLowerCase().charCodeAt(0) - 96;
  const said = item ?? step?.toLowerCase();
  return said === undefined ? undefined : NUMBER_WORDS.indexOf(said) + 1 || Number(said);
}
const HEADING = /^[ \t>]*(?:#{1,6}\s|\*\*[^*\n]+\*\*:?[ \t]*(?:\n|$))/u;
const LIST_ITEM = /^[ \t>]*(?:[-*+\u2022]\s|\|)/u;
// These are read only once something is taken out of an answer. A word that is not recognized leaves the other rules, and one that is
// recognized without need takes a little more out.
const FIRST_STEP = /^[\s>*_+\-\u2022]*first(?:ly)?\b/iu;
/** Words that put a statement behind another one, as the next step of the same thing. */
const GOES_ON = /^[\s>*_+\-\u2022]*(?:and\s+|but\s+)?(?:then|next|after(?:wards?|\s+(?:that|this|which))|second(?:ly)?|third(?:ly)?|finally|last(?:ly)?|once\s+(?:that|this)|when\s+(?:that|this))\b/iu;
/** A statement that ends in a heading or a colon and leads to what follows. */
const LEADS_ON = /(?:^|\n)[ \t]*(?:#{1,6}\s[^\n]*|\*\*[^*\n]+\*\*:?|[^\n]*:)\s*$/u;
/** Words that say what follows when the statement before them is not heeded. */
const DEPENDS = /^[\s>*_+\-\u2022]*(?:and\s+|but\s+)?(?:otherwise|instead)\b/iu;
/** Words that open a statement about something that another one names. */
const POINTS_BACK = /^[\s>*_+\-\u2022]*(?:and\s+|but\s+|so\s+)?(?:it|its|they|their|he|his|she|her|this|that|these|those|both|either|neither|such|otherwise|instead)\b/iu;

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
 * not speak of anything else that "it" could then point to. Where nothing is
 * known about it, only one that opens a paragraph or is an item of a list is
 * taken to stand by itself, unless its first word points back.
 */
function readsAlone({ text, things }: SemanticDecidedUnit, opens: boolean, thread: Thread, names: ReadonlyMap<string, string>): boolean {
  if (!thread.broken) return true;
  if (DEPENDS.test(text)) return false;
  const spoken = things.filter(id => names.has(id));
  if (!spoken.length) return opens && !POINTS_BACK.test(text);
  const words = semanticWords(text);
  const unnamed = spoken.filter(id => !holdsWordSequence(words, semanticWords(names.get(id)!)));
  // What it does name can be something else than what its first word points to.
  return !unnamed.length ? !POINTS_BACK.test(text) : unnamed.every(id => thread.last.includes(id)) && thread.last.every(id => spoken.includes(id));
}

/** Where a statement stands in the text of its block. A long answer has neighbours joined to one statement, which are found one by one. */
function placeIn(text: string, statement: string, from: number): [start: number, end: number] | undefined {
  const at = text.indexOf(statement, from);
  if (at >= 0) return [at, at + statement.length];
  let [start, end] = [-1, from];
  for (const part of statement.split('\n').map(row => row.trim()).filter(Boolean)) {
    const next = text.indexOf(part, end);
    if (next < 0) return undefined;
    if (start < 0) start = next;
    end = next + part.length;
  }
  return start < 0 ? undefined : [start, end];
}

/** How far each statement is set in on its line, for the items of a list that belong to another item. */
function indents(answer: string, blocks: readonly Block[], units: readonly SemanticDecidedUnit[]): Map<string, number> {
  const found = new Map<string, number>();
  let from = 0;
  for (const block of blocks) {
    const at = answer.indexOf(block.text, from);
    if (at >= 0) from = at;
    let end = 0;
    for (const unit of units.filter(item => item.block === block.block)) {
      const place = placeIn(block.text, unit.text, end);
      if (!place) continue;
      const [start] = place;
      end = place[1];
      const before = (at >= 0 ? answer.slice(0, at) : '') + block.text.slice(0, start);
      found.set(unit.id, /[ \t]*$/u.exec(before.slice(before.lastIndexOf('\n') + 1))![0].replace(/\t/gu, '    ').length);
    }
  }
  return found;
}

/**
 * The statements of `out` and those that cannot stay without them:
 * - an item goes with the line that introduces its list, or with the item it is set under, and a line that only points to its items goes
 *   with the last of them. A heading, a lead-in with a colon and the column names of a table are one statement with the first item below;
 * - everything under a heading goes with it, because "Do not do this" says what the rest means;
 * - a statement goes with the one that it points back to, and one that ends in a heading or a colon with the one that this leads to;
 * - the steps of a procedure go together. One that the pages know nothing of was no step of it, unless its number would be missed.
 */
function withDependents(units: readonly SemanticDecidedUnit[], out: Iterable<string>, names: ReadonlyMap<string, string>, asked: readonly string[], procedures: Procedures,
  setIn: ReadonlyMap<string, number>): Set<string> {
  const gone = new Set(out);
  for (let before = -1; before !== gone.size;) {
    before = gone.size;
    let thread: Thread = { broken: false, last: asked };
    let lead: SemanticDecidedUnit | undefined;
    let items: SemanticDecidedUnit[] = [];
    let untitled = false;
    const close = () => { if (lead && items.length && POINTS_BACK.test(lead.text) && items.every(item => gone.has(item.id))) gone.add(lead.id); };
    for (const [index, unit] of units.entries()) {
      const item = LIST_ITEM.test(unit.text);
      if (HEADING.test(unit.text)) untitled = gone.has(unit.id);
      else if (untitled) gone.add(unit.id);
      if (!item || unit.text.includes('\n')) {
        close();
        lead = unit;
        items = [];
      } else {
        const depth = setIn.get(unit.id) ?? 0;
        const above = items.filter(other => (setIn.get(other.id) ?? 0) < depth).at(-1) ?? lead;
        if (above && gone.has(above.id)) gone.add(unit.id);
        items.push(unit);
      }
      const leads = LEADS_ON.test(unit.text) && index + 1 < units.length && gone.has(units[index + 1].id);
      if (leads || !gone.has(unit.id) && !readsAlone(unit, item || unit.block !== units[index - 1]?.block, thread, names)) gone.add(unit.id);
      thread = gone.has(unit.id) ? { broken: true, last: thread.last } : { broken: false, last: unit.things };
    }
    close();
    const broken = new Set(units.filter(unit => gone.has(unit.id) && procedures.needs(unit)).flatMap(unit => procedures.of(unit) ?? []));
    for (const unit of units) if (broken.has(procedures.of(unit)!)) gone.add(unit.id);
  }
  return gone;
}

/** The text of a block without the statements that are gone. */
function textWithout(block: Block, units: readonly SemanticDecidedUnit[], gone: ReadonlySet<string>): { text: string; units: string[] } | undefined {
  let text = '';
  let end = 0;
  let held = false;
  const kept: string[] = [];
  for (const unit of units) {
    const place = placeIn(block.text, unit.text, end);
    if (!place) continue;
    const gap = block.text.slice(end, place[0]);
    end = place[1];
    if (gone.has(unit.id)) { held = false; continue; }
    const own = block.text.slice(...place);
    text += held ? gap + own : (text && (gap.includes('\n') ? gap.slice(gap.lastIndexOf('\n')) : ' ')) + own;
    held = true;
    kept.push(unit.id);
  }
  return kept.length ? { text: kept.length === units.length ? block.text : text, units: kept } : undefined;
}

interface Procedures {
  /** The procedure that a statement is a step of. */
  of(unit: SemanticDecidedUnit): number | undefined;
  /** Whether the procedure is broken without it. */
  needs(unit: SemanticDecidedUnit): boolean;
}

/**
 * The steps of each procedure, paragraph by paragraph. Steps are numbered, and
 * a number that does not go on from the last one starts another procedure, or a
 * word such as "then" or "finally" puts one behind the other. One that opens a
 * paragraph goes on with the paragraph before it.
 */
function proceduresOf(blocks: readonly Block[], units: readonly SemanticDecidedUnit[]): Procedures {
  const found = new Map<number, number>();
  const counted = new Set<number>();
  let last = 0;
  let count = 0;
  let numbered = 0;
  for (const [index, { block, text }] of blocks.entries()) {
    const number = stepNumber(text);
    if (number !== undefined) {
      if (number <= last || !numbered) counted.add(numbered = ++count);
      found.set(block, numbered);
      last = number;
      continue;
    }
    const own = units.filter(unit => unit.block === block);
    const previous = blocks[index - 1]?.block;
    if (previous !== undefined && own.length && GOES_ON.test(own[0].text)) {
      if (!found.has(previous)) found.set(previous, ++count);
      found.set(block, found.get(previous)!);
    } else if (own.length > 1 && own.some((unit, at) => at > 0 && GOES_ON.test(unit.text)) || own.some(unit => FIRST_STEP.test(unit.text))) found.set(block, ++count);
  }
  // What stands between two numbered steps belongs to them.
  for (const id of counted) {
    const own = [...found].filter(([, procedure]) => procedure === id).map(([block]) => block);
    for (const { block } of blocks) if (block > Math.min(...own) && block < Math.max(...own)) found.set(block, id);
  }
  return { of: unit => found.get(unit.block), needs: unit => !unit.absent || counted.has(found.get(unit.block)!) };
}

/** Decide what is delivered of an answer whose two reviews could be used. Nothing means that it is withheld. */
export function composeGamingDelivery(input: DeliveryInput): GamingDelivery | undefined {
  const { blocks, decision, review, qualifications, closingNotices } = input;
  if (decision.unsettledPage || input.whole && !decision.accepted) return undefined;
  const { inventory, reading } = review;
  const names = new Map(reading.things.map(thing => [thing.id, thing.name]));
  // The steps of a procedure are a whole, in one paragraph or in several.
  const procedures = proceduresOf(blocks, decision.units);
  const damaged = new Set(decision.units.filter(unit => unit.fault && procedures.needs(unit)).map(unit => procedures.of(unit)));
  const lineOf = new Map(inventory.lines.map(line => [line.id, line]));
  const restricted = (condition: string) => reading.requests.filter(request => request.conditions.includes(condition));
  /** Whether something that these statements say is what the condition restricts: they answer its request or rest on its place of the page. */
  const bearsOn = (condition: { id: string; line: string }, parts: readonly string[], statements: readonly SemanticDecidedUnit[]) => restricted(condition.id).some(request => parts.includes(request.asks)
    || statements.some(unit => unit.lines.some(line => request.lines.includes(line.id)))) || statements.some(unit => unit.lines.some(line => line.block === lineOf.get(condition.line)!.block));
  const unstated = decision.unstated.filter(condition => bearsOn(condition, decision.answered.map(part => part.text), decision.units));
  // One paragraph of the page gives these facts together with a condition that nobody found in the answer. A statement of one can be true as
  // far as it goes or deny the condition, and the reviews passed over that once already. The page says it whole, so its words take the place
  // of the statement.
  const besideLimit = (line: SemanticEvidenceLine) => unstated.filter(condition => !condition.found && lineOf.get(condition.line)!.block === line.block);
  const limited = decision.units.filter(unit => !unit.fault && unit.lines.some(line => besideLimit(line)
    .some(condition => condition.line === line.id || restricted(condition.id).some(request => request.lines.includes(line.id)))));
  const quotable = new Set(limited.map(unit => procedures.of(unit)).filter(procedure => procedure !== undefined && !damaged.has(procedure)));
  const quoted = new Set([...limited, ...decision.units.filter(unit => !unit.fault && quotable.has(procedures.of(unit)))]
    .filter(unit => procedures.of(unit) === undefined || quotable.has(procedures.of(unit))).map(unit => unit.id));
  const asked = semanticWords(input.question);
  const setIn = indents(input.answer, blocks, decision.units);
  const tied = new Set([...reading.requests.flatMap(request => request.lines), ...reading.conditions.map(condition => condition.line)]);
  // No page can say that it is still up to date, so no such sentence is printed. Where the player wants no spoilers, only what the reading
  // tied to the question is.
  const showable = (line: SemanticEvidenceLine) => !decision.disputedPages.has(line.source) && (!review.requestLinesOnly || tied.has(line.id)) && !gamingAnswerClaimsVerifiedCurrentness(line.text);
  const sidesOf = (group: readonly string[]) => inventory.lines.filter(line => group.includes(line.id));
  // A side is given like any other words of a page: from the start of its paragraph, and with what that paragraph restricts it to.
  const sideText = (side: SemanticEvidenceLine) => showable(side) ? printLines(inventory.lines, [side.id, ...reading.conditions.map(condition => condition.line).filter(id => lineOf.get(id)!.block === side.block)], showable)?.[0].text : undefined;
  const reportable = (group: readonly string[]) => sidesOf(group).every(line => sideText(line) !== undefined);
  const without = (out: Iterable<string>) => withDependents(decision.units, out, names, [...names].filter(([, name]) => holdsWordSequence(asked, semanticWords(name))).map(([id]) => id), procedures, setIn);
  const told = (id: string) => decision.units.some(unit => !gone.has(unit.id) && unit.lines.some(line => line.id === id));
  let gone = without(decision.units.filter(unit => unit.fault || quoted.has(unit.id) || !setIn.has(unit.id)).map(unit => unit.id));
  // An answer that reported a conflict can have lost one side of it. Where the server cannot report both, the other side goes too.
  for (;;) {
    const halved = decision.disclosed.filter(group => !group.every(told) && !reportable(group)).flat();
    const more = decision.units.filter(unit => !gone.has(unit.id) && unit.lines.some(line => halved.includes(line.id)));
    if (!more.length) break;
    gone = without([...gone, ...more.map(unit => unit.id)]);
  }
  const written = blocks.flatMap(block => {
    const left = textWithout(block, decision.units.filter(unit => unit.block === block.block), gone);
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

  const answered = decision.answered.filter(part => part.units.some(id => given.some(unit => unit.id === id))).map(part => part.text);
  const conflicts = [...decision.hidden, ...decision.disclosed.filter(group => !group.every(told))].filter(reportable)
    .map(group => sidesOf(group).sort((left, right) => input.sourceLabels[left.source - 1].weight - input.sourceLabels[right.source - 1].weight));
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
  const standing = (unit: SemanticDecidedUnit) => !quoted.has(unit.id) ? unit.named.filter(line => places.has(line.block))
    : procedures.of(unit) !== undefined ? unit.lines : unit.lines.filter(line => besideLimit(line).length);
  const restoring = removed.filter(unit => !UNASKED.has(checkOf(unit) ?? '') && !elsewhere(unit)).flatMap(unit => standing(unit).filter(showable).map(line => ({ line, at: unit.block })));
  // A condition can also go with the statement that stated it.
  const lost = decision.stated.filter(condition => condition.by.some(units => !units.some(id => kept.has(id))));
  const missing = [...unstated, ...lost].filter(condition => bearsOn(condition, answered, given)).map(condition => lineOf.get(condition.line)!);
  if (!missing.every(showable)) return undefined;
  const wanted = new Set([...missing, ...restoring.map(({ line }) => line)].map(line => line.id));
  const texts = written.map(row => semanticWords(row.text));
  /** These lines as they are printed, or nothing where they are too long or too many. What the text already repeats word for word needs no second time. */
  const print = (ids: Iterable<string>) => {
    const found = printLines(inventory.lines, [...ids], showable)?.filter(({ text }) => !texts.some(words => holdsWordSequence(words, semanticWords(text))));
    return found && found.length + conflicts.length <= MAX_PRINTED ? found : undefined;
  };
  let statements = print(wanted);
  if (!statements) return undefined;
  // A statement that went without a fault of its own is upheld like any other. The page says the same by itself, as far as there is room:
  // all the steps of a procedure or none of them, and none where one has a fault.
  for (const unit of removed) {
    const procedure = procedures.of(unit);
    const together = procedure === undefined ? [unit] : decision.units.filter(other => procedures.of(other) === procedure);
    const lines = unit.fault || damaged.has(procedure) && procedure !== undefined ? [] : together.flatMap(other => other.lines.map(line => ({ line, at: other.block })));
    const more = lines.length && lines.every(({ line }) => showable(line)) ? print([...wanted, ...lines.map(({ line }) => line.id)]) : undefined;
    if (!more) continue;
    statements = more;
    for (const row of lines) { wanted.add(row.line.id); restoring.push(row); }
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
    ...conflicts.map(lines => ({ at: replaced.find(unit => rests(unit, lines))?.block ?? (besideOf(lines) || Infinity), rows: printConflict(lines.map(line => ({ source: line.source, text: sideText(line)! })), input.sourceLabels) }))];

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
function printConflict(lines: ReadonlyArray<{ source: number; text: string }>, labels: DeliveryInput['sourceLabels']): Statement[] {
  const onePage = lines.every(line => line.source === lines[0].source);
  return lines.map(({ source, text }, index) => {
    const { name, official } = labels[source - 1];
    const page = onePage ? index ? 'It also' : 'It' : (official ? 'The ' : index ? 'Another ' : 'A ') + name;
    return { citations: [source], text: (index ? '' : (onePage ? PAGE_DISAGREES : SOURCES_DISAGREE) + ' ') + page + ' states: ' + text };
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
