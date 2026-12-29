import { randomUUID } from 'node:crypto';
import { getRequestAbortSignal } from '@arcanos/runtime';
import { createGamingHybridWorkflow, type GamingHybridResult } from './services/gamingHybridKnowledge.js';
import { checkGamingConversationalAnswerIntegrity } from './services/gamingAnswerIntegrity.js';
import { evaluateGamingHybridCandidates } from './services/gamingHybridCandidates.js';
import { resolveGamingDocument } from './services/gamingDocumentResolution.js';
import type { GamingPipelineInput, GamingPipelineRuntime, GamingPreparedEvidence } from './services/gamingPipeline.js';
import type { GamingSuccessEnvelope } from './services/gamingModes.js';
import { gamingHybridQuerySchema, type GamingHybridQuery } from './shared/gaming/gamingHybridContract.js';
import { resolveGamingPlayerContext, validateGamingPlayerContextInput } from './shared/gaming/gamingPlayerContext.js';
import { GAMING_PRESENTED_ANSWER, hasBoundGamingPresentedAnswer, type GamingPresentedAnswer, type GamingPresentedAnswerCarrier } from './shared/gaming/gamingPresentedAnswerBinding.js';
import { gamingClearHash, type GamingClearAssessment } from './shared/gaming/gamingClearPolicy.js';
import { GAMING_CLEAR_PRESENTATION_POLICY_VERSION } from './shared/gaming/gamingPromptCore.js';
import { createLiveValidationObservation, emptyLiveValidationStages, GAMING_GENERATION_FAILURES, GAMING_INTAKE_FAILURES, liveValidationDuration,
  gamingIntegrityFailure, projectGamingCitationResolution, projectGamingClaimCounts,
  type LiveValidationObservation, type LiveValidationStageEvent, type LiveValidationClarification } from './shared/gaming/liveValidationObservation.js';
import type { LivePreviewPresentation, LivePreviewFailureCode } from '../scripts/live-pr-preview-verifier.mjs';
import { createGamingFailureCapture, createGamingSemanticTrace, type GamingSemanticCaseId, type GamingSemanticTrace } from './liveValidationGamingSemantic.js';

export interface LivePrPreviewModuleObserver {
  onSourceAcquisition(status: 'passed' | 'failed'): void;
  onSourceValidation(status: 'passed' | 'rejected'): void;
  onFailure(code: LivePreviewFailureCode): void;
}
export interface LivePrPreviewModuleResult {
  result?: unknown;
  accepted: boolean;
  answerGrounding?: 'model_knowledge';
  presentation?: LivePreviewPresentation;
  failureCode?: LivePreviewFailureCode;
  /** Authenticated operator artifact only; excluded from public evidence and observation. */
  privateAnswer?: { version: 2; policyVersion: LivePreviewPresentation['policyVersion']; response: string; subjectHash: string; contextFingerprint: string;
    sources: Array<{ index: number; url: string }> };
  /** Operator evidence for a runtime-pinned semantic case only. Never a public observation. */
  privateSemantic?: GamingSemanticTrace;
  failureEvidence?: ReturnType<ReturnType<typeof createGamingFailureCapture>['finish']>;
}
export interface LivePrPreviewModuleAdapter {
  moduleId: string;
  validateInput(value: unknown): { ok: true; input: unknown } | { ok: false };
  /** Execution mode comes from the runtime's reviewed case, outside the request payload. */
  execute(input: unknown, observer: LivePrPreviewModuleObserver, answerGrounding?: 'model_knowledge',
    semanticCaseId?: GamingSemanticCaseId,
    diagnostics?: { captureGamingFailures: true; isSafeText: (text: string) => boolean }): Promise<LivePrPreviewModuleResult>;
}

const clarificationFields = ['platform', 'region', 'edition', 'currentArea', 'lastCompletedObjective', 'progressPoint',
  'class', 'role', 'constraints'] as const;
