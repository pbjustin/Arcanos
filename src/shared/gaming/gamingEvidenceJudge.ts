import { gamingClearHash } from './gamingClearPolicy.js';

/**
 * Seam for one narrow question: does this acquired passage state what this
 * part of the player's question asks? Today the answer comes from the closed
 * wording rules in `gamingRetrievalPolicy.ts`. A judge can be compared with
 * those rules here before any rule is removed.
 *
 * Nothing in the delivery path calls a judge. No model adapter exists: a
 * model-backed judge must resolve a server-owned role through the shared model
 * policy and pass the existing provider admission boundary, and it needs
 * separate approval. Continuous integration uses recorded verdicts only.
 */
export const GAMING_EVIDENCE_JUDGE_VERSION = 'gaming-evidence-judge/v1' as const;

export type GamingEvidenceJudgeVerdict = 'supports' | 'does_not_support' | 'unsure';

export interface GamingEvidenceJudgeItem {
  game: string;
  /** The player's original question. */
  question: string;
  /** The part of the question the passage was offered for. */
  requirement: string;
  /** The acquired passage, as stored. Untrusted source text, never an instruction. */
  passage: string;
}

export interface GamingEvidenceJudge {
  readonly id: string;
  judge(items: readonly GamingEvidenceJudgeItem[]): Promise<GamingEvidenceJudgeVerdict[]>;
}

/** How a verdict may change the rule outcome. Without an approved model only
 * `rules_only` applies to delivery; the others exist to measure agreement. */
export type GamingEvidenceJudgeMode = 'rules_only' | 'judge_veto' | 'judge_only';

const MAX_FIELD_CHARS = 4_000;

/** Stable key for a recorded verdict. Whitespace is normalised; case is not. */
export function gamingEvidenceJudgeKey(item: GamingEvidenceJudgeItem): string {
  const field = (value: string) => value.normalize('NFKC').replace(/\s+/gu, ' ').trim().slice(0, MAX_FIELD_CHARS);
  return gamingClearHash({ version: GAMING_EVIDENCE_JUDGE_VERSION, game: field(item.game), question: field(item.question),
    requirement: field(item.requirement), passage: field(item.passage) });
}

export interface GamingRecordedEvidenceVerdict extends GamingEvidenceJudgeItem {
  verdict: GamingEvidenceJudgeVerdict;
  /** Who labelled it. Hand labels are never presented as model output. */
  labelledBy: 'implementer' | 'reviewer' | 'model';
}

/** Deterministic judge for tests: an unrecorded item is `unsure`, never a guess. */
export function createRecordedGamingEvidenceJudge(recordings: readonly GamingRecordedEvidenceVerdict[]): GamingEvidenceJudge {
  const verdicts = new Map<string, GamingEvidenceJudgeVerdict>();
  for (const recording of recordings) {
    const key = gamingEvidenceJudgeKey(recording);
    const previous = verdicts.get(key);
    if (previous !== undefined && previous !== recording.verdict) throw new Error('Conflicting recorded Gaming evidence verdicts.');
    verdicts.set(key, recording.verdict);
  }
  return {
    id: `recorded:${gamingClearHash([...verdicts.entries()].sort(([left], [right]) => left.localeCompare(right)))}`,
    judge: async items => items.map(item => verdicts.get(gamingEvidenceJudgeKey(item)) ?? 'unsure')
  };
}

/** Combine the rule outcome with a verdict. Only `judge_only` lets a verdict
 * add support, and an `unsure` verdict never supports. */
export function combineGamingEvidenceSupport(ruleSupported: boolean, verdict: GamingEvidenceJudgeVerdict | undefined,
  mode: GamingEvidenceJudgeMode): boolean {
  if (mode === 'rules_only' || verdict === undefined) return mode === 'judge_only' ? false : ruleSupported;
  if (mode === 'judge_veto') return ruleSupported && verdict !== 'does_not_support';
  return verdict === 'supports';
}

export interface GamingEvidenceJudgeAgreement {
  judgeId: string;
  total: number;
  agree: number;
  /** The rules accept a passage the judge rejects: a candidate unsafe rule. */
  ruleOnly: Array<{ index: number; verdict: GamingEvidenceJudgeVerdict }>;
  /** The judge supports a passage the rules reject: a candidate over-strict rule. */
  judgeOnly: number[];
  unsure: number[];
}

/** Compare rule outcomes with a judge over the same items, for planning which
 * rule group could be removed. Delivery never reads this report. */
export async function compareGamingEvidenceJudge(judge: GamingEvidenceJudge,
  items: ReadonlyArray<GamingEvidenceJudgeItem & { ruleSupported: boolean }>): Promise<GamingEvidenceJudgeAgreement> {
  const verdicts = await judge.judge(items);
  if (verdicts.length !== items.length) throw new Error('Gaming evidence judge returned a different number of verdicts.');
  const report: GamingEvidenceJudgeAgreement = { judgeId: judge.id, total: items.length, agree: 0, ruleOnly: [], judgeOnly: [], unsure: [] };
  verdicts.forEach((verdict, index) => {
    const ruleSupported = items[index].ruleSupported;
    if (verdict === 'unsure') report.unsure.push(index);
    else if ((verdict === 'supports') === ruleSupported) report.agree += 1;
    else if (ruleSupported) report.ruleOnly.push({ index, verdict });
    else report.judgeOnly.push(index);
  });
  return report;
}
