import { gamingClearHash } from './gamingClearPolicy.js';
import { GAMING_CLEAR_PRESENTATION_POLICY_VERSION } from './gamingPromptCore.js';

/** Server-only candidate for substance checks before appended caveats. */
export const GAMING_PRE_LIMITATION_CANDIDATE = Symbol('gaming-pre-limitation-candidate');
export const GAMING_FILTERED_ANSWER_REASON = 'No substantive Gaming candidate survived honesty filtering';

/** Server-only proof of output integrity and evidence binding after presentation generation. */
export const GAMING_PRESENTED_ANSWER = Symbol('gaming.presented-answer/v1');
/** How much of what was asked a delivered answer gives. QUALIFIED gives all of it with a limit that the server states. */
export type GamingClaimDelivery = 'VERIFIED' | 'QUALIFIED' | 'PARTIAL';
export interface GamingPresentedAnswer {
  policyVersion: typeof GAMING_CLEAR_PRESENTATION_POLICY_VERSION;
  subjectHash: string;
  contextFingerprint: string;
  evidenceSubjectHash: string;
  factualIntegrity?: 'evidence_claims_v1' | 'semantic_evidence_v1' | 'gameplay_selection_v1';
  /** Opaque, request-local approval checked against the same response and ordered evidence. */
  judgeProof?: object;
  /** Opaque, request-local reading of the same evidence, made before the answer existed. */
  evidenceReading?: { readonly excludedSources: ReadonlySet<number>; readonly statingSources: ReadonlySet<number> };
  claimDelivery?: GamingClaimDelivery;
  /** Whether both reviews and every check accepted the answer as the writer wrote it. False where a part of it, or the server's own report of
   * the pages, is delivered in its place. A measurement of answers must not count such a delivery as an accepted answer. */
  answerAccepted?: boolean;
  typedCoverageDeferred?: true;
}
export type GamingPresentedAnswerCarrier = { [GAMING_PRESENTED_ANSWER]?: GamingPresentedAnswer };

/** Server-only report that parts of the request were found unstated in the
 * selected evidence, or that the evidence contradicts itself on them. A notice
 * means the other parts were delivered with it. No notice means nothing was. */
export const GAMING_UNSTATED_PARTS = Symbol('gaming.unstated-parts/v1');
export interface GamingUnstatedParts { parts: readonly string[]; notice?: string; conflict?: true;
  /** No selected source is about what the question asks for. */
  outOfScope?: true;
  /** A guide the player supplied is about something else. */
  suppliedGuideOutOfScope?: true }
export type GamingUnstatedPartsCarrier = { [GAMING_UNSTATED_PARTS]?: GamingUnstatedParts };
/** The same answer with public fields added. The server-only bindings above are not enumerable, so a spread would lose them,
 * and later steps would take a reviewed answer for one that still has to be composed. */
export function extendGamingAnswerData<Data extends object, Fields extends object>(data: Data, fields: Fields): Data & Fields {
  return Object.assign(Object.defineProperties({}, Object.getOwnPropertyDescriptors(data)) as Data, fields);
}

export function hasBoundGamingPresentedAnswer(data: GamingPresentedAnswerCarrier & { response: string }): boolean {
  const binding = data[GAMING_PRESENTED_ANSWER];
  return binding?.policyVersion === GAMING_CLEAR_PRESENTATION_POLICY_VERSION && binding.subjectHash === gamingClearHash(data.response);
}