export type LiveValidationGamingClarificationReply = Partial<Pick<GamingHybridQuery, typeof clarificationFields[number]>>;
export interface LiveValidationGamingInput {
  query: GamingHybridQuery;
  candidateUrls: string[];
  clarificationReplies?: LiveValidationGamingClarificationReply[];
}
export type LiveValidationGamingHooks = Pick<GamingPipelineRuntime,
  'onEvidenceAssessment' | 'observeGamingFixtureAnswer'> & { onStage: (event: LiveValidationStageEvent) => void };
export type LiveValidationGamingExecutor = (input: GamingPipelineInput, prepared: GamingPreparedEvidence | undefined,
  hooks: LiveValidationGamingHooks) => Promise<GamingSuccessEnvelope>;
export interface LiveValidationGamingAdapter extends LivePrPreviewModuleAdapter {
  getLastObservation(): LiveValidationObservation | undefined;
}
const sourceFailureCodes = new Set(['SOURCE_FETCH_FAILED', 'SOURCE_TIMEOUT', 'SOURCE_EXTRACTION_FAILED', 'SOURCE_INACCESSIBLE',
  'REDIRECT_NOT_ALLOWED', 'SOURCE_TOO_LARGE', 'URL_BLOCKED',
  'RESOLVED_SOURCE_IDENTITY_MISMATCH', 'FETCH_BUDGET_EXHAUSTED', 'INVALID_URL', 'UNSUPPORTED_SOURCE_FORMAT',
  'UNTRUSTED_METADATA_INVALID', 'REVIEWED_OFFICIAL_CURRENTNESS_SOURCE_REQUIRED', 'DUPLICATE_URL']);

