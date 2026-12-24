/**
 * For suites that replace the whole Gaming pipeline with a stub.
 *
 * The pipeline returns an answer that rests on acquired evidence only with its
 * presentation binding, a current reading of that evidence and, for prose that
 * a model wrote, a current review. This adds them to a drafted answer the way
 * the pipeline does: the real evidence assessment and the real judge, with one
 * simulated model for each of the three requests. What is delivered of the
 * draft comes back in its place. An answer of which nothing can be delivered
 * comes back as the pipeline reports one: withheld, with the parts of the
 * question that were found unanswered. A printed procedure needs the reading
 * alone. A printed patch report and the `legacy` mode need neither, so the
 * draft comes back unchanged.
 *
 * Sources are imported when called, so the module mocks a suite registers are
 * in place first.
 */
import { semanticReviewResponseText, type AuthoredReading } from './gamingSemanticJudgeModel.js';

interface StubbedGeneration { data: { response: string; sources: ReadonlyArray<{ url: string; sourceId?: string }> } }
interface StubbedPreparation {
  knowledge: unknown; actorScopeHash?: string; advisoryFreshnessAllowed?: boolean; requireRequestCoverage?: boolean; searchRemaining?: boolean;
  allowSourceScopedDelivery?: boolean; scopedNotice?: string; qualification?: string; semanticLane?: boolean;
  gamingGameplaySelection?: { matchesDelivery(answer: string): boolean }; gamingPatchSelection?: unknown;
}
export interface JudgedGenerationOptions {
  /** How a careful reader judges the drafted answer. Omit only for an answer the fixture's own pages state. */
  reading?: AuthoredReading;
  /** Server notices the stub printed above the answer, besides the prepared ones. */
  qualifications?: readonly string[];
  requiredSourceIds?: readonly string[];
  /** Called with every reading and review request, for assertions on the request itself. */
  onReview?: (payload: unknown) => void;
}

export async function judgeStubbedGamingAnswer<T extends StubbedGeneration>(input: unknown, prepared: unknown, generated: T,
  options: JudgedGenerationOptions = {}): Promise<T> {
  const { assessGamingClearEvidence } = await import('../../src/shared/gaming/gamingClearEvidence.js');
  const { judgeGamingAnswer, readGamingEvidence, gamingEvidenceValidationMode } = await import('../../src/services/gamingEvidenceJudge.js');
  const { gamingClearHash } = await import('../../src/shared/gaming/gamingClearPolicy.js');
  const { GAMING_CLEAR_PRESENTATION_POLICY_VERSION } = await import('../../src/shared/gaming/gamingPromptCore.js');
  const { GAMING_PRESENTED_ANSWER, GAMING_UNSTATED_PARTS } = await import('../../src/shared/gaming/gamingPresentedAnswerBinding.js');
  const evidence = prepared as StubbedPreparation;
  const { response, sources } = generated.data;
  if (gamingEvidenceValidationMode() === 'legacy' || evidence.gamingPatchSelection) return generated;
  const assessment = assessGamingClearEvidence(input as never, evidence.knowledge as never, {
    actorScopeHash: evidence.actorScopeHash, allowAdvisoryFreshness: evidence.advisoryFreshnessAllowed,
    allowVersionScope: Boolean(evidence.scopedNotice) && !evidence.allowSourceScopedDelivery,
    allowSourceScopedDelivery: evidence.allowSourceScopedDelivery, requireRequestCoverage: evidence.requireRequestCoverage,
    evidenceReading: evidence.semanticLane === true });
  const client = { responses: { create: async (payload: { model?: string }) => {
    options.onReview?.(payload);
    return { id: 'stubbed-semantic-review', model: payload.model, status: 'completed', output: [],
      output_text: semanticReviewResponseText(payload as never, options.reading) ?? '',
      usage: { input_tokens: 100, output_tokens: 50, total_tokens: 150 } };
  } } };
  const context = { input: input as never, knowledge: evidence.knowledge as never, assessment, sources };
  const withheld = (unstated?: { parts: string[]; conflict?: true }) => ({ ...generated, data: { ...generated.data,
    fallbackReason: 'GAMING_ANSWER_REJECTED', ...(unstated ? { [GAMING_UNSTATED_PARTS]: unstated } : {}) } });
  const read = await readGamingEvidence(client as never, context, 8_000);
  // A part that no page states waits for another search, as in the pipeline.
  if (read.status !== 'STATED' || read.unanswered?.length && evidence.searchRemaining) return withheld(read.status === 'CONFLICTING' ? { parts: [], conflict: true }
    : read.unanswered?.length ? { parts: read.unanswered } : undefined);
  const { reading: evidenceReading } = read;
  const carrier = generated.data as unknown as Record<symbol, object | undefined>;
  const bound = (integrity: object, delivered = response, unstated?: { parts: string[]; notice: string }) => ({ ...generated, data: { ...generated.data, response: delivered,
    ...(unstated ? { [GAMING_UNSTATED_PARTS]: unstated } : {}), [GAMING_PRESENTED_ANSWER]: {
    policyVersion: GAMING_CLEAR_PRESENTATION_POLICY_VERSION, subjectHash: gamingClearHash(delivered),
    contextFingerprint: assessment.contextFingerprint, evidenceSubjectHash: assessment.subjectHash,
    ...carrier[GAMING_PRESENTED_ANSWER], evidenceReading, ...integrity } } });
  if (evidence.gamingGameplaySelection?.matchesDelivery(response)) return bound({ factualIntegrity: 'gameplay_selection_v1' as const });
  // Only notices that lead the answer are outside the review, as in the pipeline.
  const notices = new Set([evidence.scopedNotice, evidence.qualification, ...(options.qualifications ?? [])]
    .filter((notice): notice is string => typeof notice === 'string' && notice.length > 0));
  const qualifications: string[] = [];
  for (const paragraph of response.split(/\r?\n(?:[ \t]*\r?\n)+/u)) {
    if (!notices.has(paragraph)) break;
    qualifications.push(paragraph);
  }
  const judged = await judgeGamingAnswer(client as never, { ...context, answer: response, reading: evidenceReading, qualifications,
    requiredSourceIds: options.requiredSourceIds ?? [] }, 8_000);
  if (!judged.delivery || !judged.proof) {
    return withheld(judged.status === 'INCOMPLETE_ANSWER' && judged.unanswered?.length ? { parts: judged.unanswered } : undefined);
  }
  const { answer, outcome, unanswered, coverageNotice } = judged.delivery;
  return bound({ factualIntegrity: 'semantic_evidence_v1' as const, judgeProof: judged.proof, claimDelivery: outcome, answerAccepted: judged.status === 'SUPPORTED' }, answer,
    coverageNotice ? { parts: unanswered, notice: coverageNotice } : undefined);
}
