import { gamingClearHash } from './gamingClearPolicy.js';
import { GAMING_EVIDENCE_JUDGE_VERSION, gamingEvidenceReachesAnswer, parseGamingEvidenceJudgeReply,
  type GamingEvidenceJudge, type GamingEvidenceJudgeAnswer, type GamingEvidenceJudgeOutcome,
  type GamingEvidenceJudgeRequest } from './gamingEvidenceJudgeCore.js';

/**
 * Deterministic judges and measurements for the evidence judge
 * (`gamingEvidenceJudgeCore.ts`). Continuous integration uses recorded
 * verdicts only; a real judge is measured against the same items separately,
 * with approval, before it may replace any wording rule.
 */
const field = (value: string) => value.normalize('NFKC').replace(/\s+/gu, ' ').trim().slice(0, 4_000);

/** Stable key for a recorded verdict. Whitespace is normalised; case is not. */
export function gamingEvidenceJudgeKey(item: GamingEvidenceJudgeRequest): string {
  return gamingClearHash({ version: GAMING_EVIDENCE_JUDGE_VERSION, game: field(item.game), question: field(item.question),
    part: field(item.part ?? ''), passage: field(item.passage) });
}

export interface GamingRecordedEvidenceVerdict extends GamingEvidenceJudgeRequest {
  verdict: GamingEvidenceJudgeAnswer;
  reliedSentence: string | null;
  /** Who labelled it. Hand labels are never presented as model output. */
  labelledBy: 'implementer' | 'reviewer' | 'corpus' | 'model';
}

/** Replays recorded verdicts through the same strict parser as a model reply.
 * An unrecorded item is a "no", never a guess. */
export function createRecordedGamingEvidenceJudge(recordings: readonly GamingRecordedEvidenceVerdict[]): GamingEvidenceJudge {
  const outcomes = new Map<string, GamingEvidenceJudgeOutcome>();
  for (const recording of recordings) {
    const outcome = parseGamingEvidenceJudgeReply(JSON.stringify({ verdict: recording.verdict, reliedSentence: recording.reliedSentence }),
      recording.passage);
    if (outcome.rejection) throw new Error(`Invalid recorded Gaming evidence verdict: ${outcome.rejection}.`);
    const key = gamingEvidenceJudgeKey(recording);
    const previous = outcomes.get(key);
    if (previous && (previous.verdict !== outcome.verdict || previous.reliedSentence !== outcome.reliedSentence))
      throw new Error('Conflicting recorded Gaming evidence verdicts.');
    outcomes.set(key, outcome);
  }
  return {
    id: `recorded:${gamingClearHash([...outcomes.keys()].sort())}`,
    judge: async requests => requests.map(request => outcomes.get(gamingEvidenceJudgeKey(request))
      ?? { verdict: 'no', reliedSentence: null, rejection: 'NOT_RECORDED' })
  };
}

export interface GamingEvidenceJudgeEvalItem extends GamingEvidenceJudgeRequest {
  id: string;
  expected: 'yes' | 'no';
  source: string;
}

export interface GamingEvidenceJudgeScore {
  judgeId: string;
  total: number;
  /** Expected "yes" that reached the answer step. */
  admitted: number;
  /** Expected "no" that reached the answer step: the unsafe count. */
  unsupportedAdmitted: string[];
  /** Expected "yes" that did not reach the answer step. */
  missed: string[];
  partial: number;
  rejections: Record<string, number>;
}

/** Score a judge on labelled items. Only an accepted "yes" counts as admitted. */
export async function scoreGamingEvidenceJudge(judge: GamingEvidenceJudge,
  items: readonly GamingEvidenceJudgeEvalItem[]): Promise<GamingEvidenceJudgeScore> {
  const outcomes = await judge.judge(items);
  if (outcomes.length !== items.length) throw new Error('Gaming evidence judge returned a different number of verdicts.');
  const score: GamingEvidenceJudgeScore = { judgeId: judge.id, total: items.length, admitted: 0, unsupportedAdmitted: [], missed: [],
    partial: 0, rejections: {} };
  outcomes.forEach((outcome, index) => {
    const item = items[index];
    const reaches = gamingEvidenceReachesAnswer(outcome);
    if (outcome.verdict === 'partial') score.partial += 1;
    if (outcome.rejection) score.rejections[outcome.rejection] = (score.rejections[outcome.rejection] ?? 0) + 1;
    if (item.expected === 'yes') { if (reaches) score.admitted += 1; else score.missed.push(item.id); }
    else if (reaches) score.unsupportedAdmitted.push(item.id);
  });
  return score;
}

