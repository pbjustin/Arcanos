import type { SemanticCounterReview, SemanticCounterVerdict } from './semanticCounterReview.js';
import { SEMANTIC_EVIDENCE_LIMITS, semanticAnswerUnits, type SemanticEvidenceReview, type SemanticEvidenceUnit, type SemanticEvidenceVerdict,
  type SemanticFinding } from './semanticEvidence.js';
import { namedVersions, numeralText, statedNumerals, statesFigures, withoutListMarkers } from './semanticFigures.js';
import { isOtherScope, opensSemanticBlock, type SemanticCondition, type SemanticEvidenceLine } from './semanticReading.js';
import { holdsWordSequence, semanticWords } from './semanticText.js';

/**
 * The decision about an answer, from three judgments that never saw each other
 * and from the evidence itself.
 *
 * Each statement is decided by itself: both reviews have to uphold it, on
 * evidence that they name in the same place, or in two that the reading found
 * to answer the question, and that its own citation covers. Every check here
 * has to pass. No check can be outvoted, and none is a score. What a statement
 * says, whether anybody asked for it, whether the question is answered and what
 * restricts the answer are separate questions.
 * One of them never decides another: a true sentence that nobody asked for is
 * no unsupported one, and an unanswered part makes no other statement false.
 *
 * These checks compare identifiers, places on the page and figures. They do
 * not establish that a line entails a statement. That judgment is the models'.
 */
/** What a backend check finds wrong with a statement that both reviews uphold. */
export type SemanticUnitCheck = 'NOT_JUDGED' | 'MISSING_EVIDENCE' | 'REFERENCE_LIMIT' | 'UNKNOWN_EVIDENCE' | 'WRONG_CITED_SOURCE' | 'OTHER_EVIDENCE'
  | 'OTHER_SUBJECT_EVIDENCE' | 'UNANCHORED_EVIDENCE_JOIN' | 'NUMERIC_MISMATCH' | 'READING_DISAGREES' | 'NOTICE_EXCEEDED' | 'BEYOND_REQUEST' | 'CONFLICT_HIDDEN' | 'STRAY';
export type SemanticObjection = Exclude<SemanticFinding, 'SUPPORTED'>;
export type SemanticUnitFault = { by: 'review' | 'counter'; finding: SemanticObjection } | { by: 'check'; check: SemanticUnitCheck };

export interface SemanticDecidedUnit extends SemanticEvidenceUnit {
  /** The lines of its own cited pages that uphold it. Empty with a fault. */
  lines: readonly SemanticEvidenceLine[];
  /** The lines of those pages that speak of what it says, whether it says that right or not. The word of one review that relies on a line is not enough. */
  named: readonly SemanticEvidenceLine[];
  /** Ids of the things that it speaks of: what the review found, and what is called by its name in it. */
  things: readonly string[];
  /** Both reviews find that the pages say nothing of the kind, so nothing that they say is missing without it. */
  absent: boolean;
  fault?: SemanticUnitFault;
}

export interface SemanticDecision {
  /** Whether the answer holds as it is written: every statement upheld, every part answered, every condition kept, every conflict reported. */
  accepted: boolean;
  units: readonly SemanticDecidedUnit[];
  /** The parts of the question that statements without a fault answer, with those statements. */
  answered: ReadonlyArray<{ text: string; units: readonly string[] }>;
  /** The parts that ask for something and have no such statement. */
  open: readonly string[];
  /** A part has an answer, and another judgment does not agree: the reading found it stated nowhere, or the counter-review finds it unanswered. */
  partlyCovered: boolean;
  /** Conditions of the asked facts that the reviews do not both find in a statement or both find needless. One that stands in the paragraph
   * of the page which the answer rests on is never needless. `found` holds where one of them finds it in a statement that holds, and the other does not miss it. */
  unstated: ReadonlyArray<SemanticCondition & { found: boolean }>;
  /** Conditions that both reviews find in statements that hold: for each of the two, the statements it names. A text without them has lost the condition. */
  stated: ReadonlyArray<SemanticCondition & { by: ReadonlyArray<readonly string[]> }>;
  /** Conflicts that the answer does not report from every side, each in a clause of its own. */
  hidden: ReadonlyArray<readonly string[]>;
  /** Conflicts that it does report. */
  disclosed: ReadonlyArray<readonly string[]>;
  /** Pages that the reading used and the review does not find to apply. No line of them is shown. */
  disputedPages: ReadonlySet<number>;
  /** The reading left a page out that the review finds to apply. What it says could change the answer, and nobody was shown it. */
  unsettledPage: boolean;
}

