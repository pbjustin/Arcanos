import { gamingJudgeGenerationContext, gamingJudgeSpanChoices } from './gamingJudgeEvidence.js';
import { formatStoredGamingEvidence, type GamingStoredEvidenceCandidate, type GamingStoredEvidenceChunk, type GamingStoredEvidenceLimits,
  type GamingStoredKnowledgeContext, type GamingStoredKnowledgeInput } from './gamingStoredEvidenceCore.js';

const isGamingProofRow = (candidate: GamingStoredEvidenceCandidate) => candidate.evidence.recordId.endsWith(':verification')
  || candidate.source.clearSourceAssessment?.sourceRole === 'currentness_index'
  || candidate.source.freshnessMetadata?.currentness === 'current_index';

/** Records of equal rank are taken from the top of their pages, one page after the other. */
const comparePagePosition = (left: GamingStoredEvidenceChunk, right: GamingStoredEvidenceChunk) => (left.ordinal ?? 0) - (right.ordinal ?? 0)
  || (left.recordId < right.recordId ? -1 : left.recordId > right.recordId ? 1 : 0);

/** The first selection works with the whole context limit. The last one, before
 * generation, has less: the qualification text and a dated notice for each
 * selected source come off, under 1,000 characters for three guides. It can
 * only choose among the records the first one kept, so the first one seats the
 * required guides in a little less room. A larger reserve would cost a required
 * guide its best record where the last selection still had the room for it. */
export const FINAL_SELECTION_RESERVE_CHARS = 1_000;

/**
 * Semantic-lane selection. Word overlap only orders the records it receives.
 * It refuses none, but the limits below leave the lowest ranks out. Each
 * required source is seated with its best readable record first.
 * The rest is filled by rank with passages that fit whole within the unchanged
 * chunk, source and context limits and that the reviewer can be shown with an
 * intact witness. Records are chosen by their shortest complete witness. The
 * room that is left then widens them, in rank order, to their neighbouring
 * qualifications and list introductions, so widening never displaces a record.
 * `reserve` is room that a later pass will not have. Required sources are
 * seated outside it where possible, so that the later pass can keep each one.
 */
export function selectGamingSemanticEvidence(pool: readonly GamingStoredEvidenceCandidate[], input: Pick<GamingStoredKnowledgeInput,
  'maxContextChars' | 'sourceIndexOffset' | 'spoilerMode' | 'signal'>,
  limits: GamingStoredEvidenceLimits, requiredSourceIds: readonly string[], reserve = 0): GamingStoredEvidenceCandidate[] {
  const limit = Math.min(8, limits.maxChunks);
  const budget = Math.max(0, Math.min(limits.maxContextChars, input.maxContextChars ?? limits.maxContextChars));
  const readable = pool.filter(candidate => isGamingProofRow(candidate) || candidate.evidence.judgeSpan !== null);
  const choices = ({ evidence }: GamingStoredEvidenceCandidate) => evidence.judgeSpan ? gamingJudgeSpanChoices(evidence.judgeSpan) : [];
  const ranked = readable.map(candidate => {
    const shortest = choices(candidate).at(-1);
    return shortest ? { ...candidate, evidence: { ...candidate.evidence, judgeSpan: shortest } } : candidate;
  }).sort((left, right) => right.evidence.combinedScore - left.evidence.combinedScore || comparePagePosition(left.evidence, right.evidence));
  const fits = (selection: readonly GamingStoredEvidenceCandidate[], room = budget) => {
    if (selection.length > limit || new Set(selection.map(item => item.source.url)).size > limits.maxSources) return false;
    const formatted = formatStoredGamingEvidence(selection, { ...input, maxContextChars: room }, limits);
    return formatted.evidence?.length === selection.length
      && (selection.every(isGamingProofRow) || gamingJudgeGenerationContext(formatted, room) !== undefined);
  };
  // One long guide must not use up the room of another required one: seat the
  // best record of each. Where those do not fit together, the longest seat goes
  // to that source's next shorter record. A record that cannot be shown on its
  // own takes no seat, and a required source without one leaves nothing to select.
  // The seats aim for the room outside the reserve. Where even the shortest do
  // not fit there, the whole budget decides.
  const seats = [...new Set(requiredSourceIds)].map(id => ranked.filter(candidate => candidate.source.sourceId === id && fits([candidate])));
  if (seats.some(records => !records.length)) return [];
  const length = ({ evidence }: GamingStoredEvidenceCandidate) => Math.max(evidence.text.length, evidence.judgeSpan?.text.length ?? 0);
  const seated = () => seats.map(records => records[0]);
  const reserved = budget - Math.min(reserve, Math.floor(budget * 2 / 5));
  while (seats.length && !fits(seated(), reserved)) {
    const next = seats.map((records, seat) => ({ seat, size: length(records[0]), shorter: records
      .filter(record => length(record) < length(records[0])).sort((left, right) => length(right) - length(left)) }))
      .filter(option => option.shorter.length).sort((left, right) => right.size - left.size)[0];
    if (!next) {
      if (!fits(seated())) return [];
      break;
    }
    seats[next.seat] = next.shorter;
  }
  // Source numbers follow rank, whatever order the guides were supplied in.
  const selected = ranked.filter(candidate => seats.some(records => records[0] === candidate));
  for (const candidate of ranked) {
    input.signal?.throwIfAborted();
    if (selected.length >= limit) break;
    if (!selected.includes(candidate) && fits([...selected, candidate])) selected.push(candidate);
  }
  for (const candidate of ranked.filter(item => selected.includes(item))) {
    const index = selected.indexOf(candidate);
    for (const judgeSpan of choices(candidate).slice(0, -1)) {
      const widened = selected.map((item, i) => i === index ? { ...candidate, evidence: { ...candidate.evidence, judgeSpan } } : item);
      if (!fits(widened)) continue;
      selected[index] = widened[index];
      break;
    }
  }
  return withUnshownRecords(selected, pool);
}