/** The isolated validation service calls the real v2 workflow with transient dependencies. */
export function createLiveValidationGamingAdapter(execute: LiveValidationGamingExecutor,
  options: { now?: () => number; sourceGuard?: (url: string) => void } = {}): LiveValidationGamingAdapter {
  const now = options.now ?? Date.now;
  let lastObservation: LiveValidationObservation | undefined;
  return {
    moduleId: 'gaming',
    getLastObservation: () => lastObservation ? structuredClone(lastObservation) : undefined,
    validateInput(value) {
      if (!value || typeof value !== 'object' || Array.isArray(value)) return { ok: false };
      const record = value as Record<string, unknown>;
      if (Object.keys(record).some(key => !['query', 'candidateUrls', 'clarificationReplies'].includes(key))) return { ok: false };
      const parsed = gamingHybridQuerySchema.safeParse(record.query);
      if (!parsed.success || parsed.data.contractVersion !== 'gaming-hybrid-v2'
        || parsed.data.workflowId !== undefined || parsed.data.expectedRevision !== undefined
        || validateGamingPlayerContextInput(parsed.data)
        || parsed.data.storagePolicy !== 'transient_only' || !Array.isArray(record.candidateUrls)
        || record.candidateUrls.length > 3 || new Set(record.candidateUrls).size !== record.candidateUrls.length
        || record.candidateUrls.some(value => {
          if (typeof value !== 'string' || value.length > 2_048) return true;
          try { const url = new URL(value); return url.protocol !== 'https:' || Boolean(url.username || url.password); } catch { return true; }
        })) return { ok: false };
      const replies: LiveValidationGamingClarificationReply[] = [];
      let refined = parsed.data;
      if (record.clarificationReplies !== undefined) {
        if (!Array.isArray(record.clarificationReplies) || record.clarificationReplies.length > 8) return { ok: false };
        for (const reply of record.clarificationReplies) {
          if (!reply || typeof reply !== 'object' || Array.isArray(reply) || !Object.keys(reply).length
            || Object.keys(reply).some(key => !clarificationFields.includes(key as typeof clarificationFields[number]))) return { ok: false };
          const updated = { ...refined, ...reply };
          const validated = gamingHybridQuerySchema.safeParse(updated);
          if (!validated.success || validated.data.contractVersion !== 'gaming-hybrid-v2'
            || validateGamingPlayerContextInput(updated)) return { ok: false };
          replies.push(Object.fromEntries(Object.keys(reply).map(key => [key, validated.data[key as typeof clarificationFields[number]]])));
          refined = validated.data;
        }
      }
      return { ok: true, input: { query: parsed.data, candidateUrls: [...record.candidateUrls],
        ...(record.clarificationReplies !== undefined ? { clarificationReplies: replies } : {}) } as LiveValidationGamingInput };
    },
    async execute(value, observer, answerGrounding, semanticCaseId, diagnostics) {
      const input = value as LiveValidationGamingInput;
      lastObservation = undefined;
      const conversational = answerGrounding === 'model_knowledge';
      const assistance = input.query.contractVersion === 'gaming-hybrid-v2' ? input.query.semanticAssistance : undefined;
      if (semanticCaseId !== undefined && (assistance?.version !== 'gaming-semantic-v2'
        || input.query.storagePolicy !== 'transient_only' || input.query.mode !== 'guide' || input.clarificationReplies?.length
        || (conversational ? semanticCaseId !== 'gaming-guide-conversational' || !input.query.progressPoint || input.query.spoilerTolerance !== 'none'
          : !['gaming-semantic-mission', 'gaming-semantic-quest', 'gaming-semantic-mechanic', 'gaming-semantic-version'].includes(semanticCaseId)
            || assistance.evidenceNeed !== 'required' || !input.candidateUrls.length))) return { accepted: false };
      if (conversational) {
        if (assistance?.version !== (semanticCaseId ? 'gaming-semantic-v2' : 'gaming-semantic-v1') || assistance.evidenceNeed || assistance.requiredSourceUrl
          || input.candidateUrls.length || input.clarificationReplies?.length) return { accepted: false };
      }
      const semantic = semanticCaseId ? createGamingSemanticTrace(semanticCaseId, input.query) : undefined;
      if (diagnostics && (!semantic || conversational || diagnostics.captureGamingFailures !== true
        || typeof diagnostics.isSafeText !== 'function')) return { accepted: false };
      const capture = diagnostics && createGamingFailureCapture();
      const stages = emptyLiveValidationStages();
      const started = new Map<string, number>();
      const onStage = (event: LiveValidationStageEvent) => {
        if (!Object.hasOwn(stages, event.stage)) return;
        if (event.stage === 'generation' && stages.generation.status === 'timed_out') return;
        if (event.phase === 'started') {
          started.set(event.stage, now()); stages[event.stage] = { status: 'started', elapsedMs: null };
        } else {
          stages[event.stage] = { status: event.phase === 'completed' ? 'passed' : event.timedOut ? 'timed_out' : 'failed',
            elapsedMs: liveValidationDuration(event.elapsedMs) ?? (started.has(event.stage) ? Math.max(0, now() - started.get(event.stage)!) : null) };
          if (event.stage === 'intake' && event.phase === 'failed' && event.intakeFailure
            && GAMING_INTAKE_FAILURES.includes(event.intakeFailure) && (event.intakeFailure === 'timeout') === !!event.timedOut) {
            stages.intake.failureKind = event.intakeFailure;
          }
          if (event.stage === 'generation' && event.phase === 'failed' && !event.timedOut && event.generationFailure
            && GAMING_GENERATION_FAILURES.includes(event.generationFailure)) {
            stages.generation.failureKind = event.generationFailure;
          }
          if (event.stage === 'generation' && !event.timedOut) {
            const citation = projectGamingCitationResolution(event.citationResolution, stages.generation.status);
            if (citation) stages.generation.citationResolution = citation;
            const reason = gamingIntegrityFailure(event.integrityFailure, stages.generation.failureKind);
            if (reason) stages.generation.integrityFailure = reason;
            const counts = (reason || event.phase === 'completed') && projectGamingClaimCounts(event.claimCounts);
            if (counts) stages.generation.claimCounts = counts;
          }
          if (event.phase === 'failed' && event.timedOut && ['intake', 'reasoning', 'final'].includes(event.stage)) {
            fail('MODEL_TIMEOUT');
            onStage({ stage: 'generation', phase: 'failed', timedOut: true });
          }
        }
      };
      let result: GamingSuccessEnvelope | undefined;
      let evidenceAssessment: GamingClearAssessment | undefined;
      let final: GamingHybridResult | undefined;
      let failureCode: LivePreviewFailureCode | undefined;
      let acquired = false;
      const clarification: LiveValidationClarification = { version: 1, submittedCount: 0, completedCount: 0,
        postAcquisitionCount: 0, sameWorkflow: false, revisionsAdvanced: false, retainedEvidence: false,
        budgetsPreserved: false, acquisitionCount: 0 };
      let sameWorkflow = true;
      let revisionsAdvanced = true;
      let retainedEvidence = true;
      let budgetsPreserved = true;
      const fail = (code: LivePreviewFailureCode) => { failureCode = code; observer.onFailure(code); };
      const scope = randomUUID();
      const context = { actorKey: 'live-validation:' + scope, requestId: 'live-validation:' + scope,
        signal: getRequestAbortSignal(), canStore: false, canAutoStore: false };
      const workflow = createGamingHybridWorkflow({ now,
        ...(capture && { onCoverageRejected: capture.onCoverageRejected }),
        retrieve: async () => {
          if (conversational) throw new Error('LIVE_VALIDATION_CONVERSATIONAL_SOURCE_FORBIDDEN');
          return { context: '', sources: [], evidence: [], sourceKnown: false };
        },
        ingest: async () => { throw new Error('LIVE_VALIDATION_STORAGE_DENIED'); },
        evaluateCandidates: async (submission, actorContext) => {
          if (conversational) throw new Error('LIVE_VALIDATION_CONVERSATIONAL_SOURCE_FORBIDDEN');
          clarification.acquisitionCount += 1;
          onStage({ stage: 'acquisition', phase: 'started' });
          try {
            const evaluation = await evaluateGamingHybridCandidates(submission, actorContext, {
              resolveDocument: (url, maxChars, fetchOptions) => resolveGamingDocument(url, maxChars,
                { ...fetchOptions, onRequestUrl: hop => {
                  // The validation allowlist supplements the workflow's own
                  // acquisition tracking on the initial URL and each redirect.
                  options.sourceGuard?.(hop);
                  fetchOptions?.onRequestUrl?.(hop);
                } })
            });
            const codes = evaluation.decisions.flatMap(decision => decision.reasonCodes);
            semantic?.acquire(evaluation);
            acquired = evaluation.accepted.length > 0 || evaluation.decisions.some(decision =>
              !decision.reasonCodes.every(code => sourceFailureCodes.has(code)));
            observer.onSourceAcquisition(acquired ? 'passed' : 'failed');
            const incompatible = codes.some(code => ['GAME_MISMATCH', 'EDITION_CONFLICT', 'PATCH_MISMATCH', 'APPLICABILITY_CONFLICT'].includes(code));
            const usable = evaluation.accepted.length > 0;
            observer.onSourceValidation(usable && !incompatible ? 'passed' : 'rejected');
            if (incompatible) fail('INCOMPATIBLE_SOURCE');
            else if (!usable) fail(acquired ? 'INSUFFICIENT_EVIDENCE' : 'ACQUISITION_FAILURE');
            onStage({ stage: 'acquisition', phase: acquired ? 'completed' : 'failed',
              ...(!acquired && codes.includes('SOURCE_TIMEOUT') ? { timedOut: true } : {}) });
            return evaluation;
          } catch (error) {
            observer.onSourceAcquisition('failed'); fail('ACQUISITION_FAILURE');
            onStage({ stage: 'acquisition', phase: 'failed', timedOut: context.signal?.aborted });
            throw error;
          }
        },
        generate: async (params, prepared) => {
          if (conversational) {
            if (prepared || !params.conversation) throw new Error('LIVE_VALIDATION_CONVERSATIONAL_REQUIRED');
          } else if (!prepared) throw new Error('LIVE_VALIDATION_PREPARED_EVIDENCE_REQUIRED');
          semantic?.select(params, prepared);
          onStage({ stage: 'generation', phase: 'started' });
          try {
            result = await execute(params, prepared, {
              onStage,
              ...(capture && { observeGamingFixtureAnswer: capture.observeGamingFixtureAnswer }),
              onEvidenceAssessment: assessment => {
                if (conversational) throw new Error('LIVE_VALIDATION_CONVERSATIONAL_SOURCE_FORBIDDEN');
                evidenceAssessment = structuredClone(assessment);
                observer.onSourceValidation(assessment.decision === 'accept' ? 'passed' : 'rejected');
                if (assessment.decision !== 'accept') fail('INSUFFICIENT_EVIDENCE');
              }
            });
          } catch (error) {
            if (stages.generation.status === 'started') onStage({ stage: 'generation', phase: 'failed' });
            throw error;
          }
          if (stages.generation.status === 'started') onStage({ stage: 'generation', phase: result.data.fallbackReason ? 'failed' : 'completed' });
          return result;
        }
      });
      try {
        let query = input.query;
        let nextReply = 0;
        let submittedCandidates = false;
        final = await workflow.query(query, context);
        while (final.body.workflowId) {
          if (final.body.nextAction === 'clarify' && input.clarificationReplies?.[nextReply]) {
            const prior = final.body;
            const acquisitionCount = clarification.acquisitionCount;
            query = gamingHybridQuerySchema.parse({ ...query, ...input.clarificationReplies[nextReply],
              workflowId: prior.workflowId, expectedRevision: prior.revision,
              idempotencyKey: `live-validation-clarification-${nextReply + 1}` });
            nextReply += 1;
            clarification.submittedCount += 1;
            final = await workflow.query(query, context);
            if (final.status === 200) {
              clarification.completedCount += 1;
              sameWorkflow &&= final.body.workflowId === prior.workflowId;
              revisionsAdvanced &&= typeof prior.revision === 'number' && final.body.revision === prior.revision + 1;
              if (acquisitionCount > 0) {
                clarification.postAcquisitionCount += 1;
                const keepsIds = (left?: string[], right?: string[]) => Boolean(left?.length && left.every(id => right?.includes(id)));
                // The final selection can read more of the same accepted pages. It cannot drop or exchange one.
                retainedEvidence &&= keepsIds(prior.selectedCandidateIds, final.body.selectedCandidateIds)
                  && keepsIds(final.body.selectedCandidateIds, prior.selectedCandidateIds)
                  && keepsIds(prior.selectedEvidenceIds, final.body.selectedEvidenceIds);
                const allowanceFields = ['type', 'round', 'maxRounds', 'recoveryRemaining', 'remainingCandidateUrls', 'remainingTotalAcquisitionMs'] as const;
                budgetsPreserved &&= clarification.acquisitionCount === acquisitionCount && Boolean(prior.discovery)
                  && (final.body.discovery ? allowanceFields.every(field => prior.discovery?.[field] === final?.body.discovery?.[field])
                    : final.body.nextAction === 'answer');
              }
            }
            continue;
          }
          if (final.body.nextAction === 'search' && !submittedCandidates && input.candidateUrls.length) {
            submittedCandidates = true;
            final = await workflow.candidates({ contractVersion: 'gaming-hybrid-v2', workflowId: final.body.workflowId,
              expectedRevision: final.body.revision, discoveryType: final.body.discovery?.type ?? 'gameplay_evidence',
              idempotencyKey: 'live-validation-candidates', candidates: input.candidateUrls.map(url => ({ url })) }, context);
            continue;
          }
          break;
        }
      } catch { /* Failure observations never grant acceptance. */ }
      clarification.sameWorkflow = clarification.completedCount > 0 && sameWorkflow;
      clarification.revisionsAdvanced = clarification.completedCount > 0 && revisionsAdvanced;
      clarification.retainedEvidence = clarification.postAcquisitionCount > 0 && retainedEvidence;
      clarification.budgetsPreserved = clarification.postAcquisitionCount > 0 && budgetsPreserved;
      const body = final?.body;
      const answer = body?.answer;
      let binding: Omit<GamingPresentedAnswer, 'evidenceSubjectHash'> | undefined;
      // This client submits its pages once and has no others. An answer that leaves a part open is what it holds then, beside
      // the request for more pages. The observation reports the open part.
      const delivered = body?.state === 'answer_ready' && body.nextAction === 'answer'
        || body?.nextAction === 'search' && body.reason === 'ACCEPTED_PARTIAL_EVIDENCE' && body.coverageSatisfied === false;
      if (result && !failureCode && !result.data.fallbackReason && final?.status === 200
        && body && delivered && answer?.response === result.data.response) {
        if (conversational) {
          const grounding = result.data.grounding;
          const noGroundingClaims = !grounding || grounding.groundingStatus !== 'grounded'
            && !grounding.groundedInSuppliedEvidence
            && Object.values(grounding).every(value => typeof value !== 'number' || value === 0);
          if (answer.grounding === 'model_knowledge' && answer.provenance === 'arcanos-trinity'
            && body.freshnessStatus === 'not_applicable' && body.gapAssessmentStatus === 'not_assessed'
            && !acquired && !clarification.acquisitionCount && !body.discovery
            && !result.data.sources.length && !answer.sources.length && noGroundingClaims
            && !body.sourceKnown && !body.evidenceSelected && !body.coverageSatisfied
            && !body.selectedCandidateIds?.length && !body.selectedEvidenceIds?.length && !body.candidates?.length
            && !checkGamingConversationalAnswerIntegrity(result.data.response, { ...resolveGamingPlayerContext(input.query, input.query.question), prompt: input.query.question, game: input.query.game })) {
            binding = { policyVersion: GAMING_CLEAR_PRESENTATION_POLICY_VERSION,
              subjectHash: gamingClearHash(result.data.response), contextFingerprint: gamingClearHash(input.query) };
          }
        } else {
          const grounded = (result.data as GamingPresentedAnswerCarrier)[GAMING_PRESENTED_ANSWER];
          if (acquired && clarification.submittedCount === (input.clarificationReplies?.length ?? 0)
            && clarification.completedCount === clarification.submittedCount
            && (!clarification.submittedCount || clarification.sameWorkflow && clarification.revisionsAdvanced)
            && (!clarification.postAcquisitionCount || clarification.retainedEvidence && clarification.budgetsPreserved)
            && evidenceAssessment?.decision === 'accept' && hasBoundGamingPresentedAnswer(result.data)
            && grounded?.contextFingerprint === evidenceAssessment.contextFingerprint
            && grounded?.evidenceSubjectHash === evidenceAssessment.subjectHash) binding = grounded;
        }
      }
      const accepted = binding !== undefined;
      const presentation: LivePreviewPresentation | undefined = binding
        ? { policyVersion: binding.policyVersion, boundToFinalAnswer: true } : undefined;
      lastObservation = createLiveValidationObservation({ body, accepted, presentation, stages,
        ...(input.clarificationReplies?.length ? { clarification } : {}) });
      let failureEvidence: LivePrPreviewModuleResult['failureEvidence'];
      if (capture && semantic && !accepted && !failureCode && result && !result.data.fallbackReason
        && final?.status === 503 && body?.reason === 'INVALID_GENERATED_ANSWER' && body.coverageSatisfied === false
        && body.evidenceSelected && evidenceAssessment?.decision === 'accept'
        && [stages.intake, stages.reasoning, stages.final, stages.generation].every(stage => stage.status === 'passed')) {
        try { failureEvidence = capture.finish(result.data.response, semantic.assessCheckpoint); }
        catch { /* Withhold malformed diagnostics without changing the rejection. */ }
      }
      return { result, accepted, presentation, failureCode,
        ...(failureEvidence && { failureEvidence }),
        ...(semantic ? { privateSemantic: semantic.finish(final, accepted, evidenceAssessment, binding?.factualIntegrity === 'evidence_claims_v1') } : {}),
        ...(accepted && conversational ? { answerGrounding: 'model_knowledge' as const } : {}),
        ...(result && binding ? { privateAnswer: { version: 2 as const, policyVersion: binding.policyVersion,
          response: result.data.response, subjectHash: binding.subjectHash, contextFingerprint: binding.contextFingerprint,
          sources: result.data.sources.map((source, index) => ({ index: index + 1, url: source.url })) } } : {}) };
    }
  };
}