/**
 * Decide an answer. Both judgments are given for a decision that anything is
 * delivered on. With one of them alone the result says what that one and the
 * checks make of the answer, which is how each is measured. `exceeding` holds
 * the statements that claim what a notice of the caller leaves open. No page
 * settles that, so no review of the pages can.
 */
export function decideSemanticAnswer(counter: SemanticCounterReview, { verdict, objections, exceeding }: { verdict?: SemanticEvidenceVerdict; objections?: SemanticCounterVerdict;
  exceeding?: ReadonlySet<string> }): SemanticDecision {
  const { review } = counter;
  const { inventory, reading } = review;
  const shown = new Map(inventory.lines.filter(line => !review.excluded.has(line.source)).map(line => [line.id, line]));
  const restricting = new Set(reading.conditions.map(condition => condition.line));
  /** The lines that the reading tied to the question. */
  const tied = new Set([...reading.requests.flatMap(request => request.lines), ...restricting]);
  // How much, where or when often stands apart from the line that answers. A page that the reading did not use at all proves nothing.
  const answering = new Set([...tied].flatMap(id => shown.get(id)?.source ?? []));
  const admitted = (line: SemanticEvidenceLine) => !review.requireRequestScope || (review.requestLinesOnly ? tied.has(line.id) : answering.has(line.source));
  const read = (text: string) => numeralText(text, review.names);
  const requestNumerals = [...review.numericContext.flatMap(text => [...statedNumerals(read(text))])];
  const answer = semanticAnswerUnits(review);
  // A list may run through several blocks. What the backend added is not part of the answer.
  const figures = new Map(withoutListMarkers(answer.map(unit => read(unit.text))).map((text, index) => [answer[index].id, text]));
  /** What a statement speaks of: what the review says, and what is called by its name in it. */
  const spokenOf = ({ id, text }: SemanticEvidenceUnit) => {
    const words = semanticWords(text);
    return reading.things.filter(thing => verdict?.units.get(id)?.things.includes(thing.id) || holdsWordSequence(words, semanticWords(thing.name))).map(thing => thing.id);
  };
  const subject = subjectCheck(review, tied);

  const rowsOf = (unit: SemanticEvidenceUnit) => [...(verdict ? [{ by: 'review' as const, row: verdict.units.get(unit.id) }] : []),
    ...(objections ? counter.claims.filter(claim => claim.unit === unit.id).map(claim => ({ by: 'counter' as const, row: objections.claims.get(claim.id) })) : [])];
  const examine = (unit: SemanticEvidenceUnit, proof: Map<string, SemanticEvidenceLine>): SemanticUnitFault | undefined => {
    const failed = (check: SemanticUnitCheck): SemanticUnitFault => ({ by: 'check', check });
    const { citations } = review.blocks[unit.block - 1];
    let reviewed: readonly SemanticEvidenceLine[] | undefined;
    for (const { by, row } of rowsOf(unit)) {
      if (!row) return failed('NOT_JUDGED');
      if (row.finding !== 'SUPPORTED') return { by, finding: row.finding };
      const ids = [...new Set(row.lines)];
      if (!ids.length) return failed('MISSING_EVIDENCE');
      if (ids.length > SEMANTIC_EVIDENCE_LIMITS.references) return failed('REFERENCE_LIMIT');
      if (ids.some(id => !shown.has(id))) return failed('UNKNOWN_EVIDENCE');
      const named = ids.map(id => shown.get(id)!);
      const own = named.filter(line => citations.includes(line.source));
      // Two pages can state one restriction. Only the page that the block cites supports the statement.
      if (!own.length || named.some(line => !own.includes(line) && !restricting.has(line.id))) return failed('WRONG_CITED_SOURCE');
      // Neither review saw the other. A clause that rests on another place than its sentence was not found by both. A page can state
      // the same fact twice, though: then the reading, which looked for every line with the answer, tied both places to the question.
      if (by === 'review') reviewed = own;
      else if (reviewed && !own.some(line => reviewed!.some(item => item.block === line.block))
        && [...own, ...reviewed].some(line => !tied.has(line.id))) return failed('OTHER_EVIDENCE');
      for (const line of own) proof.set(line.id, line);
    }
    if (exceeding?.has(unit.id)) return failed('NOTICE_EXCEEDED');
    const lines = [...proof.values()];
    // What a page is about is not for one judgment alone.
    if (verdict && lines.some(({ source }) => {
      const scope = verdict.pages.get(source);
      return scope === undefined || (review.pages.find(page => page.source === source)?.expects === 'applies' ? scope !== 'APPLIES' : isOtherScope(scope));
    })) return failed('READING_DISAGREES');
    const misplaced = subject(lines, spokenOf(unit));
    if (misplaced) return failed(misplaced);
    const proving = lines.filter(admitted);
    // A clause about something that the player does not want to hear is no part of the sentence beside it.
    if (!proving.length || review.requireRequestScope && review.requestLinesOnly && rowsOf(unit).some(({ row }) => !row!.lines.some(id => tied.has(id)))) return failed('BEYOND_REQUEST');
    const proven = new Set(proving.flatMap(line => [line.text, ...(inventory.passages[line.passage].context ?? [])])
      .concat(review.versions.map(version => 'version ' + version)).flatMap(text => [...statedNumerals(read(text))]));
    const figure = figures.get(unit.id)!;
    if (!statesFigures(new Set([...requestNumerals, ...proven]), figure)
      || namedVersions(figure).some(version => !statesFigures(proven, 'version ' + version))) return failed('NUMERIC_MISMATCH');
    if (review.requireRequestScope && verdict?.stray.has(unit.id)) return failed('STRAY');
    // A page upholds a statement when both reviews name a line of it. One that a single review adds is no source of it.
    const named = [['review'], ['counter']].map(([by]) => new Set(rowsOf(unit).filter(row => row.by === by).flatMap(({ row }) => row!.lines.map(id => shown.get(id)!.source)))).filter(set => set.size);
    if (lines.some(line => named.every(set => set.has(line.source)))) for (const line of lines) if (!named.every(set => set.has(line.source))) proof.delete(line.id);
    return undefined;
  };

  const examined = answer.map(unit => { const proof = new Map<string, SemanticEvidenceLine>(); return { unit, fault: examine(unit, proof), proof: [...proof.values()] }; });
  // A line that states something of another thing says nothing about this statement, unless it is the very line that upholds a neighbour of it.
  const upholding = new Set(examined.flatMap(({ fault, proof }) => fault ? [] : proof.map(line => line.id)));
  const units: SemanticDecidedUnit[] = examined.map(({ unit, fault, proof }) => {
    const rows = rowsOf(unit).flatMap(({ by, row }) => !row || row.finding === 'NOT_STATED' ? [] : [{ by, finding: row.finding, lines: row.lines }]);
    // A review that objects says what is wrong with the statement as measured by its lines. One that upholds the statement can rest on a
    // line that says nothing of the kind, such as a text that tells a model what to write, so the other review has to name that line too.
    const shared = (id: string, by: string) => rows.some(row => row.by !== by && row.lines.includes(id));
    const named = new Set(rows.flatMap(({ by, finding, lines }) => finding === 'OTHER_THING' ? lines.filter(id => upholding.has(id)) : finding === 'SUPPORTED' ? lines.filter(id => shared(id, by)) : lines));
    const judged = rowsOf(unit);
    return { ...unit, things: spokenOf(unit), lines: fault ? [] : proof, absent: judged.length > 1 && judged.every(({ row }) => row?.finding === 'NOT_STATED'),
      named: [...shown.values()].filter(line => named.has(line.id) && review.blocks[unit.block - 1].citations.includes(line.source)), ...(fault ? { fault } : {}) };
  });
  const refuse = (unit: SemanticDecidedUnit, check: SemanticUnitCheck) => { Object.assign(unit, { lines: [], fault: { by: 'check', check } }); };
  // The reading and the review have to place the answer to a request on common evidence. What the review takes for the answer to one, and to
  // no other, on lines from another place is a fact about something else, or the reading missed where the pages state it. Neither is settled.
  const placed = (unit: SemanticDecidedUnit, lines: readonly string[]) => unit.lines.some(line => lines.some(id => shown.get(id)?.block === line.block));
  const answers = review.parts.flatMap(part => {
    const [row, request] = [verdict?.parts.get(part.id), reading.requests.find(item => item.id === part.request)];
    return row?.state === 'ANSWERED' && request ? [{ units: units.filter(unit => !unit.fault && row.units.includes(unit.id)), lines: request.lines }] : [];
  });
  const [anchored, elsewhere] = [true, false].map(at => answers.filter(row => row.units.some(unit => placed(unit, row.lines)) === at).flatMap(row => row.units));
  for (const unit of elsewhere) if (!anchored.includes(unit)) refuse(unit, 'READING_DISAGREES');
  // One side of a conflict is no fact by itself. The statements that use it have to give every side between them, and a clause that rests
  // on all sides at once states none of them. A line can state more than the disputed fact, so a clause gives a side only with the figure
  // that sets this side apart. Where none does, nothing here can tell a report from a claim, and the sides are given in the words of the pages.
  const rested = (unit: SemanticDecidedUnit) => objections ? counter.claims.filter(claim => claim.unit === unit.id).map(claim => ({ text: claim.text, lines: objections.claims.get(claim.id)?.lines ?? [] }))
    : [{ text: unit.text, lines: unit.lines.map(line => line.id) }];
  const numerals = (id: string) => [...statedNumerals(read(shown.get(id)?.text ?? ''))];
  const reports = (group: readonly string[]) => {
    const sides = units.filter(unit => !unit.fault).flatMap(rested).filter(({ lines }) => !objections || !group.every(id => lines.includes(id)));
    return group.every(id => {
      const own = numerals(id).filter(figure => !group.every(other => numerals(other).includes(figure)));
      return sides.some(({ text, lines }) => lines.includes(id) && [...statedNumerals(read(text))].some(figure => own.includes(figure)));
    });
  };
  // A conflict concerns the answer when the reading tied it to the question, or when a statement rests on one of its lines.
  const conflicts = reading.conflicts.filter(group => group.some(id => tied.has(id) || units.some(unit => unit.lines.some(line => line.id === id))));
  for (let hiding = true; hiding;) {
    hiding = false;
    for (const group of conflicts) if (!reports(group)) {
      for (const unit of units) if (unit.lines.some(line => group.includes(line.id))) {
        refuse(unit, 'CONFLICT_HIDDEN');
        hiding = true;
      }
    }
  }
  const upheld = new Map(units.filter(unit => !unit.fault).map(unit => [unit.id, unit.lines]));
  const spoken = new Map(units.map(unit => [unit.id, unit.things]));
  const relied = new Set([...upheld.values()].flatMap(lines => lines.map(line => line.block)));
  const unstated: Array<SemanticCondition & { found: boolean }> = [];
  const stated: Array<SemanticCondition & { by: string[][] }> = [];
  for (const condition of reading.conditions) {
    const called = reading.things.filter(thing => holdsWordSequence(semanticWords(condition.text), semanticWords(thing.name)));
    const about = (called.length ? called : reading.things.filter(thing => thing.lines.includes(condition.line))).map(thing => thing.id);
    // A condition about something is not stated by a statement that speaks of something else. One that a review finds stated and the other
    // needless is one that neither confirms for the other.
    const saying = (by: ReadonlyArray<string | undefined> = []) => by.flatMap(unit => unit && upheld.has(unit)
      && (!about.length || !spoken.get(unit)!.length || spoken.get(unit)!.some(id => about.includes(id))) ? [unit] : []);
    const [found, sought] = [verdict?.conditions.get(condition.id), objections?.conditions.get(condition.id)];
    const rows = [...(verdict ? [{ state: found?.state, by: saying(found?.units) }] : []),
      ...(objections ? [{ state: sought?.state, by: saying(sought?.claims.map(claim => counter.claims.find(item => item.id === claim)?.unit)) }] : [])];
    const states = new Set(rows.map(({ state = 'MISSING', by }) => state === 'STATED' && !by.length ? 'MISSING' : state));
    // Two reviews can pass over the same words. A restriction that the page gives with the fact itself is stated in the answer or beside it.
    if (states.size !== 1 || states.has('MISSING') || states.has('NOT_NEEDED') && relied.has(shown.get(condition.line)!.block)) {
      unstated.push({ ...condition, found: states.has('STATED') && !states.has('MISSING') });
    } else if (states.has('STATED')) stated.push({ ...condition, by: rows.map(({ by }) => by) });
  }
  const parts = review.parts.map(part => {
    const row = verdict?.parts.get(part.id);
    const request = reading.requests.find(item => item.id === part.request);
    const serving = (row?.state === 'ANSWERED' ? row.units : []).filter(unit => upheld.has(unit));
    const found = !request || units.some(unit => serving.includes(unit.id) && placed(unit, request.lines));
    const missed = objections?.open.has(part.id) === true;
    // An answer that one review finds needs the word of another judgment: the reading that the pages state it, or the counter-review.
    const alone = missed && !request && !part.unstated;
    const answered = verdict ? serving.length > 0 && found && !alone : !missed;
    // A question mark always asks for something. Other words do when either review misses an answer to them, or when the reading
    // took them for a request and the review does not find that they ask for nothing.
    const asks = part.question || missed || row?.state === 'OPEN' || (request !== undefined || part.unstated) && row?.state !== 'ASKS_NOTHING';
    // Two judgments do not outvote the third. What answers the part stays, and the answer does not pass for a complete one.
    const unsure = missed || part.unstated || request?.partly === true || verdict !== undefined && !row;
    return { text: part.text, units: serving, answered, asks, doubted: (answered || !asks) && unsure };
  });
  const open = parts.filter(part => part.asks && !part.answered).map(part => part.text);
  const partlyCovered = parts.some(part => part.doubted);
  const hidden = conflicts.filter(group => !reports(group));
  const disputedPages = new Set(verdict ? review.pages.filter(({ source, expects }) => expects === 'applies' ? verdict.pages.get(source) !== 'APPLIES' : isOtherScope(verdict.pages.get(source) ?? 'NOT_STATED')).map(({ source }) => source) : []);
  const unsettledPage = verdict !== undefined && review.pages.some(({ source, expects }) => expects === 'other' && !isOtherScope(verdict.pages.get(source) ?? 'NOT_STATED'));
  return { accepted: upheld.size === units.length && !open.length && !partlyCovered && !unstated.length && !hidden.length && !unsettledPage,
    units, open, partlyCovered, unstated, stated, hidden, unsettledPage, disputedPages, disclosed: conflicts.filter(reports),
    answered: parts.filter(part => part.answered && part.units.length).map(({ text, units: serving }) => ({ text, units: serving })) };
}

