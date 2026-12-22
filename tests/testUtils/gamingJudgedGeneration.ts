/**
 * For suites that replace the whole Gaming pipeline with a stub.
 *
 * Under the semantic contract the pipeline returns model-written prose only
 * with its presentation binding and a current verdict. This adds both to a
 * drafted answer the way the pipeline does: the real evidence assessment, the
 * real judge and one request to a simulated reviewer. A refused answer comes
 * back as the pipeline reports one: withheld, with the parts of the question
 * the review found unanswered. Prose the pipeline would not review, because
 * the reviewer cannot be shown its evidence or the mode is `legacy`, is
 * returned as the stub wrote it.
 *
 * Sources are imported when called, so the module mocks a suite registers are
 * in place first.
 */
import { semanticReviewResponseText, type AuthoredReading } from './gamingSemanticJudgeModel.js';

interface StubbedGeneration { data: { response: string; sources: ReadonlyArray<{ url: string; sourceId?: string }> } }
interface StubbedPreparation {
  knowledge: unknown; actorScopeHash?: string; advisoryFreshnessAllowed?: boolean; requireRequestCoverage?: boolean;
  allowSourceScopedDelivery?: boolean; scopedNotice?: string; qualification?: string; semanticLane?: boolean;
}
export interface JudgedGenerationOptions {
  /** How a careful reader judges the drafted answer. Omit only for an answer the fixture's own pages state. */
  reading?: AuthoredReading;
  /** Server notices the stub printed above the answer, besides the prepared ones. */
  qualifications?: readonly string[];
  requiredSourceIds?: readonly string[];
  /** Called with every review request, for assertions on the request itself. */
  onReview?: (payload: unknown) => void;
}

export async function judgeStubbedGamingAnswer<T extends StubbedGeneration>(input: unknown, prepared: unknown, generated: T,
  options: JudgedGenerationOptions = {}): Promise<T> {
  const { assessGamingClearEvidence } = await import('../../src/shared/gaming/gamingClearEvidence.js');
  const { judgeGamingAnswer, gamingEvidenceValidationMode, gamingJudgeGenerationContext } =
    await import('../../src/services/gamingEvidenceJudge.js');
  const { getGamingWebContextMaxChars } = await import('../../src/services/gamingConfig.js');
  const { gamingClearHash } = await import('../../src/shared/gaming/gamingClearPolicy.js');
  const { GAMING_CLEAR_PRESENTATION_POLICY_VERSION } = await import('../../src/shared/gaming/gamingPromptCore.js');
  const { GAMING_PRESENTED_ANSWER, GAMING_UNSTATED_PARTS } = await import('../../src/shared/gaming/gamingPresentedAnswerBinding.js');
  const evidence = prepared as StubbedPreparation;
  const { response, sources } = generated.data;
  const mode = gamingEvidenceValidationMode();
  if (mode === 'legacy' || mode !== 'required' && !evidence.semanticLane
    && gamingJudgeGenerationContext(evidence.knowledge as never, getGamingWebContextMaxChars()) === undefined) return generated;
  const assessment = assessGamingClearEvidence(input as never, evidence.knowledge as never, {
    actorScopeHash: evidence.actorScopeHash, allowAdvisoryFreshness: evidence.advisoryFreshnessAllowed,
    allowVersionScope: Boolean(evidence.scopedNotice) && !evidence.allowSourceScopedDelivery,
    allowSourceScopedDelivery: evidence.allowSourceScopedDelivery, requireRequestCoverage: evidence.requireRequestCoverage });
  // Only notices that lead the answer are outside the review, as in the pipeline.
  const notices = new Set([evidence.scopedNotice, evidence.qualification, ...(options.qualifications ?? [])]
    .filter((notice): notice is string => typeof notice === 'string' && notice.length > 0));
  const qualifications: string[] = [];
  for (const paragraph of response.split(/\r?\n(?:[ \t]*\r?\n)+/u)) {
    if (!notices.has(paragraph)) break;
    qualifications.push(paragraph);
  }
  const client = { responses: { create: async (payload: { model?: string }) => {
    options.onReview?.(payload);
    return { id: 'stubbed-semantic-review', model: payload.model, status: 'completed', output: [],
      output_text: semanticReviewResponseText(payload as never, options.reading) ?? '',
      usage: { input_tokens: 100, output_tokens: 50, total_tokens: 150 } };
  } } };
  const judged = await judgeGamingAnswer(client as never, { input: input as never, answer: response, knowledge: evidence.knowledge as never,
    assessment, sources, qualifications, requiredSourceIds: options.requiredSourceIds ?? [] }, 8_000);
  if (judged.status !== 'SUPPORTED' || !judged.proof) {
    return { ...generated, data: { ...generated.data, fallbackReason: 'GAMING_ANSWER_REJECTED',
      ...(judged.status === 'INCOMPLETE_ANSWER' && judged.unanswered?.length
        ? { [GAMING_UNSTATED_PARTS]: { parts: judged.unanswered } } : {}) } };
  }
  const carrier = generated.data as unknown as Record<symbol, object | undefined>;
  return { ...generated, data: { ...generated.data, [GAMING_PRESENTED_ANSWER]: {
    policyVersion: GAMING_CLEAR_PRESENTATION_POLICY_VERSION, subjectHash: gamingClearHash(response),
    contextFingerprint: assessment.contextFingerprint, evidenceSubjectHash: assessment.subjectHash,
    ...carrier[GAMING_PRESENTED_ANSWER], factualIntegrity: 'semantic_evidence_v1' as const, judgeProof: judged.proof } } };
}
