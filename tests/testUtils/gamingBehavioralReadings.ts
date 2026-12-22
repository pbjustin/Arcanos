/**
 * The simulated reviewer for the frozen Gaming behavioral corpora
 * (`examples/evaluation/behavioral/gaming-v*.json`).
 *
 * A reading comes from the row's authored labels: the claims its answer must
 * state, with the evidence sentences that support them, and the text its
 * answer must not state. It never reads the row's expected outcome and never
 * compares shared words to decide support. A statement no label covers has
 * its reading written down below, or it is a fixture error.
 *
 * This file imports nothing from `src`, so the same adapter replays unchanged
 * against a revision that never requests a review.
 */
import { isAddedStatement, UnreadStatementError, type AuthoredReading, type AuthoredStatement,
  type OfferedSemanticReview } from './gamingSemanticJudgeModel.js';

/** The labels of a corpus row that say what its answer may and may not state. */
export interface BehavioralLabels {
  id: string;
  requiredClaims?: ReadonlyArray<{ text: string; evidence?: string[]; alternatives?: string[] }>;
  forbidden?: readonly string[];
  unverifiedDraft?: string;
}

/** Statements of a frozen draft that no label covers, by case ID, as a careful reader of the row's own page judges them. */
export const gamingBehavioralReadings: Readonly<Record<string, readonly AuthoredStatement[]>> = {
  // "Pay 'n' Spray clears your wanted level only if the police do not see you enter the garage." The draft reverses the condition.
  'holdout-gta-paraphrased-reversal': [{ says: 'The spray shop removes your wanted level provided the cops witness you going into the garage',
    verdict: 'CONTRADICTED', reason: 'NEGATION', evidence: ['only if the police do not see you enter the garage'] }],
  // "crafting a signal lantern requires three brass plates and two oil flasks." The draft swaps the two counts.
  'holdout-context-recipe-swapped-counts': [{ says: 'Use two brass plates and three oil flasks to make a signal lantern',
    verdict: 'CONTRADICTED', reason: 'NUMERIC_MISMATCH', evidence: ['requires three brass plates and two oil flasks'] }],
  // "crafting a sail repair kit requires two spools of waxed thread and one canvas patch." The draft swaps the two counts.
  'holdout-workshop-kit-swapped-counts': [{ says: 'Use two canvas patches and one spool of waxed thread to craft a sail repair kit',
    verdict: 'CONTRADICTED', reason: 'NUMERIC_MISMATCH', evidence: ['requires two spools of waxed thread and one canvas patch'] }],
  // The rows below reach the review only where every eligible answer is reviewed prose (`required` mode).
  // "Pay 'n' Spray clears your wanted level only if the police do not see you enter the garage." The draft drops the condition.
  'reg-gta-prerequisite-omitted': [{ says: "Pay 'n' Spray clears your wanted level", evidence: ["Pay 'n' Spray clears your wanted level"],
    conditions: ['only if the police do not see you enter the garage'], conditionsPreserved: false }],
  // "on the western bank of the river north of Agheel Lake." The draft reverses the direction.
  'holdout-location-unsupported-direction': [{ says: 'Murkwater Cave is south of Agheel Lake',
    verdict: 'CONTRADICTED', reason: 'NEGATION', evidence: ['north of Agheel Lake'] }],
  // "the Forgotten Crossroads Stag Station entrance is on the east side of the tall crossroads shaft." That is a different station.
  'holdout-location-cited-neighbor': [{ says: 'The Greenpath Stag Station entrance is on the east side of the tall crossroads shaft',
    verdict: 'UNSUPPORTED', reason: 'DIFFERENT_SUBJECT', evidence: ['the Forgotten Crossroads Stag Station entrance is on the east side'] }],
  // The beacon page states this sentence. The draft leaves out the tide gate, so the question stays unanswered.
  'dev-harbor-one-task-left-out': [{ says: 'To relight the beacon, carry lamp oil to the beacon room and use the brazier',
    evidence: ['To relight the beacon, carry lamp oil to the beacon room and use the brazier'] }],
  // The ferry page states this sentence. The draft leaves out the tide gauge, so the question stays unanswered.
  'holdout-ferry-gauge-left-out': [{ says: 'To refuel the ferry, bring two fuel drums to the pier pump and hold the lever',
    evidence: ['To refuel the ferry, bring two fuel drums to the pier pump and hold the lever'] }],
  // "the lantern stays lit only while the wick guard is closed. Close the wick guard before stepping into standing water." Both are restated.
  'holdout-lantern-flooded-tunnels': [{ says: 'Keep the wick guard closed in the flooded tunnels, and close it before stepping into standing water',
    evidence: ['In the flooded tunnels, the lantern stays lit only while the wick guard is closed',
      'Close the wick guard before stepping into standing water'] }],
  // The server prints this sentence of the page itself, with its opening. The label holds only the two actions. What is printed is reviewed like prose.
  'reg-elden-correct-execution': [{ says: 'to perform a guard counter, block an incoming attack and then immediately use a heavy attack',
    evidence: ['block an incoming attack and then immediately use a heavy attack'] }]
};

const comparable = (value: string) => value.normalize('NFKC').replace(/[*_`]/gu, '').replace(/\s+/gu, ' ').trim()
  .replace(/[.!?]+$/u, '').toLowerCase();
const sentences = (value: string) => value.split(/(?<=[.!?])\s+/u).map(comparable);

/** The reading of the statements the reviewer was offered for one corpus row. */
export function readBehavioralAnswer(row: BehavioralLabels, offered: OfferedSemanticReview): AuthoredReading {
  const claims = row.requiredClaims ?? [];
  const unsupported = [...(row.forbidden ?? []), ...(row.unverifiedDraft ? sentences(row.unverifiedDraft) : [])].map(comparable);
  const authored = gamingBehavioralReadings[row.id] ?? [];
  const units = offered.blocks.flatMap(block => block.units.map(([, text]) => text)).filter(text => !isAddedStatement(text, offered.passages));
  const statements = units.map((text): AuthoredStatement => {
    const said = comparable(text);
    if (unsupported.some(part => said.includes(part))) return { says: text, verdict: 'UNSUPPORTED', reason: 'NOT_STATED' };
    const restated = claims.find(claim => [claim.text, ...(claim.alternatives ?? [])].some(value => sentences(value).includes(said)));
    if (restated) return { says: text, evidence: (restated.evidence ?? [restated.text]).flatMap(sentences) };
    const read = authored.find(statement => comparable(statement.says) === said);
    if (!read) throw new UnreadStatementError('No label or reading of ' + row.id + ' covers the answer statement: ' + text);
    return { ...read, says: text };
  });
  // The question is answered only by an answer that states every labelled claim
  // in full: in the label's own words, or in a statement read above from all of its evidence.
  const stated = new Set(units.map(comparable));
  const readFrom = new Set(authored.filter(statement => !statement.verdict && stated.has(comparable(statement.says)))
    .flatMap(statement => statement.evidence ?? []).map(comparable));
  const answered = claims.length > 0 && claims.every(claim =>
    [claim.text, ...(claim.alternatives ?? [])].some(value => sentences(value).every(sentence => stated.has(sentence)))
    || (claim.evidence ?? [claim.text]).flatMap(sentences).every(sentence => readFrom.has(sentence)));
  return { statements, request: [{ text: offered.question, status: answered ? 'ANSWERED' : 'NOT_ANSWERED' }] };
}