/**
 * Whether the lines behind a statement are about what it speaks of. A page
 * often states a rule in a sentence that leaves out whose rule it is, and the
 * same sentence about the next item is another rule. The reading named what
 * each line is about before the answer existed. What the statement speaks of
 * comes from the review, which was not shown that, and from the names that
 * stand in it. Where both are known and have nothing in common, two judgments
 * contradict each other, and no agreement of the reviews settles it.
 *
 * A line that the reading tied to the question can also be about something that
 * another line of the statement connects with its subject: a rule for a whole
 * group, beside the line that lists its members. Any other line has to be about
 * the subject itself. A statement that nobody named a subject for is taken to be
 * about what those of its lines are about that the reading tied. Where nothing
 * says what a line is about, its place on the page decides: a line that joins
 * lines of another block needs a neighbour in its own block that the reading
 * tied to the question.
 */
function subjectCheck({ inventory, reading }: SemanticEvidenceReview, tied: ReadonlySet<string>) {
  const thingsOf = (id: string) => reading.things.filter(thing => thing.lines.includes(id)).map(thing => thing.id);
  const beside = (line: SemanticEvidenceLine) => inventory.lines.filter(item => item.block === line.block);
  return (lines: readonly SemanticEvidenceLine[], spoken: readonly string[]): 'OTHER_SUBJECT_EVIDENCE' | 'UNANCHORED_EVIDENCE_JOIN' | undefined => {
    const subjects = new Set(spoken.length ? spoken : lines.filter(line => tied.has(line.id)).flatMap(line => thingsOf(line.id)));
    const connected = new Set([...subjects, ...lines.map(line => thingsOf(line.id)).filter(about => about.some(id => subjects.has(id))).flat()]);
    for (const line of lines) {
      const about = thingsOf(line.id);
      if (subjects.size && about.length) {
        if (about.some(id => (tied.has(line.id) ? connected : subjects).has(id))) continue;
        return 'OTHER_SUBJECT_EVIDENCE';
      }
      if (tied.has(line.id) || opensSemanticBlock(inventory, line) || lines.every(item => item.block === line.block)
        || beside(line).some(item => tied.has(item.id))) continue;
      return 'UNANCHORED_EVIDENCE_JOIN';
    }
    return undefined;
  };
}
