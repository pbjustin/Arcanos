import { gamingClearHash } from './gamingClearPolicy.js';
import { GAMING_CLEAR_PRESENTATION_POLICY_VERSION } from './gamingPromptCore.js';

/** Server-only candidate for substance checks before appended caveats. */
export const GAMING_PRE_LIMITATION_CANDIDATE = Symbol('gaming-pre-limitation-candidate');
export const GAMING_FILTERED_ANSWER_REASON = 'No substantive Gaming candidate survived honesty filtering';

/** Server-only proof of output integrity and evidence binding after presentation generation. */
export const GAMING_PRESENTED_ANSWER = Symbol('gaming.presented-answer/v1');
export type GamingClaimDelivery = 'VERIFIED' | 'PARTIAL';
export interface GamingPresentedAnswer {
  policyVersion: typeof GAMING_CLEAR_PRESENTATION_POLICY_VERSION;
  subjectHash: string;
  contextFingerprint: string;
  evidenceSubjectHash: string;
  factualIntegrity?: 'evidence_claims_v1' | 'semantic_evidence_v1';
  /** Opaque, request-local approval checked against the same response and ordered evidence. */
  judgeProof?: object;
  claimDelivery?: GamingClaimDelivery;
  typedCoverageDeferred?: true;
}
export type GamingPresentedAnswerCarrier = { [GAMING_PRESENTED_ANSWER]?: GamingPresentedAnswer };

/** Server-only report that the final selection found parts of the request
 * unstated in the selected evidence. A notice means the other parts were
 * delivered with it. No notice means nothing was delivered. */
export const GAMING_UNSTATED_PARTS = Symbol('gaming.unstated-parts/v1');
export interface GamingUnstatedParts { parts: readonly string[]; notice?: string;
  /** Those among them that have an answer, which the server could not tie to the question. Another search would only ask for the same again. */
  answered?: readonly string[] }
export type GamingUnstatedPartsCarrier = { [GAMING_UNSTATED_PARTS]?: GamingUnstatedParts };
export function hasBoundGamingPresentedAnswer(data: GamingPresentedAnswerCarrier & { response: string }): boolean {
  const binding = data[GAMING_PRESENTED_ANSWER];
  return binding?.policyVersion === GAMING_CLEAR_PRESENTATION_POLICY_VERSION && binding.subjectHash === gamingClearHash(data.response);
}