/** Leaves with each source what its page holds beside the records that were chosen. A later selection adds what it leaves out itself. */
function withUnshownRecords(selected: readonly GamingStoredEvidenceCandidate[], pool: readonly GamingStoredEvidenceCandidate[]): GamingStoredEvidenceCandidate[] {
  const chosen = new Set(selected.map(({ evidence }) => evidence.recordId));
  const rest = new Map<string, Map<number, string>>();
  for (const candidate of pool) {
    const { evidence, source } = candidate;
    if (chosen.has(evidence.recordId) || isGamingProofRow(candidate)) continue;
    const records = rest.get(source.sourceId) ?? new Map(source.unshown?.map(({ ordinal, text }) => [ordinal, text]));
    rest.set(source.sourceId, records.set(evidence.ordinal ?? 0, evidence.text));
  }
  return selected.map(candidate => {
    const records = isGamingProofRow(candidate) ? undefined : rest.get(candidate.source.sourceId);
    return !records ? candidate : { ...candidate, source: { ...candidate.source,
      unshown: [...records].map(([ordinal, text]) => ({ ordinal, text })).sort((left, right) => left.ordinal - right.ordinal) } };
  });
}

/** The direct route's counterpart. Live and stored passages arrive ranked there. Keep the ones that both readings can
 * be shown whole, within the same limits and in the order of their sources. Nothing is returned when all of them
 * already fit, or when none can be shown. */
export function selectGamingReviewableEvidence(knowledge: GamingStoredKnowledgeContext, input: Pick<GamingStoredKnowledgeInput, 'spoilerMode' | 'signal'>,
  limits: GamingStoredEvidenceLimits, requiredSourceIds: readonly string[]): GamingStoredKnowledgeContext | undefined {
  if (gamingJudgeGenerationContext(knowledge, limits.maxContextChars) !== undefined) return;
  const pool = (knowledge.evidence ?? []).flatMap(evidence => {
    const source = knowledge.sources.find(item => item.sourceId === evidence.sourceId && item.url === evidence.publicUrl);
    return source ? [{ evidence, source }] : [];
  });
  const same = (left: GamingStoredEvidenceChunk, right: GamingStoredEvidenceChunk) => left.recordId === right.recordId && left.sourceId === right.sourceId;
  const selected = selectGamingSemanticEvidence(pool, input, limits, requiredSourceIds);
  const ordered = pool.flatMap(candidate => selected.filter(item => same(item.evidence, candidate.evidence)).slice(0, 1));
  const compact = formatStoredGamingEvidence(ordered, { spoilerMode: input.spoilerMode }, limits);
  return compact.evidence?.length ? { ...knowledge, ...compact } : undefined;
}