interface FrozenCase { id: string; game: string; question: string; requiredClaims?: Array<{ evidence?: unknown }> }

/** Labelled items from the frozen behavioral corpora. Each case's required
 * evidence sentences are "yes" for its question; another case's evidence for
 * the same game is "no", unless it is also evidence for this case. These
 * questions were written or seen by the implementer: never an independent
 * holdout. */
export function buildGamingEvidenceJudgeEvalSet(corpora: ReadonlyArray<{ version: string; cases: readonly FrozenCase[] }>):
  GamingEvidenceJudgeEvalItem[] {
  const items: GamingEvidenceJudgeEvalItem[] = [];
  const seen = new Set<string>();
  const add = (item: GamingEvidenceJudgeEvalItem) => {
    const key = gamingEvidenceJudgeKey(item) + item.expected;
    if (!seen.has(key)) { seen.add(key); items.push(item); }
  };
  // A sentence that is evidence for any case asking the same question in the
  // same game is never a negative for that question, in any corpus.
  const supporting = new Map<string, Set<string>>();
  const questionKey = (entry: FrozenCase) => field(entry.game) + '\u0000' + field(entry.question);
  const evidence = (entry: FrozenCase) => [...new Set((entry.requiredClaims ?? []).flatMap(claim =>
    Array.isArray(claim.evidence) ? claim.evidence.filter((item): item is string => typeof item === 'string' && item.trim() !== '') : []))];
  // Multi-turn cases carry their questions per turn; only one-question cases are paired.
  const usable = (corpus: { cases: readonly FrozenCase[] }) =>
    corpus.cases.filter(entry => typeof entry.question === 'string' && typeof entry.game === 'string');
  for (const corpus of corpora) for (const entry of usable(corpus)) {
    const set = supporting.get(questionKey(entry)) ?? new Set<string>();
    for (const passage of evidence(entry)) set.add(field(passage));
    supporting.set(questionKey(entry), set);
  }
  for (const corpus of corpora) {
    const cases = usable(corpus);
    for (const entry of cases) {
      evidence(entry).forEach((passage, index) => add({ id: `${corpus.version}:${entry.id}:yes:${index}`, game: entry.game,
        question: entry.question, passage, expected: 'yes', source: corpus.version }));
      const own = supporting.get(questionKey(entry))!;
      for (const other of cases) {
        if (other.id === entry.id || other.game !== entry.game) continue;
        evidence(other).filter(passage => !own.has(field(passage))).forEach((passage, index) =>
          add({ id: `${corpus.version}:${entry.id}:no:${other.id}:${index}`, game: entry.game, question: entry.question,
            passage, expected: 'no', source: corpus.version }));
      }
    }
  }
  return items;
}

/** Where the wording rules and a judge disagree, for planning which rule group
 * could be removed. Delivery never reads this report. */
export async function compareGamingEvidenceJudgeWithRules(judge: GamingEvidenceJudge,
  items: ReadonlyArray<GamingEvidenceJudgeRequest & { ruleSupported: boolean }>) {
  const outcomes = await judge.judge(items);
  if (outcomes.length !== items.length) throw new Error('Gaming evidence judge returned a different number of verdicts.');
  const report = { judgeId: judge.id, total: items.length, agree: 0, ruleOnly: [] as number[], judgeOnly: [] as number[] };
  outcomes.forEach((outcome, index) => {
    const judged = gamingEvidenceReachesAnswer(outcome);
    if (judged === items[index].ruleSupported) report.agree += 1;
    else if (items[index].ruleSupported) report.ruleOnly.push(index);
    else report.judgeOnly.push(index);
  });
  return report;
}
