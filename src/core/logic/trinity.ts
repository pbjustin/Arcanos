/**
 * Trinity Brain - Core AI Processing Pipeline
 *
 * Implements the ARCANOS Trinity architecture, a three-stage AI processing workflow:
 *
 * 1. **ARCANOS Intake**: Prepares and frames user requests with memory context
 * 2. **GPT-5 Reasoning**: Performs advanced reasoning and deep analysis (always invoked)
 * 3. **ARCANOS Execution**: Synthesizes results and generates final responses
 *
 * This file contains the low-level Trinity engine. Production callers should enter through
 * `runTrinityWritingPipeline` so writing-plane validation and leak guards execute first.
 * Do not import trinityTypes or trinityStages from app/route code.
 *
 * @module trinity
 */

import type OpenAI from 'openai';
import { logArcanosRouting, logRoutingSummary } from "@platform/logging/aiLogger.js";
import { generateRequestId } from "@shared/idGenerator.js";
import { countWords } from '@shared/text/countWords.js';
import { markFinalizedPublicAnswer } from '@shared/http/clientResponseCommon.js';
import { CORE_GPT_JOB_PATH } from '@shared/chatgpt/coreJob.js';
import { resolveGamingGuideIntakeEndpointPolicy } from '@shared/gaming/gamingGuideIntakeCore.js';
import type { GamingIntakeFailure } from '@shared/gaming/liveValidationObservation.js';
import {
  buildGamingClearPresentationPolicy,
  GAMING_CLEAR_PRESENTATION_POLICY_VERSION,
  resolveGamingPresentationPolicy,
} from '@shared/gaming/gamingPromptCore.js';
import { getTrinityMessages, sanitizeInterpolatedPromptValue } from "@platform/runtime/prompts.js";
import { MidLayerTranslator } from "@services/midLayerTranslator.js";
import {
  getAuditSafeConfig,
  applyAuditSafeConstraints,
  logAITaskLineage,
  createAuditSummary,
  validateAuditSafeOutput,
  type AuditLogEntry
} from "@services/auditSafe.js";
import { getMemoryContext, storePattern } from "@services/memoryAware.js";
import { getTrinityIntakeModel, getTrinityFinalModel, getTrinityFinalEscalationModel, getTrinityReasoningModel, resolveGenerativeModel } from "@services/openai/credentialProvider.js";
import { logger } from "@platform/logging/structuredLogging.js";
import { getAiExecutionContext } from '@services/openai/aiExecutionContext.js';
import { GAMING_FILTERED_ANSWER_REASON, GAMING_PRE_LIMITATION_CANDIDATE } from '@shared/gaming/gamingPresentedAnswerBinding.js';
import type {
  TrinityResult,
  TrinityRunOptions,
  TrinityDryRunPreview,
  TrinityCapabilityFlags,
  TrinityOutputControls,
  TrinityReasoningHonesty,
  TrinityIntegrityRecoveryMeta,
  TrinityMetaTokens,
  TrinityReasoningConfig,
  TrinityReasoningUsage
} from './trinityTypes.js';
import {
  TRINITY_PREVIEW_SNIPPET_LENGTH,
  validateModel,
  calculateMemoryScoreSummary,
  runIntakeStage,
  runReasoningStage,
  buildCoreFinalOutputHonesty,
  CORE_REPORTED_EVIDENCE_POLICY,
  runFinalStage,
  runDirectAnswerStage,
  buildDryRunPreview,
  buildAuditLogEntry
} from './trinityStages.js';
import { QUEUED_CORE_FINAL_OUTPUT_TOKEN_LIMIT, TRINITY_HARD_TOKEN_CAP } from './trinityConstants.js';
import { type Tier, detectTier, buildReasoningConfig, getInvocationBudget, runReflection, resolveReflectionTimeoutMs, recordLatency, detectLatencyDrift } from './trinityTier.js';
import {
  acquireTierSlot,
  InvocationBudget,
  recordSessionTokens,
  getSessionTokenUsage,
  resolveDirectAnswerTokenCap,
  registerRetry,
  detectDowngrade,
  logTrinityTelemetry,
  createTrinityWatchdog
} from './trinityGuards.js';
import { getInternalArchitecturalEvaluationPrompt } from "@platform/runtime/prompts.js";
import { runClearAudit, type ClearAuditResult } from '../audit/runClearAudit.js';
import { trackEscalation } from '@analytics/escalationTracker.js';
import { getClearMinThreshold, recordRun } from '@analytics/clearAutoTuner.js';
import { runSelfImproveCycle } from '@services/selfImprove/controller.js';
import { recordTrinityJudgedFeedback } from './trinityJudgedFeedback.js';
import type { RuntimeBudget } from '@platform/resilience/runtimeBudget.js';
import {
  BUDGET_DISABLED,
  createRuntimeBudget,
  assertBudgetAvailable,
  getSafeRemainingMs
} from '@platform/resilience/runtimeBudget.js';
import {
  createAbortError,
  getRequestAbortContext,
  getRequestAbortSignal,
  getRequestRemainingMs,
  isAbortError,
  runWithRequestAbortTimeout,
  throwIfRequestAborted
} from '@arcanos/runtime';
import { tryExtractExactLiteralPromptShortcut } from '@services/exactLiteralPromptShortcut.js';
import {
  deriveTrinityCapabilityFlags,
  deriveTrinityOutputControls,
  createDefaultTrinityReasoningHonesty,
  enforceFinalStageHonesty,
  gamingPassageClaimsServiceActivity,
  gamingProseClaimsServiceActivity,
  prepareTrinityDirectAnswerHonesty,
  enforceFinalStageHonestyAndMinimalism,
  resolveEffectiveWordLimit,
  validateTrinityAnswerIntegrity,
  readIntentMode
} from './trinityHonesty.js';
import { assertTrinityFinalOutputIsPublic, createTrinityStructuredOutputValidator, TrinityStructuredOutputError } from './trinityStructuredOutput.js';
import { CORE_AUTHORITY_OUTPUT_POLICY, prepareCoreAuthorityOutput } from './coreAuthorityOutput.js';
import {
  appendTrinityIntegrityContinuation,
  buildTrinityIntegrityRepairSystemPolicy,
  buildTrinityIntegrityRepairUntrustedContext,
  classifyTrinityProviderIntegrityBlocker,
  classifyTrinityIntegrityRepairFailure,
  repairTrinityBrokenNumbering,
  resolveTrinityIntegrityRepairDecision,
  TRINITY_INTEGRITY_REPAIR_TIMEOUT_MAX_MS,
} from './trinityIntegrityRecovery.js';
import { resolveTrinityDirectAnswerPreference } from '@services/directAnswerMode.js';
import { resolveErrorMessage } from '@core/lib/errors/index.js';
import {
  classifyWorkerAiBudgetError,
  normalizeWorkerAiBudgetError,
} from '@core/adapters/openai.adapter.js';
import {
  applyTrinityDirectAnswerOutputContract,
  parseTrinityDirectAnswerOutputContract,
  TRINITY_DIRECT_ANSWER_AUDIT_FLAG,
  TRINITY_DIRECT_ANSWER_STAGE
} from './trinityDirectAnswerMode.js';
import {
  getTrinitySelfHealingMitigation,
  noteTrinityMitigationOutcome,
  recordTrinityStageFailure,
  type TrinitySelfHealingAction,
  type TrinitySelfHealingStage
} from '@services/selfImprove/selfHealingV2.js';
import { getKillSwitchStatus } from '@services/incidentResponse/killSwitch.js';

async function recordAuthorizedTrinityStageFailure(
  params: Parameters<typeof recordTrinityStageFailure>[0],
  disableOptionalSideEffects: TrinityRunOptions['disableOptionalSideEffects']
): Promise<TrinitySelfHealingAction | null> {
  if (disableOptionalSideEffects) return null;
  const controls = await getKillSwitchStatus();
  throwIfRequestAborted();
  if (controls.frozen || controls.autonomyLevel < 3) return null;
  return recordTrinityStageFailure(params);
}

const MIN_ESCALATION_BUDGET_MS = 5000;
const EXACT_LITERAL_DISPATCH_MODULE = 'exact-literal-dispatcher';
const EXACT_LITERAL_DISPATCH_STAGE = 'EXACT-LITERAL-DISPATCH';
const EXACT_LITERAL_AUDIT_FLAG = 'EXACT_LITERAL_SHORTCUT_ACTIVE';
const DEFAULT_TRINITY_CLEAR_AUDIT_TIMEOUT_MS = 3_000;
const DEFAULT_TRINITY_JUDGED_FEEDBACK_TIMEOUT_MS = 750;
const DEFAULT_TRINITY_DIRECT_ANSWER_RECOVERY_TIMEOUT_MS = 8_000;
const OPTIONAL_SIDE_EFFECTS_DISABLED_REASON = 'disabled_by_caller';
// Wrapped requests and dots inside version/file names retain their code cue.
const EXPLICIT_CODE_PRESENTATION_REQUEST =
  /\b(?:write|generate|return|provide|show|give)\b(?:[^.!?]|\.(?=\S)){0,120}\b(?:code|script|snippet)\b/iu;
const CODE_PRESENTATION_OUTPUT =
  /^ {0,3}(?:`{3,}[^`\r\n]*|~{3,}[^\r\n]*)$|^(?: {4}|\t)[ \t]*\S|^[ \t]*[A-Za-z_$][\w.$]*\(/mu;
const SENSITIVE_AUDIT_CONTENT_REDACTED = '[SENSITIVE_CONTEXT_REDACTED]';
const SENSITIVE_AUDIT_CONTENT_REDACTED_FLAG = 'SENSITIVE_CONTEXT_AUDIT_CONTENT_REDACTED';

function buildDisabledJudgedFeedback(): NonNullable<TrinityResult['judgedFeedback']> {
  return {
    enabled: false,
    attempted: false,
    source: 'clear_audit',
    reason: OPTIONAL_SIDE_EFFECTS_DISABLED_REASON
  };
}

async function runOptionalJudgedFeedback(
  options: TrinityRunOptions,
  operation: () => Promise<NonNullable<TrinityResult['judgedFeedback']>>
): Promise<NonNullable<TrinityResult['judgedFeedback']>> {
  if (options.disableOptionalSideEffects) {
    return buildDisabledJudgedFeedback();
  }

  try {
    return await operation();
  } catch (error) {
    throwIfRequestAborted();
    return {
      enabled: true,
      attempted: false,
      source: 'clear_audit',
      reason: isAbortError(error) ? 'timed_out' : `failed:${resolveErrorMessage(error)}`
    };
  }
}

const MAX_TRINITY_INTEGRITY_DIAGNOSTIC_CHARS = 120;
const MAX_TRINITY_INTEGRITY_ISSUES = 8;

function normalizeTrinityIntegrityDiagnosticString(value: unknown): string | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }

  const normalized = value
    .normalize('NFKC')
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .slice(0, MAX_TRINITY_INTEGRITY_DIAGNOSTIC_CHARS);
  return normalized.length > 0 ? normalized : undefined;
}

function combineTrinityTokenUsage(
  primary: TrinityMetaTokens | undefined,
  repair: TrinityMetaTokens | undefined
): TrinityMetaTokens | undefined {
  if (!primary && !repair) {
    return undefined;
  }
  return {
    prompt_tokens: (primary?.prompt_tokens ?? 0) + (repair?.prompt_tokens ?? 0),
    completion_tokens:
      (primary?.completion_tokens ?? 0) + (repair?.completion_tokens ?? 0),
    total_tokens: (primary?.total_tokens ?? 0) + (repair?.total_tokens ?? 0),
  };
}

function isInternalArchitecturalMode(prompt: string): boolean {
  const keywords = ['system directive', 'internal', 'evaluate', 'architectural'];
  const normalized = prompt.toLowerCase();
  return keywords.some(k => normalized.includes(k));
}

// Re-export public types so callers import from trinity.js only
export type {
  GamingEvidenceSelection,
  GamingPatchSelection,
  TrinityResult,
  TrinityRunOptions,
  TrinityDryRunPreview,
  TrinityCapabilityFlags,
  TrinityToolBackedCapabilities,
  TrinityOutputControls,
  TrinityReasoningHonesty,
  TrinityPipelineDebug,
  TrinityAnswerMode,
  TrinityRequestedVerbosity,
  TrinityStructuredOutputContract
} from './trinityTypes.js';

function buildDryRunTrinityResult(
  requestId: string,
  dryRunPreview: TrinityDryRunPreview,
  memoryContext: ReturnType<typeof getMemoryContext>,
  auditConfig: ReturnType<typeof getAuditSafeConfig>,
  auditFlags: string[],
  memoryScoreSummary: { maxScore: number; averageScore: number },
  gpt5Used: boolean,
  capabilityFlags: TrinityCapabilityFlags,
  outputControls: TrinityOutputControls,
  tier: Tier,
  reasoningConfig: TrinityReasoningConfig,
  budgetUsed?: number,
  budgetLimit?: number,
  internalMode?: boolean,
  clarificationAllowed?: boolean
): TrinityResult {
  const msg = getTrinityMessages();
  return {
    result: msg.dry_run_result_message,
    module: 'dry_run',
    activeModel: 'dry_run',
    fallbackFlag: false,
    routingStages: dryRunPreview.routingPlan,
    gpt5Used,
    gpt5Model: dryRunPreview.gpt5ModelCandidate,
    dryRun: true,
    dryRunPreview,
    fallbackSummary: {
      intakeFallbackUsed: false,
      gpt5FallbackUsed: false,
      finalFallbackUsed: false,
      fallbackReasons: [msg.dry_run_no_invocation_reason]
    },
    auditSafe: {
      mode: auditConfig.auditSafeMode,
      overrideUsed: !!auditConfig.explicitOverride,
      overrideReason: auditConfig.overrideReason,
      auditFlags,
      processedSafely: true
    },
    memoryContext: {
      entriesAccessed: memoryContext.relevantEntries.length,
      contextSummary: memoryContext.contextSummary,
      memoryEnhanced: memoryContext.relevantEntries.length > 0,
      maxRelevanceScore: memoryScoreSummary.maxScore,
      averageRelevanceScore: memoryScoreSummary.averageScore
    },
    taskLineage: {
      requestId,
      logged: false
    },
    meta: {
      tokens: undefined,
      id: requestId,
      created: Date.now()
    },
    capabilityFlags,
    outputControls,
    tierInfo: tier ? {
      tier,
      reasoningEffort: reasoningConfig.effort,
      reflectionApplied: false,
      invocationsUsed: budgetUsed ?? 0,
      invocationBudget: budgetLimit ?? 0,
      internalMode,
      clarificationAllowed
    } : undefined
  };
}

function getNextTier(tier: Tier): Tier {
  if (tier === 'simple') return 'complex';
  return 'critical';
}

function logCoreExecution(event: string, context: Record<string, unknown>): void {
  logger.info(`[core] ${event}`, {
    module: 'ARCANOS:CORE',
    ...context
  });
}

function normalizeTraceString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;
}

function buildStageTracePhase(stage: string, status: 'started' | 'completed' | 'failed'): string {
  if (stage === 'intake') {
    return status === 'started' ? 'intake_started' : status === 'completed' ? 'intake_completed' : 'intake_failed';
  }

  if (stage === 'reasoning') {
    return status === 'started'
      ? 'model_request_started'
      : status === 'completed'
      ? 'model_response_received'
      : 'model_request_failed';
  }

  if (stage === 'direct-answer-recovery') {
    return status === 'started'
      ? 'fallback_model_request_started'
      : status === 'completed'
      ? 'fallback_model_response_received'
      : 'fallback_model_request_failed';
  }

  if (stage === 'model-validation' && status === 'completed') {
    return 'gpt_config_loaded';
  }

  return `${stage}_${status}`;
}

function resolveRuntimeTimeoutPhase(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) {
    return undefined;
  }

  const candidate = error as Record<string, unknown>;
  return (
    normalizeTraceString(candidate.timeoutPhase) ??
    normalizeTraceString(candidate.trinityStage) ??
    normalizeTraceString(candidate.stage)
  );
}

function shouldEmitCoreRuntimeTrace(sourceEndpoint: string | undefined): boolean {
  if (!sourceEndpoint) {
    return false;
  }

  return sourceEndpoint.includes('arcanos-core') || sourceEndpoint.startsWith('api-arcanos');
}

function annotateRuntimeStageError(error: unknown, metadata: {
  stage: string;
  elapsedMs?: number;
  remainingBudgetMs?: number;
  timeoutMs?: number;
  recoveryFromStage?: string;
}): void {
  if (typeof error !== 'object' || error === null || !Object.isExtensible(error)) {
    return;
  }

  const candidate = error as Record<string, unknown>;
  candidate.trinityStage = metadata.stage;
  candidate.timeoutPhase = metadata.recoveryFromStage
    ? `${metadata.recoveryFromStage}.${metadata.stage}`
    : metadata.stage;
  if (typeof metadata.elapsedMs === 'number') {
    candidate.trinityStageElapsedMs = metadata.elapsedMs;
  }
  if (typeof metadata.remainingBudgetMs === 'number') {
    candidate.remainingBudgetMs = metadata.remainingBudgetMs;
  }
  if (typeof metadata.timeoutMs === 'number') {
    candidate.timeoutMs = metadata.timeoutMs;
  }
  if (metadata.recoveryFromStage) {
    candidate.recoveryFromStage = metadata.recoveryFromStage;
  }
}

function emitTrinityRuntimeTrace(params: {
  requestId: string;
  sourceEndpoint?: string;
  stage: string;
  phase: string;
  startedAt: number;
  runtimeBudget: RuntimeBudget;
  timeoutMs?: number;
  degradedReason?: string;
  error?: unknown;
  level?: 'info' | 'warn' | 'error';
}): void {
  const aiExecutionContext = getAiExecutionContext();
  const sourceEndpoint = params.sourceEndpoint ?? normalizeTraceString(aiExecutionContext?.sourceName);
  if (!shouldEmitCoreRuntimeTrace(sourceEndpoint)) {
    return;
  }

  const payload = {
    module: 'ARCANOS:CORE',
    traceId: normalizeTraceString(aiExecutionContext?.traceId) ?? null,
    requestId: params.requestId,
    gptId: 'arcanos-core',
    action: 'query',
    route: 'core',
    sourceEndpoint,
    stage: params.stage,
    phase: params.phase,
    elapsedMs: Math.max(0, Date.now() - params.startedAt),
    remainingBudgetMs: getSafeRemainingMs(params.runtimeBudget),
    timeoutMs: typeof params.timeoutMs === 'number' ? Math.trunc(params.timeoutMs) : null,
    degradedReason: params.degradedReason ?? null,
    timeoutPhase: resolveRuntimeTimeoutPhase(params.error) ?? (params.level === 'warn' ? params.stage : null),
    ...(params.error ? { error: resolveErrorMessage(params.error) } : {})
  };

  if (params.level === 'warn') {
    logger.warn('core.runtime.trace', payload);
    return;
  }
  if (params.level === 'error') {
    logger.error('core.runtime.trace', payload);
    return;
  }

  logger.info('core.runtime.trace', payload);
}

function resolveAuxiliaryStageTimeoutMs(
  envName: string,
  fallbackMs: number,
  runtimeBudget: RuntimeBudget
): number {
  const configuredTimeoutMs = Number.parseInt(process.env[envName] ?? '', 10);
  const normalizedConfiguredTimeoutMs =
    Number.isFinite(configuredTimeoutMs) && configuredTimeoutMs > 0
      ? Math.trunc(configuredTimeoutMs)
      : fallbackMs;
  const remainingBudgetMs = getSafeRemainingMs(runtimeBudget);
  const remainingRequestMs = getRequestRemainingMs();

  return Math.max(
    1,
    Math.min(
      normalizedConfiguredTimeoutMs,
      remainingBudgetMs,
      remainingRequestMs ?? remainingBudgetMs
    )
  );
}

async function runLoggedStage<T>(params: {
  requestId: string;
  stage: string;
  runtimeBudget: RuntimeBudget;
  operation: () => Promise<T>;
  timeoutMs?: number;
  sourceEndpoint?: string;
  preserveAggregateAbortContext?: boolean;
  redactErrorDetails?: boolean;
  onStage?: TrinityRunOptions['onStage'];
  gamingGuideIntakePolicy?: TrinityRunOptions['gamingGuideIntakePolicy'];
}): Promise<T> {
  throwIfRequestAborted();
  const preserveAggregateAbortContext =
    params.preserveAggregateAbortContext === true && getRequestAbortSignal() !== undefined;
  const startedAt = Date.now();
  const remainingBudgetAtStartMs = getSafeRemainingMs(params.runtimeBudget);
  // Never forward the exception, arbitrary codes, or provider-supplied prose.
  function classifyIntakeFailure(error: unknown, timedOut?: boolean): GamingIntakeFailure {
    if (timedOut) return 'timeout';
    if (!error || typeof error !== 'object' || !('code' in error)) return 'unknown';
    switch (error.code) {
      case 'GAMING_INTAKE_INVALID_CARD': return 'invalid_card';
      case 'GAMING_PROVIDER_EMPTY_RESPONSE': return 'empty';
      case 'OPENAI_COMPLETION_INCOMPLETE': return 'incomplete';
      case 'OPENAI_RESPONSE_LEGACY_CONVERSION_ERROR': return 'conversion';
      case 'OPENAI_COMPLETION_UNUSABLE_OUTPUT': {
        const reason = 'reason' in error ? error.reason : undefined;
        return reason === 'refusal' || reason === 'tool_output' || reason === 'nonterminal_message'
          || reason === 'commentary_only' ? reason : 'unusable';
      }
      default: return 'unknown';
    }
  }
  const observeStage = (phase: 'started' | 'completed' | 'failed', timedOut?: boolean, error?: unknown) => {
    if (!params.onStage) return;
    try {
      params.onStage(Object.freeze({
        stage: params.stage,
        phase,
        elapsedMs: Date.now() - startedAt,
        remainingBudgetMs: getSafeRemainingMs(params.runtimeBudget),
        requestRemainingMs: getRequestRemainingMs() ?? null,
        ...(phase === 'failed' && params.stage === 'intake' && params.gamingGuideIntakePolicy === 'compact-v1'
          ? { intakeFailure: classifyIntakeFailure(error, timedOut) } : {}),
        ...(timedOut ? { timedOut: true } : {})
      }));
    } catch {
      logger.warn('Trinity stage observer failed.', {
        module: 'ARCANOS:CORE', requestId: params.requestId, stage: params.stage
      });
    }
  };
  observeStage('started');
  logCoreExecution(`before ${params.stage}`, {
    requestId: params.requestId,
    timeoutMs: params.timeoutMs,
    remainingBudgetMs: remainingBudgetAtStartMs
  });
  emitTrinityRuntimeTrace({
    requestId: params.requestId,
    sourceEndpoint: params.sourceEndpoint,
    stage: params.stage,
    phase: buildStageTracePhase(params.stage, 'started'),
    startedAt,
    runtimeBudget: params.runtimeBudget,
    timeoutMs: params.timeoutMs
  });

  try {
    const result =
      typeof params.timeoutMs === 'number' && !preserveAggregateAbortContext
        ? await runWithRequestAbortTimeout(
            {
              timeoutMs: params.timeoutMs,
              requestId: params.requestId,
              parentSignal: getRequestAbortSignal(),
              abortMessage: `Trinity ${params.stage} timed out after ${params.timeoutMs}ms`
            },
            params.operation
          )
        : await params.operation();

    throwIfRequestAborted();

    const durationMs = Date.now() - startedAt;
    logCoreExecution(`after ${params.stage}`, {
      requestId: params.requestId,
      durationMs,
      remainingBudgetMs: getSafeRemainingMs(params.runtimeBudget)
    });
    emitTrinityRuntimeTrace({
      requestId: params.requestId,
      sourceEndpoint: params.sourceEndpoint,
      stage: params.stage,
      phase: buildStageTracePhase(params.stage, 'completed'),
      startedAt,
      runtimeBudget: params.runtimeBudget,
      timeoutMs: params.timeoutMs
    });
    observeStage('completed');
    return result;
  } catch (error) {
    const durationMs = Date.now() - startedAt;
    const remainingBudgetMs = getSafeRemainingMs(params.runtimeBudget);
    annotateRuntimeStageError(error, {
      stage: params.stage,
      elapsedMs: durationMs,
      remainingBudgetMs,
      timeoutMs: params.timeoutMs
    });
    const diagnosticError = params.redactErrorDetails
      ? new Error('Sensitive-context generation failed.')
      : error;
    logger.warn(`[core] ${params.stage} failed`, {
      module: 'ARCANOS:CORE',
      requestId: params.requestId,
      durationMs,
      remainingBudgetMs,
      timeoutMs: params.timeoutMs,
      timeoutPhase: resolveRuntimeTimeoutPhase(error),
      error: resolveErrorMessage(diagnosticError)
    });
    emitTrinityRuntimeTrace({
      requestId: params.requestId,
      sourceEndpoint: params.sourceEndpoint,
      stage: params.stage,
      phase: buildStageTracePhase(params.stage, 'failed'),
      startedAt,
      runtimeBudget: params.runtimeBudget,
      timeoutMs: params.timeoutMs,
      error: diagnosticError,
      level: 'warn'
    });
    observeStage('failed', isAbortError(error), error);
    throw error;
  }
}

function buildTrinityResult(
  finalText: string,
  actualModel: string,
  requestId: string,
  routingStages: string[],
  gpt5Used: boolean,
  gpt5ModelUsed: string | undefined,
  gpt5Error: string | undefined,
  fallbackSummary: TrinityResult['fallbackSummary'],
  auditConfig: ReturnType<typeof getAuditSafeConfig>,
  auditFlags: string[],
  finalProcessedSafely: boolean,
  memoryContext: ReturnType<typeof getMemoryContext>,
  memoryScoreSummary: { maxScore: number; averageScore: number },
  usage: TrinityResult['meta']['tokens'],
  responseId: string | undefined,
  created: number | undefined,
  capabilityFlags: TrinityCapabilityFlags,
  outputControls: TrinityOutputControls,
  reasoningHonesty?: TrinityReasoningHonesty,
  reasoningLedger?: TrinityResult['reasoningLedger'],
  clearAudit?: ClearAuditResult
): TrinityResult {
  const result: TrinityResult = {
    result: finalText,
    module: actualModel,
    activeModel: actualModel,
    fallbackFlag: fallbackSummary.intakeFallbackUsed || fallbackSummary.gpt5FallbackUsed || fallbackSummary.finalFallbackUsed,
    routingStages,
    gpt5Used,
    gpt5Model: gpt5ModelUsed,
    gpt5Error,
    dryRun: false,
    fallbackSummary,
    auditSafe: {
      mode: auditConfig.auditSafeMode,
      overrideUsed: !!auditConfig.explicitOverride,
      overrideReason: auditConfig.overrideReason,
      auditFlags,
      processedSafely: finalProcessedSafely
    },
    memoryContext: {
      entriesAccessed: memoryContext.relevantEntries.length,
      contextSummary: memoryContext.contextSummary,
      memoryEnhanced: memoryContext.relevantEntries.length > 0,
      maxRelevanceScore: memoryScoreSummary.maxScore,
      averageRelevanceScore: memoryScoreSummary.averageScore
    },
    taskLineage: {
      requestId,
      logged: true
    },
    meta: {
      tokens: usage ?? undefined,
      id: responseId ?? requestId,
      created: created ?? Date.now()
    },
    capabilityFlags,
    outputControls,
    reasoningHonesty,
    reasoningLedgerStored: !!reasoningLedger,
    reasoningLedger,
    clearAudit
  };

  if (clearAudit) {
    const latencyFactor = 1.0; // Placeholder
    result.confidence = (clearAudit.overall / 5) * latencyFactor;
  }

  return result;
}

function buildSingleModelAuditLogEntry(
  requestId: string,
  prompt: string,
  finalText: string,
  auditConfig: ReturnType<typeof getAuditSafeConfig>,
  memoryContext: ReturnType<typeof getMemoryContext>,
  modelUsed: string,
  processedSafely: boolean,
  auditFlags: string[]
): AuditLogEntry {
  return {
    timestamp: new Date().toISOString(),
    requestId,
    endpoint: getTrinityMessages().audit_endpoint_name,
    auditSafeMode: auditConfig.auditSafeMode,
    overrideUsed: !!auditConfig.explicitOverride,
    overrideReason: auditConfig.overrideReason,
    inputSummary: createAuditSummary(prompt),
    outputSummary: createAuditSummary(finalText),
    modelUsed,
    gpt5Delegated: false,
    memoryAccessed: memoryContext.accessLog,
    processedSafely,
    auditFlags
  };
}

function buildExactLiteralTrinityResult(params: {
  literal: string;
  requestId: string;
  created: number;
  routingStages: string[];
  auditConfig: ReturnType<typeof getAuditSafeConfig>;
  auditFlags: string[];
  finalProcessedSafely: boolean;
  memoryContext: ReturnType<typeof getMemoryContext>;
  memoryScoreSummary: { maxScore: number; averageScore: number };
  capabilityFlags: TrinityCapabilityFlags;
  outputControls: TrinityOutputControls;
  tier: Tier;
  reasoningConfig: TrinityReasoningConfig;
  budgetLimit: number;
  internalMode: boolean;
  clarificationAllowed: boolean;
}): TrinityResult {
  return {
    result: params.literal,
    module: EXACT_LITERAL_DISPATCH_MODULE,
    activeModel: EXACT_LITERAL_DISPATCH_MODULE,
    fallbackFlag: false,
    routingStages: params.routingStages,
    gpt5Used: false,
    dryRun: false,
    fallbackSummary: {
      intakeFallbackUsed: false,
      gpt5FallbackUsed: false,
      finalFallbackUsed: false,
      fallbackReasons: []
    },
    auditSafe: {
      mode: params.auditConfig.auditSafeMode,
      overrideUsed: !!params.auditConfig.explicitOverride,
      overrideReason: params.auditConfig.overrideReason,
      auditFlags: params.auditFlags,
      processedSafely: params.finalProcessedSafely
    },
    memoryContext: {
      entriesAccessed: params.memoryContext.relevantEntries.length,
      contextSummary: params.memoryContext.contextSummary,
      memoryEnhanced: params.memoryContext.relevantEntries.length > 0,
      maxRelevanceScore: params.memoryScoreSummary.maxScore,
      averageRelevanceScore: params.memoryScoreSummary.averageScore
    },
    taskLineage: {
      requestId: params.requestId,
      logged: true
    },
    meta: {
      tokens: undefined,
      id: params.requestId,
      created: params.created
    },
    capabilityFlags: params.capabilityFlags,
    outputControls: params.outputControls,
    tierInfo: {
      tier: params.tier,
      reasoningEffort: params.reasoningConfig.effort,
      reflectionApplied: false,
      invocationsUsed: 0,
      invocationBudget: params.budgetLimit,
      internalMode: params.internalMode,
      clarificationAllowed: params.clarificationAllowed
    }
  };
}

/** What the caller of a Gaming answer knows of its evidence. Server-owned, and read only where the caller decides the answer by it. */
export interface TrinityGamingEvidenceOptions {
  /** Whether the answer makes a claim that a rule recognizes and that no page line it cites prints. */
  gamingClaimsBeyondEvidence?: (answer: string, recognized: (text: string) => boolean) => boolean;
}
// A page cannot attest to what this service did. A text that names it is no report of a page.
const OWN_SERVICE_NAME = /\b(?:arcanos|chatgpt)\b/iu;

/** Fail closed on explicit echoes of the internal presentation review. */
function assertGamingPresentationOutputIsPublic(text: string): void {
  const internalHeading = /^[\s#*_>-]*Gaming CLEAR(?: Presentation)? (?:draft|checklist|review|scores?)(?:\s*[:*_#]|[ \t]*$)/iu;
  if (text.includes(GAMING_CLEAR_PRESENTATION_POLICY_VERSION)
    || text.split(/\r\n?|[\n\v\f\x1c-\x1e\x85\u2028\u2029]/u).some(line => internalHeading.test(line))) {
    throw new TrinityStructuredOutputError('private_output');
  }
}

/**
 * Preserve exact-output integrity while allowing a capability limitation inserted
 * by server-owned honesty enforcement. A provider-supplied fallback splice is still invalid.
 */
function validateGamingPresentationIntegrity(
  input: Parameters<typeof validateTrinityAnswerIntegrity>[0],
  providerText: string,
  honestyBlockedClaim: boolean,
  preLimitationCandidate?: string,
  /** Every part of the answer has steps of its own, so a list may count from 1 again. What a step says is decided by its evidence. */
  evidenceText = false
): ReturnType<typeof validateTrinityAnswerIntegrity> {
  const issues = new Set(validateTrinityAnswerIntegrity(input).issues);
  if (preLimitationCandidate) {
    for (const issue of validateTrinityAnswerIntegrity({ ...input, text: preLimitationCandidate }).issues) {
      issues.add(issue);
    }
  }
  if (honestyBlockedClaim && issues.has('fallback_spliced_mid_answer')
    && !validateTrinityAnswerIntegrity({ ...input, text: providerText }).issues.includes('fallback_spliced_mid_answer')) {
    issues.delete('fallback_spliced_mid_answer');
  }
  if (evidenceText) issues.delete('broken_numbering');
  return { valid: issues.size === 0, issues: [...issues] };
}

/**
 * Universal Trinity pipeline - Core AI processing workflow for ARCANOS
 *
 * directAnswerPreservePresentation is honored only for
 * `backstage-booker.generateBooking`; honesty and integrity checks still apply.
 *
 * @param client - OpenAI client instance for API communication
 * @param prompt - User input prompt to process
 * @param sessionId - Optional session identifier for context continuity
 * @param overrideFlag - Optional audit-safe override flag for special handling
 * @param options - Optional execution options (e.g., dry run preview)
 * @param runtimeBudget - Shared worker runtime budget; Trinity must operate within this budget
 * @returns Promise<TrinityResult> - Comprehensive result with AI response and metadata
 */
export async function runThroughBrain(
  client: OpenAI,
  prompt: string,
  sessionId?: string,
  overrideFlag?: string,
  options: TrinityRunOptions & TrinityGamingEvidenceOptions = {},
  runtimeBudget: RuntimeBudget = createRuntimeBudget(),
  internalContext?: { escalated: boolean; originalTier: Tier }
): Promise<TrinityResult> {
  throwIfRequestAborted();
  assertBudgetAvailable(runtimeBudget);

  const requestId = generateRequestId('trinity');
  const routingStages: string[] = [];
  const gpt5Used = true;
  const start = Date.now();
  const effectiveMemorySessionId = options.memorySessionId ?? sessionId;
  const effectiveTokenAuditSessionId = options.tokenAuditSessionId ?? sessionId;
  const gamingGuideIntakePolicy = resolveGamingGuideIntakeEndpointPolicy(
    options.gamingGuideIntakePolicy, options.sourceEndpoint
  );
  const gamingPresentationPolicy = resolveGamingPresentationPolicy(options.gamingPresentationPolicy, options.sourceEndpoint);
  const reviewGamingClaim = gamingPresentationPolicy && gamingGuideIntakePolicy
    && typeof options.reviewGamingClaim === 'function' ? options.reviewGamingClaim : undefined;
  const { gamingPatchSelection, gamingGameplaySelection, gamingProseCitations, gamingEvidenceClaims, finalOutputContract } = options;
  const gamingFactSelection = gamingGameplaySelection ?? gamingPatchSelection;
  const gamingSelection = gamingFactSelection ?? gamingEvidenceClaims ?? gamingProseCitations;
  // Only model prose is reviewed. A closed selection keeps its own checks.
  const gamingEvidenceReview = Boolean(gamingPresentationPolicy) && options.gamingEvidenceReview === true
    && !gamingFactSelection && !gamingEvidenceClaims;
  // Text that Trinity neither rewrites nor extends: the caller decides it by its evidence, statement by statement or as printed.
  const gamingEvidenceText = gamingEvidenceReview
    || Boolean(gamingPresentationPolicy) && options.gamingPrintedEvidence === true && Boolean(gamingFactSelection);
  const gamingFormat = gamingEvidenceClaims ? 'gaming_evidence_claims_v1' : gamingProseCitations ? 'gaming_prose_citations_v1'
    : gamingGameplaySelection ? 'gaming_gameplay_selection_v1' : 'gaming_patch_selection_v1';
  // Selection is an internal carrier, never a public structured-output contract.
  // Only patch selection can use publisher review. Gameplay keeps both ordinary honesty passes.
  if (gamingSelection !== undefined && (!gamingGuideIntakePolicy || !gamingPresentationPolicy || finalOutputContract
    || [gamingGameplaySelection, gamingPatchSelection, gamingProseCitations, gamingEvidenceClaims].filter(Boolean).length !== 1
    || (gamingPatchSelection ? !reviewGamingClaim : options.reviewGamingClaim !== undefined
      || options.sourceEndpoint !== 'arcanos-gaming.guide')
    || options.coreAuthorityOutputPolicy || options.preserveOriginalRequestContext
    || typeof gamingSelection?.render !== 'function'
    || typeof gamingSelection.instructions !== 'string' || !gamingSelection.instructions.trim()
    || typeof gamingSelection.sourceCatalog !== 'string' || !gamingSelection.sourceCatalog.trim()
    || gamingSelection.format?.type !== 'json_schema'
    || gamingSelection.format.json_schema?.name !== gamingFormat
    || gamingSelection.format.json_schema.strict !== true
    || gamingSelection.format.json_schema.schema?.type !== 'object')) {
    throw new TrinityStructuredOutputError('invalid_contract');
  }
  const gamingPresentationSystemPrompt = gamingPresentationPolicy
    ? buildGamingClearPresentationPolicy(gamingGameplaySelection ? 'gameplay' : gamingEvidenceClaims ? 'passages'
      : Boolean(gamingPatchSelection), Boolean(gamingGuideIntakePolicy)) : undefined;
  const preserveOriginalRequestContext = options.preserveOriginalRequestContext === true;
  const coreOriginalRequest = preserveOriginalRequestContext && !finalOutputContract ? prompt : undefined;
  const hasStatelessCoreContext = coreOriginalRequest !== undefined && options.disableMemoryAccess
    && options.disableOptionalSideEffects && options.redactAuditContent;
  const observeCoreFixtureStage = hasStatelessCoreContext ? options.observeCoreFixtureStage : undefined;
  const observeCoreFixtureHonesty = hasStatelessCoreContext ? options.observeCoreFixtureHonesty : undefined;
  const directAnswerSystemPolicyPrompt = [
    options.directAnswerSystemPolicyPrompt,
    gamingPresentationSystemPrompt,
    coreOriginalRequest !== undefined && !options.directAnswerUntrustedContextPrompt?.trim()
      ? CORE_REPORTED_EVIDENCE_POLICY : undefined
  ].filter(Boolean).join('\n\n') || undefined;
  const trustedPolicyPrompt =
    typeof options.trustedPolicyPrompt === 'string'
    && options.trustedPolicyPrompt.trim().length > 0
      ? options.trustedPolicyPrompt
      : prompt;
  const outputControls = deriveTrinityOutputControls(trustedPolicyPrompt, options);
  const effectiveWordLimit = resolveEffectiveWordLimit(outputControls);
  logCoreExecution('start', {
    requestId,
    sourceEndpoint: options.sourceEndpoint,
    promptLength: prompt.length,
    remainingBudgetMs: getSafeRemainingMs(runtimeBudget)
  });

  // --- Tier detection ---
  const tier = internalContext?.originalTier
    ? getNextTier(internalContext.originalTier)
    : detectTier(trustedPolicyPrompt);
  const reasoningConfig = buildReasoningConfig(tier);
  const maxBudget = getInvocationBudget(tier);
  const budget = new InvocationBudget(maxBudget);
  const capabilityFlags = deriveTrinityCapabilityFlags(options.toolBackedCapabilities);
  // A guide has a narrator and a game can have an assistant. What a cited line prints of them is for the caller's reviews.
  const claimsServiceActivity = (text: string): boolean => {
    const recognized = (statement: string) => gamingProseClaimsServiceActivity(statement, capabilityFlags);
    return options.gamingClaimsBeyondEvidence && !OWN_SERVICE_NAME.test(text)
      ? options.gamingClaimsBeyondEvidence(text, recognized) : recognized(text);
  };
  const structuredOutputValidator = finalOutputContract
    ? createTrinityStructuredOutputValidator(finalOutputContract) : undefined;
  const validateStructuredOutput = structuredOutputValidator
    ? (text: string, honesty: TrinityReasoningHonesty, userPrompt = trustedPolicyPrompt): string => {
        try {
          return structuredOutputValidator(text, capabilityFlags, honesty, {
            userPrompt, outputControls,
          });
        } catch (error) {
          logger.warn('trinity.final_output.integrity_failed', {
            module: 'trinity', operation: 'final-output-integrity', requestId,
            sourceEndpoint: options.sourceEndpoint,
            errorCode: 'TRINITY_STRUCTURED_OUTPUT_INVALID',
            reason: error instanceof TrinityStructuredOutputError ? error.reason : 'invalid_contract',
          });
          throw error;
        }
      }
    : undefined;

  const internalMode = options.internalMode ?? isInternalArchitecturalMode(trustedPolicyPrompt);
  const internalDirective = internalMode ? getInternalArchitecturalEvaluationPrompt() : undefined;
  const clarificationAllowed = !internalMode;
  const directAnswerPreferenceReason = internalMode
    ? null
    : outputControls.answerMode === 'direct'
      ? 'explicit_answer_mode'
      : null;
  const directAnswerUserIntentPrompt =
    typeof options.directAnswerUserIntentPrompt === 'string' &&
    options.directAnswerUserIntentPrompt.trim().length > 0
      ? options.directAnswerUserIntentPrompt.trim()
      : trustedPolicyPrompt;
  // Keep a continuation's presentation without deriving policy, literals,
  // capabilities or limits from earlier messages.
  const hasNoExplicitOutputLimit = outputControls.maxWords === null
    && outputControls.requestedVerbosity !== 'minimal';
  const directAnswerOutputContract = parseTrinityDirectAnswerOutputContract(trustedPolicyPrompt);
  const preserveContinuationPresentation = hasNoExplicitOutputLimit
    && /^(?:continue|go\s+on|keep\s+going)[.!?]*$/iu.test(trustedPolicyPrompt.trim());
  const preserveBookerDirectPresentation = options.sourceEndpoint === 'backstage-booker.generateBooking'
    && options.directAnswerPreservePresentation === true;
  const preserveDirectAnswerPresentation = Boolean(gamingPresentationPolicy) || preserveBookerDirectPresentation
    || (directAnswerOutputContract === null
      && EXPLICIT_CODE_PRESENTATION_REQUEST.test(directAnswerUserIntentPrompt))
    || preserveContinuationPresentation;

  // --- Retry lineage check ---
  registerRetry(requestId);

  const auditConfig = getAuditSafeConfig(trustedPolicyPrompt, overrideFlag);
  logger.info('Trinity audit-safe mode', {
    module: 'trinity', operation: 'audit-safe',
    mode: auditConfig.auditSafeMode ? 'ENABLED' : 'DISABLED',
    tier,
    escalated: !!internalContext?.escalated
  });

  const memoryContext = options.disableMemoryAccess
    ? { relevantEntries: [], contextSummary: 'Backend memory unavailable for this request.', memoryPrompt: '', accessLog: [] }
    : getMemoryContext(trustedPolicyPrompt, effectiveMemorySessionId);
  const relevanceScores = memoryContext.relevantEntries.map(entry => entry.relevanceScore ?? 0);
  const memoryScoreSummary = calculateMemoryScoreSummary(relevanceScores);

  if (options.dryRun) {
    const { userPrompt: auditSafePrompt, auditFlags } = applyAuditSafeConstraints('', prompt, auditConfig);
    const dryRunPreview = buildDryRunPreview(requestId, prompt, auditSafePrompt, capabilityFlags, auditFlags, memoryContext.relevantEntries.length, auditConfig.auditSafeMode, options.dryRunReason, tier === 'simple' ? 'routine' : 'escalation');
    return buildDryRunTrinityResult(
      requestId,
      dryRunPreview,
      memoryContext,
      auditConfig,
      auditFlags,
      memoryScoreSummary,
      gpt5Used,
      capabilityFlags,
      outputControls,
      tier,
      reasoningConfig,
      budget.used(),
      budget.limit(),
      internalMode,
      clarificationAllowed
    );
  }

  const exactLiteralShortcut = gamingPresentationPolicy ? undefined : tryExtractExactLiteralPromptShortcut(trustedPolicyPrompt);
  //audit Assumption: explicit exact-literal prompts should bypass generative model stages to preserve strict caller-visible output contracts; failure risk: queued and direct `/ask` responses add explanatory text or formatting around required literals; expected invariant: recognized exact-literal prompts return the extracted literal verbatim and skip model invocation; handling strategy: short-circuit before concurrency, OpenAI calls, and translation layers.
  if (exactLiteralShortcut) {
    validateStructuredOutput?.(exactLiteralShortcut.literal, createDefaultTrinityReasoningHonesty());
    const createdAt = Date.now();
    const { auditFlags } = applyAuditSafeConstraints('', prompt, auditConfig);
    routingStages.push(EXACT_LITERAL_DISPATCH_STAGE);
    auditFlags.push(EXACT_LITERAL_AUDIT_FLAG);
    if (options.redactAuditContent) {
      auditFlags.push(SENSITIVE_AUDIT_CONTENT_REDACTED_FLAG);
    }

    const finalProcessedSafely = validateAuditSafeOutput(exactLiteralShortcut.literal, auditConfig);
    if (validateStructuredOutput && !finalProcessedSafely) throw new TrinityStructuredOutputError('unsupported_claim');
    if (!finalProcessedSafely) {
      auditFlags.push('FINAL_OUTPUT_VALIDATION_FAILED');
    }

    const auditLogEntry = buildSingleModelAuditLogEntry(
      requestId,
      options.redactAuditContent ? SENSITIVE_AUDIT_CONTENT_REDACTED : prompt,
      options.redactAuditContent
        ? SENSITIVE_AUDIT_CONTENT_REDACTED
        : exactLiteralShortcut.literal,
      auditConfig,
      memoryContext,
      EXACT_LITERAL_DISPATCH_MODULE,
      finalProcessedSafely,
      auditFlags
    );
    logAITaskLineage(auditLogEntry);

    const latencyMs = createdAt - start;
    recordLatency(latencyMs);
    logTrinityTelemetry({
      tier,
      totalTokens: 0,
      downgradeDetected: false,
      latencyMs,
      reflectionApplied: false,
      requestId
    });
    recordRun(!!internalContext?.escalated);

    const shortcutResult = buildExactLiteralTrinityResult({
      literal: exactLiteralShortcut.literal,
      requestId,
      created: createdAt,
      routingStages,
      auditConfig,
      auditFlags,
      finalProcessedSafely,
      memoryContext,
      memoryScoreSummary,
      capabilityFlags,
      outputControls,
      tier,
      reasoningConfig,
      budgetLimit: budget.limit(),
      internalMode,
      clarificationAllowed
    });
    shortcutResult.judgedFeedback = await runOptionalJudgedFeedback(
      options,
      () => runLoggedStage({
          requestId,
          stage: 'judged-feedback',
          runtimeBudget,
          preserveAggregateAbortContext: options.preserveAggregateAbortContext,
          timeoutMs: resolveAuxiliaryStageTimeoutMs(
            'TRINITY_JUDGED_FEEDBACK_TIMEOUT_MS',
            DEFAULT_TRINITY_JUDGED_FEEDBACK_TIMEOUT_MS,
            runtimeBudget
          ),
          operation: () =>
            recordTrinityJudgedFeedback({
              requestId,
              prompt,
              response: exactLiteralShortcut.literal,
              tier,
              sessionId: effectiveMemorySessionId,
              sourceEndpoint: options.sourceEndpoint,
              internalMode,
              remainingBudgetMs: getSafeRemainingMs(runtimeBudget)
            })
        })
    );
    logCoreExecution('returning result', {
      requestId,
      sourceEndpoint: options.sourceEndpoint,
      durationMs: Date.now() - start,
      module: shortcutResult.module
    });
    return markFinalizedPublicAnswer(shortcutResult);
  }

  // Validate final authority before helper work, while deterministic shortcuts stay provider-free.
  const configuredFinalAuthority = resolveGenerativeModel('final', options.directAnswerModelOverride);

  // --- Concurrency governor + watchdog ---
  let releaseTierSlot: (() => void) | undefined;
  let observedReasoningUsage: TrinityReasoningUsage | undefined;
  let reasoningUsageRecorded = false;
  try {
    const activeAbortContext = getRequestAbortContext();
    const runtimeDeadlineAt = BUDGET_DISABLED
      ? Number.POSITIVE_INFINITY
      : runtimeBudget.hardDeadline - runtimeBudget.safetyBuffer;
    const admissionDeadlineAt = Math.min(
      runtimeDeadlineAt,
      activeAbortContext?.deadlineAt ?? Number.POSITIVE_INFINITY
    );
    [releaseTierSlot] = await acquireTierSlot(tier, {
      signal: activeAbortContext?.signal,
      deadlineAt: admissionDeadlineAt
    });
    throwIfRequestAborted();

    const { watchdog, tierSoftCap, effectiveLimit } = createTrinityWatchdog(
      tier,
      runtimeBudget,
      getTrinityReasoningModel(),
      options.watchdogModelTimeoutMs,
      Math.min(
        options.directAnswerIntegrityRepair?.timeoutMs ?? 0,
        TRINITY_INTEGRITY_REPAIR_TIMEOUT_MAX_MS
      )
    );
    const modelStageTimeoutMs = options.modelStageTimeoutMs ?? options.watchdogModelTimeoutMs;
    const stageTimeoutOverrideMs =
      typeof modelStageTimeoutMs === 'number' &&
      Number.isFinite(modelStageTimeoutMs) &&
      modelStageTimeoutMs > 0
        ? Math.max(1, Math.min(Math.trunc(modelStageTimeoutMs), effectiveLimit))
        : undefined;
    const resolveModelStageTimeoutMs = (stage: Parameters<NonNullable<TrinityRunOptions['resolveModelStageTimeoutMs']>>[0]) => {
      if (!options.resolveModelStageTimeoutMs) return stageTimeoutOverrideMs;
      const remainingWatchdogMs = Math.max(0, effectiveLimit - watchdog.elapsed());
      const additionalDownstreamReserveMs = tier === 'critical' && stage !== 'final' && stage !== 'direct-answer'
        ? resolveReflectionTimeoutMs(runtimeBudget) : 0;
      const allocatedTimeoutMs = options.resolveModelStageTimeoutMs(stage, runtimeBudget, remainingWatchdogMs, additionalDownstreamReserveMs);
      const effectiveTimeoutMs = Math.min(Math.trunc(allocatedTimeoutMs), remainingWatchdogMs, getSafeRemainingMs(runtimeBudget));
      if (!Number.isFinite(effectiveTimeoutMs) || effectiveTimeoutMs <= 0) {
        throw Object.assign(createAbortError('Model stage budget exhausted.'), { timeoutPhase: stage });
      }
      return effectiveTimeoutMs;
    };
    const checkWatchdog = () => {
      throwIfRequestAborted();
      assertBudgetAvailable(runtimeBudget);
      watchdog.check();
    };

    const { userPrompt: auditSafePrompt, auditFlags } = applyAuditSafeConstraints('', prompt, auditConfig);
    const cognitiveDomain = options.cognitiveDomain;
    const selfHealingMitigation = getTrinitySelfHealingMitigation({
      tier,
      answerMode: outputControls.answerMode
    });
    if (gamingSelection && selfHealingMitigation.bypassFinalStage) {
      throw new TrinityStructuredOutputError('unsupported_claim');
    }
    const withMitigationFailureTracking = async <T>(
      operation: () => Promise<T>,
      stage: TrinitySelfHealingStage | null,
      action: TrinitySelfHealingAction | null,
      mitigationId: number | null
    ): Promise<T> => {
      try {
        return await operation();
      } catch (error) {
        // Caller cancellation is not evidence that a mitigation is ineffective.
        throwIfRequestAborted();
        if (stage && action) {
          noteTrinityMitigationOutcome({
            stage, action, mitigationId, outcome: 'failure', requestId,
            sourceEndpoint: options.sourceEndpoint
          });
        }
        throw error;
      }
    };
    const directAnswerReason =
      directAnswerPreferenceReason ??
      (internalMode
        ? null
        : selfHealingMitigation.forceDirectAnswer
          ? 'self_heal_enable_degraded_mode'
          : resolveTrinityDirectAnswerPreference(trustedPolicyPrompt));
    const shouldPreferDirectAnswerMode = !gamingGuideIntakePolicy && directAnswerReason !== null;

    const completeWithDirectAnswer = async (
      selectionReason: string,
      directAnswerOptions: {
        recovery?: boolean;
        recoveryError?: unknown;
      } = {}
    ): Promise<TrinityResult> => {
      if (!directAnswerOptions.recovery) {
        budget.increment();
      }
      checkWatchdog();

      logger.info('trinity.direct_answer.auto_selected', {
        module: 'trinity',
        operation: directAnswerOptions.recovery ? 'direct-answer-recovery' : 'direct-answer-selection',
        requestId,
        tier,
        reason: selectionReason,
        recovery: directAnswerOptions.recovery ?? false,
        recoveryError: directAnswerOptions.recovery && !options.redactAuditContent
          ? resolveErrorMessage(directAnswerOptions.recoveryError) : undefined
      });

      logArcanosRouting(
        'DIRECT_ANSWER',
        options.directAnswerModelOverride ?? (directAnswerOptions.recovery || tier !== 'simple'
          ? getTrinityFinalEscalationModel() : getTrinityFinalModel()),
        `Tier: ${tier}, Input length: ${prompt.length}, Memory entries: ${memoryContext.relevantEntries.length}, AuditSafe: ${auditConfig.auditSafeMode}`
      );
      if (!routingStages.includes(TRINITY_DIRECT_ANSWER_STAGE)) {
        routingStages.push(TRINITY_DIRECT_ANSWER_STAGE);
      }
      if (!auditFlags.includes(TRINITY_DIRECT_ANSWER_AUDIT_FLAG)) {
        auditFlags.push(TRINITY_DIRECT_ANSWER_AUDIT_FLAG);
      }
      if (directAnswerOptions.recovery && !auditFlags.includes('REASONING_TIMEOUT_DIRECT_ANSWER_FALLBACK')) {
        auditFlags.push('REASONING_TIMEOUT_DIRECT_ANSWER_FALLBACK');
      }

      const recoveryTimeoutMs = directAnswerOptions.recovery
        ? resolveAuxiliaryStageTimeoutMs(
            'TRINITY_DIRECT_ANSWER_RECOVERY_TIMEOUT_MS',
            DEFAULT_TRINITY_DIRECT_ANSWER_RECOVERY_TIMEOUT_MS,
            runtimeBudget
          )
        : undefined;
      let directAnswerOutput: Awaited<ReturnType<typeof runDirectAnswerStage>>;
      try {
        directAnswerOutput = await runLoggedStage({
          requestId,
          stage: directAnswerOptions.recovery ? 'direct-answer-recovery' : 'direct-answer',
          runtimeBudget,
          preserveAggregateAbortContext: options.preserveAggregateAbortContext,
          timeoutMs: recoveryTimeoutMs,
          sourceEndpoint: options.sourceEndpoint,
          redactErrorDetails: options.redactAuditContent,
          operation: () =>
            runDirectAnswerStage(
              client,
              memoryContext.contextSummary,
              auditSafePrompt,
              cognitiveDomain,
              runtimeBudget,
              requestId,
              options.directAnswerModelOverride ?? (directAnswerOptions.recovery || tier !== 'simple'
                ? getTrinityFinalEscalationModel() : getTrinityFinalModel()),
              options.directAnswerTokenLimitOverride,
              resolveModelStageTimeoutMs('direct-answer'),
              options.preserveAggregateAbortContext,
              options.directAnswerTokenCapOverride,
              options.redactAuditContent,
              trustedPolicyPrompt,
              directAnswerSystemPolicyPrompt,
              options.directAnswerUntrustedContextPrompt,
              options.cooperativeModelStageTimeout,
              Boolean(gamingPresentationPolicy)
            )
        });
      } catch (error) {
        if (directAnswerOptions.recovery) {
          annotateRuntimeStageError(error, {
            stage: 'direct-answer-recovery',
            recoveryFromStage: resolveRuntimeTimeoutPhase(directAnswerOptions.recoveryError) ?? 'unknown'
          });
        }
        throw error;
      }
      checkWatchdog();

      const integrityTraceId = normalizeTraceString(
        getAiExecutionContext()?.traceId
      );
      const prepareDirectAnswerCandidate = (candidateText: string) => {
        if (!validateStructuredOutput) assertTrinityFinalOutputIsPublic(candidateText, trustedPolicyPrompt);
        if (gamingPresentationPolicy) assertGamingPresentationOutputIsPublic(candidateText);
        if (validateStructuredOutput) {
          const providerBlocker = classifyTrinityProviderIntegrityBlocker(directAnswerOutput.provider);
          if (providerBlocker) throw new TrinityStructuredOutputError(providerBlocker);
          // Derive request-owned limitations without interpreting JSON keys as
          // assertions. The validator inspects the actual parsed string values.
          const { reasoningHonesty } = prepareTrinityDirectAnswerHonesty({
            candidateText: '', userPrompt: directAnswerUserIntentPrompt, capabilityFlags, outputControls,
          });
          const text = validateStructuredOutput(candidateText, reasoningHonesty, directAnswerUserIntentPrompt);
          return {
            directAnswerReasoningHonesty: reasoningHonesty,
            honestyFilteredFinal: { text, fallbackOnly: false, blocked: false, blockedCategories: [], ruleIds: ['NO_HONESTY_REWRITE' as const] },
            enforcedFinalOutput: { text, removedMetaSections: [], blockedOrRewrittenClaims: [], preLimitationCandidate: undefined },
            finalText: text,
            integrity: { valid: true, issues: [] },
          };
        }
        if (gamingEvidenceReview) {
          // As on the staged path: the review decides every statement, so
          // only the limitations the request itself calls for are derived.
          if (claimsServiceActivity(candidateText)) throw new TrinityStructuredOutputError('unsupported_claim');
          const { reasoningHonesty } = prepareTrinityDirectAnswerHonesty({
            candidateText: '', userPrompt: directAnswerUserIntentPrompt, capabilityFlags, outputControls,
          });
          const text = candidateText.trim();
          return {
            directAnswerReasoningHonesty: reasoningHonesty,
            honestyFilteredFinal: { text, fallbackOnly: false, blocked: false, blockedCategories: [], ruleIds: ['NO_HONESTY_REWRITE' as const] },
            enforcedFinalOutput: { text, removedMetaSections: [], blockedOrRewrittenClaims: [], preLimitationCandidate: undefined },
            finalText: text,
            integrity: validateGamingPresentationIntegrity({
              text, reasoningHonesty,
              expectedNumberedItemCount: options.directAnswerIntegrityRepair?.expectedNumberedItemCount,
              rejectEmptyMarkdownTail: options.directAnswerRejectEmptyMarkdownTail,
            }, candidateText, false),
          };
        }
        const preserveDirectCandidatePresentation = preserveDirectAnswerPresentation
          || (directAnswerOutputContract === null && CODE_PRESENTATION_OUTPUT.test(candidateText));
        const { reasoningHonesty, honestyFiltered } = prepareTrinityDirectAnswerHonesty({
          candidateText,
          userPrompt: directAnswerUserIntentPrompt,
          capabilityFlags,
          outputControls,
          preservePresentation: preserveDirectCandidatePresentation,
          gamingPresentation: Boolean(gamingPresentationPolicy),
          coreOriginalRequest,
        });
        if (coreOriginalRequest && honestyFiltered.blocked && honestyFiltered.fallbackOnly) {
          throw new TrinityStructuredOutputError('unsupported_claim');
        }
        const directOutputEnforcement: Parameters<typeof enforceFinalStageHonestyAndMinimalism>[0] = {
          text: honestyFiltered.text,
          userPrompt: directAnswerUserIntentPrompt,
          capabilityFlags,
          outputControls,
          reasoningHonesty,
          preservePresentation: preserveDirectCandidatePresentation,
          coreOriginalRequest,
          ...(gamingPresentationPolicy ? { gamingClaimBlocks: honestyFiltered.blockedCategories } : {}),
        };
        let enforcedOutput = enforceFinalStageHonestyAndMinimalism(directOutputEnforcement);
        if (coreOriginalRequest && enforcedOutput.preLimitationCandidate === '') {
          throw new TrinityStructuredOutputError('unsupported_claim');
        }
        const preserveDirectOutputPresentation = Boolean(gamingPresentationPolicy) || preserveBookerDirectPresentation
          || (preserveDirectCandidatePresentation
            && (effectiveWordLimit === null || countWords(enforcedOutput.text) <= effectiveWordLimit));
        if (preserveDirectCandidatePresentation && !preserveDirectOutputPresentation) {
          const limitedOutput = enforceFinalStageHonestyAndMinimalism({
            ...directOutputEnforcement, text: enforcedOutput.text, preservePresentation: false,
          });
          enforcedOutput = {
            ...limitedOutput,
            removedMetaSections: [...enforcedOutput.removedMetaSections, ...limitedOutput.removedMetaSections],
            blockedOrRewrittenClaims: [...enforcedOutput.blockedOrRewrittenClaims, ...limitedOutput.blockedOrRewrittenClaims],
          };
        }
        const text = preserveDirectOutputPresentation
          ? enforcedOutput.text
          : applyTrinityDirectAnswerOutputContract(enforcedOutput.text, trustedPolicyPrompt);
        assertTrinityFinalOutputIsPublic(text, trustedPolicyPrompt);
        if (gamingPresentationPolicy && text !== candidateText) assertGamingPresentationOutputIsPublic(text);
        const integrityInput = {
          text,
          reasoningHonesty,
          expectedNumberedItemCount: options.directAnswerIntegrityRepair?.expectedNumberedItemCount,
          rejectEmptyMarkdownTail: options.directAnswerRejectEmptyMarkdownTail,
        };
        return {
          directAnswerReasoningHonesty: reasoningHonesty,
          honestyFilteredFinal: honestyFiltered,
          enforcedFinalOutput: enforcedOutput,
          finalText: text,
          integrity: gamingPresentationPolicy
            ? validateGamingPresentationIntegrity(
                integrityInput, candidateText,
                honestyFiltered.blocked || enforcedOutput.blockedOrRewrittenClaims.length > 0,
                enforcedOutput.preLimitationCandidate
              )
            : validateTrinityAnswerIntegrity(integrityInput)
        };
      };

      const throwDirectAnswerIntegrityFailure = (params: {
        candidateOutput: typeof directAnswerOutput;
        candidateText: string;
        integrityIssues: readonly string[];
        extraDiagnostics?: Record<string, unknown>;
      }): never => {
        const providerCompletion = params.candidateOutput.provider;
        const recovery = directAnswerOptions.recovery === true;
        const trinityStage = recovery ? 'direct-answer-recovery' : 'direct-answer';
        const integrityIssues = params.integrityIssues
          .slice(0, MAX_TRINITY_INTEGRITY_ISSUES);
        const selectionReasonDiagnostic = normalizeTrinityIntegrityDiagnosticString(selectionReason);
        const recoveryFromStage = recovery
          ? normalizeTrinityIntegrityDiagnosticString(
              resolveRuntimeTimeoutPhase(directAnswerOptions.recoveryError) ?? 'unknown'
            )
          : undefined;
        const activeModel = normalizeTrinityIntegrityDiagnosticString(
          params.candidateOutput.activeModel
        );
        const finishReason = normalizeTrinityIntegrityDiagnosticString(providerCompletion?.finishReason);
        const responseStatus = normalizeTrinityIntegrityDiagnosticString(providerCompletion?.responseStatus);
        const incompleteReason = normalizeTrinityIntegrityDiagnosticString(providerCompletion?.incompleteReason);
        const integrityDiagnostics = {
          integrityIssues,
          outputChars: params.candidateText.length,
          ...(selectionReasonDiagnostic ? { selectionReason: selectionReasonDiagnostic } : {}),
          recovery,
          trinityStage,
          ...(recoveryFromStage ? { recoveryFromStage } : {}),
          ...(activeModel ? { activeModel } : {}),
          ...(finishReason ? { finishReason } : {}),
          ...(responseStatus ? { responseStatus } : {}),
          ...(incompleteReason ? { incompleteReason } : {}),
          ...(providerCompletion
            ? {
                incomplete: providerCompletion.incomplete === true,
                emptyOutput: providerCompletion.emptyOutput === true,
                truncated: providerCompletion.truncated === true,
                lengthTruncated: providerCompletion.lengthTruncated === true,
                contentFiltered: providerCompletion.contentFiltered === true
              }
            : {}),
          ...(params.extraDiagnostics ?? {})
        };
        logger.warn('trinity.direct_answer.integrity_failed', {
          module: 'trinity',
          operation: 'direct-answer-integrity',
          requestId,
          traceId: integrityTraceId,
          sourceEndpoint: options.sourceEndpoint,
          errorCode: 'TRINITY_OUTPUT_INTEGRITY_FAILED',
          issues: integrityIssues,
          ...integrityDiagnostics
        });
        const integrityError = new Error('Trinity direct-answer output failed integrity validation.');
        Object.assign(integrityError, {
          code: 'TRINITY_OUTPUT_INTEGRITY_FAILED',
          ...integrityDiagnostics
        });
        throw integrityError;
      };

      let preparedDirectAnswer = prepareDirectAnswerCandidate(
        directAnswerOutput.output
      );
      const providerCompletionBlocker =
        classifyTrinityProviderIntegrityBlocker(directAnswerOutput.provider);
      if (
        providerCompletionBlocker
        && preparedDirectAnswer.integrity.valid
      ) {
        throwDirectAnswerIntegrityFailure({
          candidateOutput: directAnswerOutput,
          candidateText: preparedDirectAnswer.finalText,
          integrityIssues: [],
          extraDiagnostics: {
            repairAttempted: false,
            repairSkippedReason: providerCompletionBlocker,
            repairFailureReason: providerCompletionBlocker,
          },
        });
      }
      let integrityRecoveryMeta: TrinityIntegrityRecoveryMeta | undefined;
      if (!preparedDirectAnswer.integrity.valid) {
        const originalIntegrityIssues = preparedDirectAnswer.integrity.issues
          .slice(0, MAX_TRINITY_INTEGRITY_ISSUES);
        const sourceCodeUnits = auditSafePrompt.length
          + (options.directAnswerUntrustedContextPrompt?.length ?? 0)
          + preparedDirectAnswer.finalText.length;
        const repairDecision = resolveTrinityIntegrityRepairDecision({
          options: directAnswerOptions.recovery || gamingPresentationPolicy
            ? undefined
            : options.directAnswerIntegrityRepair,
          integrity: preparedDirectAnswer.integrity,
          provider: directAnswerOutput.provider,
          outputCodeUnits: directAnswerOutput.output.length,
          sourceCodeUnits,
          primaryCompletionTokens:
            directAnswerOutput.usage?.completion_tokens ?? Number.NaN,
          runtimeRemainingMs: getSafeRemainingMs(runtimeBudget),
          requestRemainingMs: getRequestRemainingMs(),
          repairAttempted: false,
        });
        if (repairDecision.eligible === false) {
          throwDirectAnswerIntegrityFailure({
            candidateOutput: directAnswerOutput,
            candidateText: preparedDirectAnswer.finalText,
            integrityIssues: originalIntegrityIssues,
            extraDiagnostics: {
              originalIntegrityIssues,
              repairedIntegrityIssues: [],
              repairAttempted: false,
              repairSkippedReason: repairDecision.reason,
              repairFailureReason: repairDecision.reason,
            },
          });
        }
        const approvedRepairDecision = repairDecision as Extract<
          typeof repairDecision,
          { eligible: true }
        >;

        logger.info('trinity.direct_answer.integrity_repair_started', {
          module: 'trinity',
          operation: 'direct-answer-integrity-repair',
          requestId,
          traceId: integrityTraceId,
          sourceEndpoint: options.sourceEndpoint,
          attempt: 1,
          method: approvedRepairDecision.method,
          originalIssues: originalIntegrityIssues,
          timeoutMs: approvedRepairDecision.timeoutMs,
          tokenLimit: approvedRepairDecision.tokenLimit,
          sourceCodeUnits,
          outputCodeUnits: preparedDirectAnswer.finalText.length,
        });

        let repairedDraft = originalIntegrityIssues.includes('broken_numbering')
          ? repairTrinityBrokenNumbering(
              preparedDirectAnswer.finalText,
              options.directAnswerIntegrityRepair?.expectedNumberedItemCount,
            )
          : preparedDirectAnswer.finalText;
        let repairedDirectAnswerOutput = directAnswerOutput;
        if (approvedRepairDecision.method === 'bounded_continuation') {
          budget.increment();
          checkWatchdog();
          const repairSystemPolicy = buildTrinityIntegrityRepairSystemPolicy(
            originalIntegrityIssues
          );
          let continuationOutput:
            | Awaited<ReturnType<typeof runDirectAnswerStage>>
            | null = null;
          try {
            continuationOutput = await runLoggedStage({
              requestId,
              stage: 'direct-answer-integrity-repair',
              runtimeBudget,
              preserveAggregateAbortContext: false,
              sourceEndpoint: options.sourceEndpoint,
              redactErrorDetails: true,
              operation: () => runDirectAnswerStage(
                client,
                'No additional memory context is available.',
                'Return only the minimal fact-preserving structural continuation.',
                cognitiveDomain,
                runtimeBudget,
                requestId,
                options.directAnswerModelOverride ?? getTrinityFinalEscalationModel(),
                approvedRepairDecision.tokenLimit,
                approvedRepairDecision.timeoutMs,
                false,
                approvedRepairDecision.tokenLimit,
                true,
                repairSystemPolicy,
                repairSystemPolicy,
                buildTrinityIntegrityRepairUntrustedContext({
                  sourceRequestAndContext: auditSafePrompt,
                  supplementalContext:
                    options.directAnswerUntrustedContextPrompt,
                  originalDraft: repairedDraft,
                }),
                true
              )
            });
          } catch (error) {
            const normalizedWorkerBudgetError = normalizeWorkerAiBudgetError(error);
            if (classifyWorkerAiBudgetError(normalizedWorkerBudgetError)) {
              throw normalizedWorkerBudgetError;
            }
            const repairFailureReason =
              classifyTrinityIntegrityRepairFailure(normalizedWorkerBudgetError);
            logger.warn('trinity.direct_answer.integrity_repair_failed', {
              module: 'trinity',
              operation: 'direct-answer-integrity-repair',
              requestId,
              traceId: integrityTraceId,
              sourceEndpoint: options.sourceEndpoint,
              attempt: 1,
              method: approvedRepairDecision.method,
              originalIssues: originalIntegrityIssues,
              repairFailureReason,
            });
            throwDirectAnswerIntegrityFailure({
              candidateOutput: directAnswerOutput,
              candidateText: preparedDirectAnswer.finalText,
              integrityIssues: originalIntegrityIssues,
              extraDiagnostics: {
                originalIntegrityIssues,
                repairedIntegrityIssues: [],
                repairAttempted: true,
                repairFailureReason,
              },
            });
          }
          if (!continuationOutput) {
            throw new Error('Trinity integrity repair did not return a stage result.');
          }

          const repairProviderBlocker =
            classifyTrinityProviderIntegrityBlocker(continuationOutput.provider);
          if (repairProviderBlocker) {
            logger.warn('trinity.direct_answer.integrity_repair_failed', {
              module: 'trinity',
              operation: 'direct-answer-integrity-repair',
              requestId,
              traceId: integrityTraceId,
              sourceEndpoint: options.sourceEndpoint,
              attempt: 1,
              method: approvedRepairDecision.method,
              originalIssues: originalIntegrityIssues,
              repairFailureReason: repairProviderBlocker,
            });
            return throwDirectAnswerIntegrityFailure({
              candidateOutput: continuationOutput,
              candidateText: preparedDirectAnswer.finalText,
              integrityIssues: originalIntegrityIssues,
              extraDiagnostics: {
                originalIntegrityIssues,
                repairedIntegrityIssues: [],
                repairAttempted: true,
                repairFailureReason: repairProviderBlocker,
              },
            });
          }

          const appendedDraft = appendTrinityIntegrityContinuation(
            repairedDraft,
            continuationOutput.output,
            {
              sourceRequestAndContext: auditSafePrompt,
              supplementalContext: options.directAnswerUntrustedContextPrompt,
            }
          );
          if (appendedDraft === null) {
            return throwDirectAnswerIntegrityFailure({
              candidateOutput: continuationOutput,
              candidateText: repairedDraft,
              integrityIssues: originalIntegrityIssues,
              extraDiagnostics: {
                originalIntegrityIssues,
                repairedIntegrityIssues: [],
                repairAttempted: true,
                repairFailureReason: 'invalid_continuation',
              },
            });
          }
          repairedDraft = appendedDraft;
          repairedDirectAnswerOutput = {
            ...continuationOutput,
            output: repairedDraft,
            usage: combineTrinityTokenUsage(
              directAnswerOutput.usage,
              continuationOutput.usage
            ),
          };
        }

        const repairedCandidate = prepareDirectAnswerCandidate(repairedDraft);
        const repairedIntegrityIssues = repairedCandidate.integrity.issues
          .slice(0, MAX_TRINITY_INTEGRITY_ISSUES);
        logger.info('trinity.direct_answer.integrity_repair_completed', {
          module: 'trinity',
          operation: 'direct-answer-integrity-repair',
          requestId,
          traceId: integrityTraceId,
          sourceEndpoint: options.sourceEndpoint,
          attempt: 1,
          method: approvedRepairDecision.method,
          originalIssues: originalIntegrityIssues,
          repairedIssues: repairedIntegrityIssues,
          valid: repairedCandidate.integrity.valid,
          outputCodeUnits: repairedCandidate.finalText.length,
        });
        if (!repairedCandidate.integrity.valid) {
          throwDirectAnswerIntegrityFailure({
            candidateOutput: repairedDirectAnswerOutput,
            candidateText: repairedCandidate.finalText,
            integrityIssues: repairedIntegrityIssues,
            extraDiagnostics: {
              originalIntegrityIssues,
              repairedIntegrityIssues,
              repairAttempted: true,
              repairFailureReason: 'revalidation_failed',
            },
          });
        }

        directAnswerOutput = repairedDirectAnswerOutput;
        preparedDirectAnswer = repairedCandidate;
        integrityRecoveryMeta = {
          attempted: true,
          method: approvedRepairDecision.method,
          originalIssues: originalIntegrityIssues,
          repairedIssues: repairedIntegrityIssues,
          outcome: 'repaired',
        };
      }

      const {
        directAnswerReasoningHonesty,
        honestyFilteredFinal,
        enforcedFinalOutput,
        finalText,
      } = preparedDirectAnswer;
      observeCoreFixtureStage?.('raw-authority', directAnswerOutput.output);
      observeCoreFixtureStage?.('translated', directAnswerOutput.output);
      observeCoreFixtureStage?.('honesty-filtered', honestyFilteredFinal.text);
      observeCoreFixtureStage?.('enforced', enforcedFinalOutput.text);
      const gamingDirectFallbackOnly = Boolean(gamingPresentationPolicy
        && (honestyFilteredFinal.fallbackOnly || enforcedFinalOutput.preLimitationCandidate === ''));

      if (honestyFilteredFinal.blocked) {
        auditFlags.push('FINAL_UNSUPPORTED_CLAIM_BLOCKED');
        for (const blockedCategory of honestyFilteredFinal.blockedCategories) {
          auditFlags.push(`FINAL_UNSUPPORTED_${blockedCategory.toUpperCase()}_BLOCKED`);
        }
      }
      if (enforcedFinalOutput.removedMetaSections.length > 0) {
        auditFlags.push('FINAL_UNREQUESTED_META_REMOVED');
      }
      if (enforcedFinalOutput.blockedOrRewrittenClaims.length > 0) {
        auditFlags.push('FINAL_UNSUPPORTED_CLAIM_REWRITTEN');
        directAnswerReasoningHonesty.blockedOrRewrittenClaims = enforcedFinalOutput.blockedOrRewrittenClaims;
      }

      const finalProcessedSafely = validateAuditSafeOutput(finalText, auditConfig, gamingEvidenceReview);
      if (validateStructuredOutput && !finalProcessedSafely) throw new TrinityStructuredOutputError('unsupported_claim');
      if (!finalProcessedSafely) {
        auditFlags.push('FINAL_OUTPUT_VALIDATION_FAILED');
      }

      if (
        finalProcessedSafely
        && !directAnswerOutput.fallbackUsed
        && !options.disableOptionalSideEffects
      ) {
        storePattern(getTrinityMessages().pattern_storage_label, [
          `Input pattern: ${auditSafePrompt.substring(0, TRINITY_PREVIEW_SNIPPET_LENGTH)}...`,
          `Final output pattern: ${finalText.substring(0, TRINITY_PREVIEW_SNIPPET_LENGTH)}...`
        ], effectiveMemorySessionId);
      }

      logRoutingSummary(directAnswerOutput.activeModel, false, TRINITY_DIRECT_ANSWER_STAGE);

      if (
        options.redactAuditContent
        && !auditFlags.includes(SENSITIVE_AUDIT_CONTENT_REDACTED_FLAG)
      ) {
        auditFlags.push(SENSITIVE_AUDIT_CONTENT_REDACTED_FLAG);
      }
      const auditLogEntry = buildSingleModelAuditLogEntry(
        requestId,
        options.redactAuditContent ? SENSITIVE_AUDIT_CONTENT_REDACTED : prompt,
        options.redactAuditContent ? SENSITIVE_AUDIT_CONTENT_REDACTED : finalText,
        auditConfig,
        memoryContext,
        directAnswerOutput.activeModel,
        finalProcessedSafely,
        auditFlags
      );
      logAITaskLineage(auditLogEntry);

      const totalTokens = directAnswerOutput.usage?.total_tokens ?? 0;
      if (effectiveTokenAuditSessionId) {
        recordSessionTokens(effectiveTokenAuditSessionId, totalTokens);
      }

      const latencyMs = Date.now() - start;
      recordLatency(latencyMs);
      const latencyDriftDetected = detectLatencyDrift();
      logTrinityTelemetry({
        tier,
        totalTokens,
        downgradeDetected: false,
        latencyMs,
        reflectionApplied: false,
        requestId
      });
      recordRun(!!internalContext?.escalated);

      const directAnswerFallbackSummary = {
        intakeFallbackUsed: false,
        gpt5FallbackUsed: false,
        finalFallbackUsed: directAnswerOutput.fallbackUsed || gamingDirectFallbackOnly
          || Boolean(gamingPresentationPolicy && directAnswerOptions.recovery),
        fallbackReasons: [
          ...(directAnswerOptions.recovery ? [`Recovered after reasoning failure: ${selectionReason}`] : []),
          ...(directAnswerOutput.fallbackUsed ? ['Direct-answer fallback used'] : []),
          ...(gamingDirectFallbackOnly ? [GAMING_FILTERED_ANSWER_REASON] : [])
        ]
      };

      const result = buildTrinityResult(
        finalText,
        directAnswerOutput.activeModel,
        requestId,
        routingStages,
        false,
        undefined,
        undefined,
        directAnswerFallbackSummary,
        auditConfig,
        auditFlags,
        finalProcessedSafely,
        memoryContext,
        memoryScoreSummary,
        directAnswerOutput.usage,
        directAnswerOutput.responseId,
        directAnswerOutput.created,
        capabilityFlags,
        outputControls,
        directAnswerReasoningHonesty
      );
      if (directAnswerOutput.provider) {
        result.meta.provider = directAnswerOutput.provider;
      }
      if (gamingPresentationPolicy && !result.fallbackFlag && finalProcessedSafely && finalText.trim()) {
        result.gamingPresentationPolicy = gamingPresentationPolicy;
        if (enforcedFinalOutput.preLimitationCandidate !== undefined) {
          result[GAMING_PRE_LIMITATION_CANDIDATE] = enforcedFinalOutput.preLimitationCandidate;
        }
      }
      if (integrityRecoveryMeta) {
        result.meta.integrityRecovery = integrityRecoveryMeta;
      }

      result.tierInfo = {
        tier,
        originalTier: internalContext?.originalTier,
        reasoningEffort: reasoningConfig?.effort,
        reflectionApplied: false,
        invocationsUsed: budget.used(),
        invocationBudget: budget.limit(),
        utalReason: "UTAL Keyword Density",
        internalMode,
        clarificationAllowed,
        escalated: !!internalContext?.escalated,
        escalationReason: internalContext?.escalated ? 'low_clear_score' : undefined
      };
      result.guardInfo = {
        elapsedMs: watchdog.elapsed(),
        remainingBudgetMs: getSafeRemainingMs(runtimeBudget),
        tierSoftCap,
        effectiveLimit,
        tokenCapApplied: resolveDirectAnswerTokenCap(options.directAnswerTokenCapOverride),
        sessionTokensUsed: effectiveTokenAuditSessionId ? getSessionTokenUsage(effectiveTokenAuditSessionId) : undefined,
        downgradeDetected: false,
        latencyMs,
        latencyDriftDetected
      };
      const directAnswerRemainingBudgetMs = result.guardInfo?.remainingBudgetMs;
      result.judgedFeedback = await runOptionalJudgedFeedback(
        options,
        () => runLoggedStage({
            requestId,
            stage: 'judged-feedback',
            runtimeBudget,
            preserveAggregateAbortContext: options.preserveAggregateAbortContext,
            timeoutMs: resolveAuxiliaryStageTimeoutMs(
              'TRINITY_JUDGED_FEEDBACK_TIMEOUT_MS',
              DEFAULT_TRINITY_JUDGED_FEEDBACK_TIMEOUT_MS,
              runtimeBudget
            ),
            operation: () =>
              recordTrinityJudgedFeedback({
                requestId,
                prompt: auditSafePrompt,
                response: finalText,
                tier,
                sessionId: effectiveMemorySessionId,
                sourceEndpoint: options.sourceEndpoint,
                internalMode,
                remainingBudgetMs: directAnswerRemainingBudgetMs
              })
          })
      );

      logCoreExecution('returning result', {
        requestId,
        sourceEndpoint: options.sourceEndpoint,
        durationMs: Date.now() - start,
        module: result.module
      });
      return markFinalizedPublicAnswer(result);
    };

    //audit Assumption: explicit anti-simulation prompts on the main Trinity route should bypass persona-heavy multi-stage framing; failure risk: the normal intake/final pipeline or translator reintroduces theatrical language after the operator asked for a direct answer; expected invariant: direct-answer mode performs one guarded model call with strict output cleanup while preserving telemetry, audit, and budget controls; handling strategy: branch inside the guarded execution window when the prompt explicitly requests direct, non-simulated output.
    if (shouldPreferDirectAnswerMode) {
      const directAnswerResult = await withMitigationFailureTracking(
        () => completeWithDirectAnswer(String(directAnswerReason)),
        selfHealingMitigation.forceDirectAnswer ? selfHealingMitigation.stage : null,
        selfHealingMitigation.activeAction,
        selfHealingMitigation.mitigationId ?? null
      );
      if (
        selfHealingMitigation.forceDirectAnswer &&
        selfHealingMitigation.activeAction &&
        selfHealingMitigation.stage
      ) {
        noteTrinityMitigationOutcome({
          stage: selfHealingMitigation.stage,
          outcome: 'success',
          requestId,
          sourceEndpoint: options.sourceEndpoint,
          action: selfHealingMitigation.activeAction,
          mitigationId: selfHealingMitigation.mitigationId ?? null
        });
      }
      return directAnswerResult;
    }

    // --- Stage 1: Intake ---
    budget.increment();
    checkWatchdog();

    const requestedIntakeModel = getTrinityIntakeModel();
    const arcanosModel = await runLoggedStage({
      requestId,
      stage: 'model-validation',
      runtimeBudget,
      sourceEndpoint: options.sourceEndpoint,
      operation: () => validateModel(client, runtimeBudget, resolveModelStageTimeoutMs('model-validation'))
    });
    logArcanosRouting('INTAKE', arcanosModel, `Tier: ${tier}, Input length: ${prompt.length}, Memory entries: ${memoryContext.relevantEntries.length}, AuditSafe: ${auditConfig.auditSafeMode}`);
    routingStages.push(`ARCANOS-INTAKE:${arcanosModel}`);

    let intakeRecoveryAction: TrinitySelfHealingAction | null = null;
    let intakeOutput: Awaited<ReturnType<typeof runIntakeStage>>;
    try {
      const intakeTimeoutMs = resolveModelStageTimeoutMs('intake');
      intakeOutput = await runLoggedStage({
        requestId,
        stage: 'intake',
        gamingGuideIntakePolicy,
        runtimeBudget,
        redactErrorDetails: options.redactAuditContent,
        onStage: options.onStage,
        sourceEndpoint: options.sourceEndpoint,
        ...(options.resolveModelStageTimeoutMs ? { timeoutMs: intakeTimeoutMs } : {}),
        operation: () =>
          runIntakeStage(
            client,
            arcanosModel,
            auditSafePrompt,
            memoryContext.contextSummary,
            capabilityFlags,
            outputControls,
            cognitiveDomain,
            internalDirective,
            runtimeBudget,
            intakeTimeoutMs,
            gamingGuideIntakePolicy,
            options.redactAuditContent,
            Boolean(gamingGameplaySelection)
          )
      });
    } catch (error) {
      throwIfRequestAborted();
      if (!gamingPresentationPolicy && !gamingGuideIntakePolicy && tier === 'simple' && isAbortError(error)) {
        intakeRecoveryAction = await recordAuthorizedTrinityStageFailure({
          stage: 'intake',
          error: options.redactAuditContent ? 'Sensitive-context generation failed.' : resolveErrorMessage(error),
          requestId,
          sourceEndpoint: options.sourceEndpoint,
          mitigationId: selfHealingMitigation.stageMitigationIds?.intake ?? null
        }, options.disableOptionalSideEffects);
        const intakeRecoveryMitigationId = intakeRecoveryAction ? getTrinitySelfHealingMitigation({
          tier, answerMode: outputControls.answerMode
        }).stageMitigationIds?.intake ?? null : null;
        const recoveredResult = await withMitigationFailureTracking(
          () => completeWithDirectAnswer('intake_timeout_fallback', { recovery: true, recoveryError: error }),
          'intake', intakeRecoveryAction, intakeRecoveryMitigationId
        );
        noteTrinityMitigationOutcome({
          stage: 'intake',
          outcome: 'success',
          requestId,
          sourceEndpoint: options.sourceEndpoint,
          action: intakeRecoveryAction,
          mitigationId: intakeRecoveryMitigationId
        });
        return recoveredResult;
      }
      throw error;
    }
    if (arcanosModel !== requestedIntakeModel) {
      intakeOutput.fallbackUsed = true;
    }
    if (gamingSelection && intakeOutput.fallbackUsed) throw new TrinityStructuredOutputError('provider_incomplete');
    // The task card is a navigation aid, never a replacement for selected evidence.
    // The reasoning envelope escapes this JSON before inserting it as untrusted data.
    const framedRequest = gamingGuideIntakePolicy
      ? JSON.stringify({
          intakeTaskCard: intakeOutput.framedRequest,
          originalGamingRequest: auditSafePrompt
        })
      : intakeOutput.framedRequest;
    const actualModel = intakeOutput.activeModel;
    observeCoreFixtureStage?.('intake-framing', framedRequest);

    // --- Stage 2: Reasoning ---
    budget.increment();
    checkWatchdog();

    routingStages.push('GPT5-REASONING');
    let reasoningRecoveryAction: TrinitySelfHealingAction | null = null;
    let reasoningOutput: Awaited<ReturnType<typeof runReasoningStage>>;
    try {
      const reasoningTimeoutMs = resolveModelStageTimeoutMs('reasoning');
      reasoningOutput = await runLoggedStage({
        requestId,
        stage: 'reasoning',
        runtimeBudget,
        redactErrorDetails: options.redactAuditContent,
        onStage: options.onStage,
        sourceEndpoint: options.sourceEndpoint,
        ...(options.resolveModelStageTimeoutMs ? { timeoutMs: reasoningTimeoutMs } : {}),
        operation: () =>
          runReasoningStage(
            client,
            framedRequest,
            capabilityFlags,
            outputControls,
            tier,
            reasoningConfig,
            runtimeBudget,
            reasoningTimeoutMs,
            options.reasoningStagePreviewChaosHook,
            usage => {
              observedReasoningUsage = usage;
            },
            options.redactAuditContent,
            preserveOriginalRequestContext ? auditSafePrompt : undefined,
            Boolean(gamingGameplaySelection)
          )
      });
    } catch (error) {
      throwIfRequestAborted();
      if (!gamingPresentationPolicy && !gamingGuideIntakePolicy && tier === 'simple' && isAbortError(error)) {
        reasoningRecoveryAction = await recordAuthorizedTrinityStageFailure({
          stage: 'reasoning',
          error: options.redactAuditContent ? 'Sensitive-context generation failed.' : resolveErrorMessage(error),
          requestId,
          sourceEndpoint: options.sourceEndpoint,
          mitigationId: selfHealingMitigation.stageMitigationIds?.reasoning ?? null
        }, options.disableOptionalSideEffects);
        const reasoningRecoveryMitigationId = reasoningRecoveryAction ? getTrinitySelfHealingMitigation({
          tier, answerMode: outputControls.answerMode
        }).stageMitigationIds?.reasoning ?? null : null;
        const recoveredResult = await withMitigationFailureTracking(
          () => completeWithDirectAnswer('reasoning_timeout_fallback', { recovery: true, recoveryError: error }),
          'reasoning', reasoningRecoveryAction, reasoningRecoveryMitigationId
        );
        noteTrinityMitigationOutcome({
          stage: 'reasoning',
          outcome: 'success',
          requestId,
          sourceEndpoint: options.sourceEndpoint,
          action: reasoningRecoveryAction,
          mitigationId: reasoningRecoveryMitigationId
        });
        return recoveredResult;
      }
      throw error;
    }
    if (gamingSelection && reasoningOutput.fallbackUsed) throw new TrinityStructuredOutputError('provider_incomplete');
    let gpt5Output = reasoningOutput.output;
    observeCoreFixtureStage?.('structured-reasoning', gpt5Output);
    const gpt5ModelUsed = reasoningOutput.model;
    const reasoningLedger = reasoningOutput.reasoningLedger;
    const reasoningHonesty = reasoningOutput.reasoningHonesty;
    const finalOutputHonesty = coreOriginalRequest !== undefined
      ? buildCoreFinalOutputHonesty(reasoningHonesty, capabilityFlags, coreOriginalRequest)
      : reasoningHonesty;

    //audit Assumption: blocked subtasks should remain visible to later stages and observability; failure risk: a partially impossible request is treated as fully answerable downstream; expected invariant: mixed-feasibility requests set an explicit audit flag; handling strategy: record a stable flag when reasoning identifies blocked work.
    if (reasoningHonesty.blockedSubtasks.length > 0) {
      auditFlags.push('PARTIAL_REFUSAL_ACTIVE');
    }

    // --- CLEAR Audit & Escalation Logic ---
    let clearAudit: ClearAuditResult | undefined = undefined;
    if (reasoningLedger && !selfHealingMitigation.bypassFinalStage && !gamingPresentationPolicy) {
      const clearRequestContext = gamingGuideIntakePolicy ? { originalGamingRequest: auditSafePrompt }
        : coreOriginalRequest !== undefined ? {
          originalCoreRequest: auditSafePrompt,
          reasoningDraft: gpt5Output,
          ledgerSchema: tier === 'simple' ? 'compact' : 'full'
        } as const : undefined;
      const requireValidClearScores = observeCoreFixtureStage !== undefined
        && options.requireValidCoreFixtureClearScores === true;
      checkWatchdog();
      try {
        clearAudit = await runLoggedStage({
          requestId,
          stage: 'clear-audit',
          runtimeBudget,
          redactErrorDetails: options.redactAuditContent,
          sourceEndpoint: options.sourceEndpoint,
          preserveAggregateAbortContext: options.preserveAggregateAbortContext,
          timeoutMs: resolveAuxiliaryStageTimeoutMs(
            'TRINITY_CLEAR_AUDIT_TIMEOUT_MS',
            DEFAULT_TRINITY_CLEAR_AUDIT_TIMEOUT_MS,
            runtimeBudget
          ),
          operation: () => runClearAudit(client, reasoningLedger, runtimeBudget,
            clearRequestContext, 'routine', options.redactAuditContent, requireValidClearScores)
        });
      } catch (error) {
        throwIfRequestAborted();
        const normalizedWorkerBudgetError = normalizeWorkerAiBudgetError(error);
        if (classifyWorkerAiBudgetError(normalizedWorkerBudgetError)) {
          throw normalizedWorkerBudgetError;
        }
        if (requireValidClearScores) throw error;
        logger.warn('[core] clear-audit skipped', {
          module: 'ARCANOS:CORE',
          requestId,
          error: options.redactAuditContent ? 'Sensitive-context generation failed.' : resolveErrorMessage(error)
        });
      }
      // Self-improve loop trigger (non-blocking): feed CLEAR into controller.
      if (clearAudit && !options.disableOptionalSideEffects) {
        try {
          void runSelfImproveCycle({
            trigger: 'clear',
            clearOverall: clearAudit.overall,
            clearMin: getClearMinThreshold(),
            context: { requestId, tier }
          }).catch(() => {});
        } catch {
          // ignore
        }
      }

      checkWatchdog();

      const canEscalateForClearScore =
        tier === 'complex' &&
        !internalContext?.escalated &&
        getSafeRemainingMs(runtimeBudget) > MIN_ESCALATION_BUDGET_MS;

      if (clearAudit &&
          clearAudit.overall < getClearMinThreshold() &&
          canEscalateForClearScore) {
        
        logger.info('Low CLEAR score detected, triggering single-hop escalation', {
          requestId, tier, clearScore: clearAudit.overall, threshold: getClearMinThreshold()
        });

        // Release current slot before escalating
        // Release current slot before escalating - removed as finally block handles it

        const escalatedResult = await runThroughBrain(client, prompt, sessionId, overrideFlag, options, runtimeBudget, {
          escalated: true,
          originalTier: tier
        });

        // Track escalation analytics
        trackEscalation({
          runId: requestId,
          originalTier: tier,
          escalatedTier: escalatedResult.tierInfo?.tier as Tier,
          clearScoreInitial: clearAudit.overall,
          clearScoreFinal: escalatedResult.clearAudit?.overall ?? 0,
          clearImprovement: (escalatedResult.clearAudit?.overall ?? 0) - clearAudit.overall,
          latencyInitial: watchdog.elapsed(),
          latencyFinal: escalatedResult.guardInfo?.latencyMs ?? 0,
          tokenUsageInitial: (intakeOutput.usage?.total_tokens ?? 0) + (reasoningOutput.usage?.total_tokens ?? 0), // Partial usage
          tokenUsageFinal: escalatedResult.meta.tokens?.total_tokens ?? 0
        });

        return escalatedResult;
      } else if (clearAudit && clearAudit.overall < getClearMinThreshold() && tier === 'simple') {
        logger.info('Low CLEAR score retained without escalation for simple tier', {
          requestId,
          tier,
          clearScore: clearAudit.overall,
          threshold: getClearMinThreshold()
        });
      }
    }

    // --- Stage 2.5: Reflection (critical tier only) ---
    let reflectionApplied = false;
    if (tier === 'critical') {
      budget.increment();
      checkWatchdog();

      const critique = await runLoggedStage({
        requestId,
        stage: 'reflection',
        runtimeBudget,
        redactErrorDetails: options.redactAuditContent,
        sourceEndpoint: options.sourceEndpoint,
        operation: () => runReflection(client, gpt5Output, tier, runtimeBudget, options.redactAuditContent)
      });
      if (critique) {
        gpt5Output += '\n\n--- CRITICAL REVIEW ---\n' + critique;
        reflectionApplied = true;
        routingStages.push('GPT5-REFLECTION');
      }
    }

    // --- Stage 3: Final ---
    checkWatchdog();

    logArcanosRouting('FINAL_FILTERING', actualModel, 'Processing GPT-5 reasoning output through ARCANOS');
    routingStages.push('ARCANOS-FINAL');
    const useQueuedCoreFinalOutputCapacity = options.queuedCoreFinalOutputCapacity === true
      && outputControls.answerMode === 'explained'
      && tier !== 'simple'
      && !selfHealingMitigation.bypassFinalStage;
    const coreAuthoritySource = options.coreAuthorityOutputPolicy === CORE_AUTHORITY_OUTPUT_POLICY
      && options.sourceEndpoint === CORE_GPT_JOB_PATH && hasStatelessCoreContext
      && outputControls.answerMode === 'explained' && !internalMode && !selfHealingMitigation.bypassFinalStage
      && configuredFinalAuthority === 'gpt-6.1-sol' && getTrinityReasoningModel() === 'gpt-6.2-sol'
      ? sanitizeInterpolatedPromptValue(prompt) : undefined;
    // Keep audit metadata out of the catalog and use only source text preserved by the final prompt sanitizer.
    const coreAuthorityOutputPolicy = coreAuthoritySource === prompt.trim()
      ? prepareCoreAuthorityOutput(coreAuthoritySource) : undefined;
    let finalRecoveryAction: TrinitySelfHealingAction | null = selfHealingMitigation.bypassFinalStage
      ? 'bypass_final_stage'
      : null;
    let finalRecoveryMitigationId = selfHealingMitigation.stageMitigationIds?.final ?? null;
    const recoverFinalWithAuthority = async (): Promise<Awaited<ReturnType<typeof runFinalStage>>> => {
      const recoveredOutput = await withMitigationFailureTracking(() => runLoggedStage({
        requestId,
        stage: 'final-authority-recovery',
        runtimeBudget,
        sourceEndpoint: options.sourceEndpoint,
        preserveAggregateAbortContext: options.preserveAggregateAbortContext,
        redactErrorDetails: options.redactAuditContent,
        timeoutMs: resolveAuxiliaryStageTimeoutMs(
          'TRINITY_DIRECT_ANSWER_RECOVERY_TIMEOUT_MS',
          DEFAULT_TRINITY_DIRECT_ANSWER_RECOVERY_TIMEOUT_MS,
          runtimeBudget
        ),
        operation: () => runDirectAnswerStage(
          client,
          memoryContext.contextSummary,
          auditSafePrompt,
          cognitiveDomain,
          runtimeBudget,
          requestId,
          options.directAnswerModelOverride ?? getTrinityFinalEscalationModel(),
          options.directAnswerTokenLimitOverride,
          resolveModelStageTimeoutMs('direct-answer'),
          options.preserveAggregateAbortContext,
          options.directAnswerTokenCapOverride,
          options.redactAuditContent,
          trustedPolicyPrompt,
          directAnswerSystemPolicyPrompt,
          options.directAnswerUntrustedContextPrompt,
          options.cooperativeModelStageTimeout,
          Boolean(gamingPresentationPolicy)
        )
      }), 'final', finalRecoveryAction, finalRecoveryMitigationId);
      // Recovery remains fallback output and cannot admit a completed Gaming answer.
      return { ...recoveredOutput, fallbackUsed: true };
    };
    let finalOutput: Awaited<ReturnType<typeof runFinalStage>>;
    if (selfHealingMitigation.bypassFinalStage) {
      auditFlags.push('SELF_HEAL_V2_FINAL_BYPASS');
      logger.warn('self_heal.v2.final_bypass', {
        module: 'self_heal.v2',
        requestId,
        sourceEndpoint: options.sourceEndpoint,
        tier,
        action: finalRecoveryAction,
        mitigationId: finalRecoveryMitigationId
      });
      finalOutput = await recoverFinalWithAuthority();
    } else {
      try {
        const finalTimeoutMs = resolveModelStageTimeoutMs('final');
        finalOutput = await runLoggedStage({
          requestId,
          stage: 'final',
          runtimeBudget,
          redactErrorDetails: options.redactAuditContent,
          onStage: options.onStage,
          sourceEndpoint: options.sourceEndpoint,
          ...(options.resolveModelStageTimeoutMs ? { timeoutMs: finalTimeoutMs } : {}),
          operation: () =>
            runFinalStage(
              client,
              memoryContext.contextSummary,
              auditSafePrompt,
              gpt5Output,
              capabilityFlags,
              outputControls,
              finalOutputHonesty,
              cognitiveDomain,
              internalDirective,
              runtimeBudget,
              finalTimeoutMs,
              tier !== 'simple' || intakeOutput.fallbackUsed || reasoningOutput.fallbackUsed
                ? 'escalation' : 'routine',
              gamingPresentationSystemPrompt,
              options.redactAuditContent,
              preserveOriginalRequestContext,
              useQueuedCoreFinalOutputCapacity,
              coreAuthorityOutputPolicy,
              gamingSelection
            )
        });
      } catch (error) {
        throwIfRequestAborted();
        if (!coreAuthorityOutputPolicy && !gamingPresentationPolicy && !gamingGuideIntakePolicy
          && tier === 'simple' && isAbortError(error)) {
          finalRecoveryAction = await recordAuthorizedTrinityStageFailure({
            stage: 'final',
            error: options.redactAuditContent ? 'Sensitive-context generation failed.' : resolveErrorMessage(error),
            requestId,
            sourceEndpoint: options.sourceEndpoint,
            mitigationId: selfHealingMitigation.stageMitigationIds?.final ?? null
          }, options.disableOptionalSideEffects);
          finalRecoveryMitigationId = finalRecoveryAction ? getTrinitySelfHealingMitigation({
            tier, answerMode: outputControls.answerMode
          }).stageMitigationIds?.final ?? null : null;
          auditFlags.push('SELF_HEAL_V2_FINAL_DEGRADED_MODE');
          logger.warn('self_heal.v2.final_degraded_response', {
            module: 'self_heal.v2',
            requestId,
            sourceEndpoint: options.sourceEndpoint,
            tier,
            action: finalRecoveryAction
          });
          finalOutput = await recoverFinalWithAuthority();
        } else {
          throw error;
        }
      }
    }
    checkWatchdog();

    const userIntent = MidLayerTranslator.detectIntentFromUserMessage(trustedPolicyPrompt);
    const providerBlocker = classifyTrinityProviderIntegrityBlocker(finalOutput.provider);
    if (providerBlocker) throw new TrinityStructuredOutputError(providerBlocker);
    if (gamingSelection && (finalOutput.fallbackUsed
      || (finalOutput.provider?.responseStatus && finalOutput.provider.responseStatus !== 'completed'))) {
      throw new TrinityStructuredOutputError('provider_incomplete');
    }
    if (!validateStructuredOutput) assertTrinityFinalOutputIsPublic(finalOutput.output, trustedPolicyPrompt);
    if (gamingPresentationPolicy) assertGamingPresentationOutputIsPublic(finalOutput.output);
    const preserveFinalPresentation = Boolean(coreAuthorityOutputPolicy || gamingGuideIntakePolicy || gamingPresentationPolicy)
      || EXPLICIT_CODE_PRESENTATION_REQUEST.test(trustedPolicyPrompt)
      || CODE_PRESENTATION_OUTPUT.test(finalOutput.output)
      || preserveContinuationPresentation;
    const presentationIntent = preserveFinalPresentation ? 'code' : userIntent === 'code' ? 'default' : userIntent;
    observeCoreFixtureStage?.(coreAuthorityOutputPolicy ? 'raw-core-authority-contract' : 'raw-authority', finalOutput.output);
    const authorityPolicy = gamingSelection ?? coreAuthorityOutputPolicy;
    const translatedFinalText = authorityPolicy ? authorityPolicy.render(finalOutput.output)
      : validateStructuredOutput ? finalOutput.output : gamingGuideIntakePolicy || gamingPresentationPolicy
        ? finalOutput.output.trim()
        : MidLayerTranslator.translate({ raw: finalOutput.output }, presentationIntent, {
            preserveCoreResponse: coreOriginalRequest !== undefined
          });
    if (gamingFactSelection) {
      if (!translatedFinalText.trim() || translatedFinalText.trim() === finalOutput.output.trim()) {
        throw new TrinityStructuredOutputError('unsupported_claim');
      }
      assertTrinityFinalOutputIsPublic(translatedFinalText, trustedPolicyPrompt);
      assertGamingPresentationOutputIsPublic(translatedFinalText);
      auditFlags.push(gamingGameplaySelection ? 'GAMING_GAMEPLAY_SELECTION' : 'GAMING_PATCH_SELECTION');
    }
    observeCoreFixtureStage?.('translated', translatedFinalText);
    // Keep verified gameplay verbatim. A public quotation never supplies
    // evidence of an assistant action or private observation. Reject the
    // whole rendering before either no-rewrite branch can deliver it.
    const serverPrintedPassages = Boolean(gamingEvidenceClaims);
    if (serverPrintedPassages && gamingPassageClaimsServiceActivity(translatedFinalText)) {
      throw new TrinityStructuredOutputError('unsupported_claim');
    }
    // A review decides every statement of reviewed prose against the evidence,
    // so no wording is rewritten here and no notice is added. A statement
    // about what this service did or will keep is never one for that review.
    if (gamingEvidenceText && claimsServiceActivity(translatedFinalText)) {
      throw new TrinityStructuredOutputError('unsupported_claim');
    }
    const evidenceBoundText = serverPrintedPassages || gamingEvidenceText;
    const honestyFilteredFinal = validateStructuredOutput
      ? { text: validateStructuredOutput(translatedFinalText, reasoningHonesty),
          fallbackOnly: false, blocked: false, blockedCategories: [], ruleIds: ['NO_HONESTY_REWRITE' as const] }
      : evidenceBoundText
      ? { text: translatedFinalText, fallbackOnly: false, blocked: false, blockedCategories: [], ruleIds: ['NO_HONESTY_REWRITE' as const] }
      : enforceFinalStageHonesty(
      translatedFinalText,
      finalOutputHonesty,
      capabilityFlags,
      readIntentMode(outputControls),
      preserveFinalPresentation,
      outputControls.instructionalVerificationPolicy,
      trustedPolicyPrompt,
      Boolean(gamingPresentationPolicy),
      coreOriginalRequest,
      observeCoreFixtureHonesty,
      reviewGamingClaim,
      gamingGuideIntakePolicy ? options.gamingDocumentedVersion : undefined
    );
    observeCoreFixtureStage?.('honesty-filtered', honestyFilteredFinal.text);
    if (gamingPresentationPolicy && gamingGuideIntakePolicy && !gamingSelection && !finalOutputContract
      && options.disableMemoryAccess && options.disableOptionalSideEffects && options.redactAuditContent) {
      options.observeGamingFixtureAnswer?.(finalOutput.output, honestyFilteredFinal.text);
    }
    if (preserveOriginalRequestContext && honestyFilteredFinal.blocked && honestyFilteredFinal.fallbackOnly) {
      throw new TrinityStructuredOutputError('unsupported_claim');
    }
    const finalOutputEnforcement = {
      text: honestyFilteredFinal.text,
      userPrompt: trustedPolicyPrompt,
      capabilityFlags,
      outputControls,
      // Keep both claim reviews on the selected body. The Gaming pipeline
      // adds server-owned notices only after matching the exact rendering.
      reasoningHonesty: gamingGameplaySelection || gamingEvidenceClaims
        ? { ...finalOutputHonesty, blockedSubtasks: [], userVisibleCaveats: [] }
        : finalOutputHonesty,
      preservePresentation: preserveFinalPresentation,
      coreOriginalRequest,
      ...(gamingPresentationPolicy ? { gamingClaimBlocks: honestyFilteredFinal.blockedCategories, reviewGamingClaim,
        gamingDocumentedVersion: gamingGuideIntakePolicy ? options.gamingDocumentedVersion : undefined } : {})
    };
    let enforcedFinalOutput = validateStructuredOutput || evidenceBoundText
      ? { text: honestyFilteredFinal.text, removedMetaSections: [], blockedOrRewrittenClaims: [], preLimitationCandidate: undefined }
      : enforceFinalStageHonestyAndMinimalism(finalOutputEnforcement);
    if (coreOriginalRequest && enforcedFinalOutput.preLimitationCandidate === '') {
      throw new TrinityStructuredOutputError('unsupported_claim');
    }
    if (!coreAuthorityOutputPolicy && !validateStructuredOutput && !gamingGuideIntakePolicy && !gamingPresentationPolicy && preserveFinalPresentation
      && effectiveWordLimit !== null && countWords(enforcedFinalOutput.text) > effectiveWordLimit) {
      const limitedOutput = enforceFinalStageHonestyAndMinimalism({
        ...finalOutputEnforcement, text: enforcedFinalOutput.text, preservePresentation: false,
      });
      enforcedFinalOutput = {
        ...limitedOutput,
        removedMetaSections: [...enforcedFinalOutput.removedMetaSections, ...limitedOutput.removedMetaSections],
        blockedOrRewrittenClaims: [...enforcedFinalOutput.blockedOrRewrittenClaims, ...limitedOutput.blockedOrRewrittenClaims],
      };
    }
    const finalText = enforcedFinalOutput.text;
    // Allow the normal Gaming limitation suffix, never a partial selection.
    if ((gamingGameplaySelection || gamingEvidenceClaims) && finalText !== translatedFinalText) throw new TrinityStructuredOutputError('unsupported_claim');
    if ((gamingFactSelection || gamingEvidenceClaims) && (honestyFilteredFinal.blocked || honestyFilteredFinal.fallbackOnly
      || honestyFilteredFinal.text !== translatedFinalText || enforcedFinalOutput.blockedOrRewrittenClaims.length > 0
      || (enforcedFinalOutput.preLimitationCandidate ?? finalText) !== translatedFinalText
      || (finalText !== translatedFinalText && !finalText.startsWith(translatedFinalText + '\n\n')))) {
      throw new TrinityStructuredOutputError('unsupported_claim');
    }
    if (coreAuthorityOutputPolicy && (honestyFilteredFinal.blocked || enforcedFinalOutput.blockedOrRewrittenClaims.length > 0
      || !finalText.includes(translatedFinalText) || (effectiveWordLimit !== null && countWords(finalText) > effectiveWordLimit))) {
      throw new TrinityStructuredOutputError('unsupported_claim');
    }
    observeCoreFixtureStage?.('enforced', finalText);
    if (!validateStructuredOutput) assertTrinityFinalOutputIsPublic(finalText, trustedPolicyPrompt);
    if (gamingPresentationPolicy && finalText !== finalOutput.output) assertGamingPresentationOutputIsPublic(finalText);
    const gamingFinalFallbackOnly = Boolean(gamingPresentationPolicy
      && (honestyFilteredFinal.fallbackOnly || enforcedFinalOutput.preLimitationCandidate === ''));
    if (gamingPresentationPolicy && !gamingFinalFallbackOnly && finalText.trim()) {
      const integrity = validateGamingPresentationIntegrity(
        { text: finalText, reasoningHonesty }, translatedFinalText,
        honestyFilteredFinal.blocked || enforcedFinalOutput.blockedOrRewrittenClaims.length > 0,
        enforcedFinalOutput.preLimitationCandidate, gamingEvidenceText
      );
      if (!integrity.valid) {
        throw Object.assign(new Error('Trinity Gaming final output failed integrity validation.'), {
          code: 'TRINITY_OUTPUT_INTEGRITY_FAILED',
          integrityIssues: integrity.issues.slice(0, MAX_TRINITY_INTEGRITY_ISSUES),
          trinityStage: 'final',
        });
      }
    }

    //audit Assumption: final-stage honesty rewrites must remain traceable for postmortems even when user-visible output is compressed.
    if (honestyFilteredFinal.blocked) {
      auditFlags.push('FINAL_UNSUPPORTED_CLAIM_BLOCKED');
      for (const blockedCategory of honestyFilteredFinal.blockedCategories) {
        auditFlags.push(`FINAL_UNSUPPORTED_${blockedCategory.toUpperCase()}_BLOCKED`);
      }
    }

    const finalProcessedSafely = validateAuditSafeOutput(finalText, auditConfig, gamingEvidenceText);
    if ((authorityPolicy || validateStructuredOutput) && !finalProcessedSafely) {
      throw new TrinityStructuredOutputError('unsupported_claim');
    }
    if (!finalProcessedSafely) {
      auditFlags.push('FINAL_OUTPUT_VALIDATION_FAILED');
    }
    if (reasoningHonesty.responseMode === 'partial_refusal') {
      auditFlags.push('PARTIAL_REFUSAL_ACTIVE');
    }
    //audit Assumption: final-stage rewrites should be observable internally without leaking user-facing debug data; failure risk: unsupported-claim blockers become invisible in postmortems; expected invariant: audit flags record any deterministic final-stage intervention; handling strategy: stamp one flag per intervention type when changes occur.
    if (enforcedFinalOutput.removedMetaSections.length > 0) {
      auditFlags.push('FINAL_UNREQUESTED_META_REMOVED');
    }
    if (enforcedFinalOutput.blockedOrRewrittenClaims.length > 0) {
      auditFlags.push('FINAL_UNSUPPORTED_CLAIM_REWRITTEN');
      reasoningHonesty.blockedOrRewrittenClaims = enforcedFinalOutput.blockedOrRewrittenClaims;
    }

    if (
      finalProcessedSafely
      && !intakeOutput.fallbackUsed
      && !finalOutput.fallbackUsed
      && !options.disableOptionalSideEffects
    ) {
      storePattern(getTrinityMessages().pattern_storage_label, [
        `Input pattern: ${auditSafePrompt.substring(0, TRINITY_PREVIEW_SNIPPET_LENGTH)}...`,
        `GPT-5 reasoning output pattern: ${gpt5Output.substring(0, TRINITY_PREVIEW_SNIPPET_LENGTH)}...`,
        `Final output pattern: ${finalText.substring(0, TRINITY_PREVIEW_SNIPPET_LENGTH)}...`
      ], effectiveMemorySessionId);
    }

    logRoutingSummary(arcanosModel, true, 'ARCANOS-FINAL');

    const completedModel = finalOutput.activeModel || actualModel;
    if (
      options.redactAuditContent
      && !auditFlags.includes(SENSITIVE_AUDIT_CONTENT_REDACTED_FLAG)
    ) {
      auditFlags.push(SENSITIVE_AUDIT_CONTENT_REDACTED_FLAG);
    }
    const auditLogEntry: AuditLogEntry = buildAuditLogEntry(
      requestId,
      options.redactAuditContent ? SENSITIVE_AUDIT_CONTENT_REDACTED : prompt,
      options.redactAuditContent ? SENSITIVE_AUDIT_CONTENT_REDACTED : finalText,
      auditConfig,
      memoryContext,
      completedModel,
      gpt5ModelUsed,
      finalProcessedSafely,
      auditFlags
    );
    logAITaskLineage(auditLogEntry);

    // --- Post-execution guards ---
    const totalTokens = (finalOutput.usage?.total_tokens ?? 0)
      + (intakeOutput.usage?.total_tokens ?? 0)
      + (reasoningOutput.usage?.total_tokens ?? 0);
    //audit Assumption: DAG and worker flows may need a shared memory session but isolated token-audit buckets; failure risk: large multi-node runs exhaust one conversational token ceiling despite independent node work; expected invariant: memory continuity and token auditing can use different session identifiers when explicitly provided; handling strategy: audit against the optional token session id while preserving the original memory session for context lookup and storage.
    if (effectiveTokenAuditSessionId) {
      // recordSessionTokens mutates before enforcing the ceiling, so mark the reasoning
      // component accounted before the call to prevent failed-limit cleanup from adding it twice.
      reasoningUsageRecorded = true;
      recordSessionTokens(effectiveTokenAuditSessionId, totalTokens);
    }

    const downgradeDetected = detectDowngrade(getTrinityReasoningModel(), gpt5ModelUsed);
    if (internalMode && downgradeDetected) {
      logger.warn('Model downgrade detected in Internal Architectural Mode - proceeding with degraded model', {
        module: 'trinity',
        operation: 'downgrade-guard',
        requested: getTrinityReasoningModel(),
        actual: gpt5ModelUsed
      });
    }

    const latencyMs = Date.now() - start;
    recordLatency(latencyMs);
    const latencyDriftDetected = detectLatencyDrift();

    logTrinityTelemetry({ tier, totalTokens, downgradeDetected, latencyMs, reflectionApplied, requestId });

    // Record run for auto-tuning
    recordRun(!!internalContext?.escalated);

    const fallbackSummary = {
      intakeFallbackUsed: intakeOutput.fallbackUsed,
      gpt5FallbackUsed: reasoningOutput.fallbackUsed,
      finalFallbackUsed: finalOutput.fallbackUsed || gamingFinalFallbackOnly,
      fallbackReasons: [
        ...(intakeOutput.fallbackUsed ? ['Intake fallback used'] : []),
        ...(reasoningOutput.fallbackUsed ? ['GPT-5 reasoning fallback used'] : []),
        ...(finalOutput.fallbackUsed ? ['Final fallback used'] : []),
        ...(gamingFinalFallbackOnly ? [GAMING_FILTERED_ANSWER_REASON] : [])
      ]
    };

    const result = buildTrinityResult(
      finalText,
      completedModel,
      requestId,
      routingStages,
      gpt5Used,
      gpt5ModelUsed,
      reasoningOutput.error,
      fallbackSummary,
      auditConfig,
      auditFlags,
      finalProcessedSafely,
      memoryContext,
      memoryScoreSummary,
      finalOutput.usage,
      finalOutput.responseId,
      finalOutput.created,
      capabilityFlags,
      outputControls,
      reasoningHonesty,
      reasoningLedger,
      clearAudit
    );
    if (finalOutput.provider) {
      result.meta.provider = finalOutput.provider;
    }
    if (gamingPresentationPolicy && !result.fallbackFlag && finalProcessedSafely && finalText.trim()) {
      result.gamingPresentationPolicy = gamingPresentationPolicy;
      if (enforcedFinalOutput.preLimitationCandidate !== undefined) {
        result[GAMING_PRE_LIMITATION_CANDIDATE] = enforcedFinalOutput.preLimitationCandidate;
      }
    }

    result.tierInfo = {
      tier,
      originalTier: internalContext?.originalTier,
      reasoningEffort: reasoningOutput.requestedReasoningEffort ?? reasoningConfig.effort,
      reflectionApplied,
      invocationsUsed: budget.used(),
      invocationBudget: budget.limit(),
      utalReason: "UTAL Keyword Density",
      internalMode,
      clarificationAllowed,
      escalated: !!internalContext?.escalated,
      escalationReason: internalContext?.escalated ? 'low_clear_score' : undefined
    };
    result.guardInfo = {
      elapsedMs: watchdog.elapsed(),
      remainingBudgetMs: getSafeRemainingMs(runtimeBudget),
      tierSoftCap,
      effectiveLimit,
      tokenCapApplied: useQueuedCoreFinalOutputCapacity
        ? QUEUED_CORE_FINAL_OUTPUT_TOKEN_LIMIT : TRINITY_HARD_TOKEN_CAP,
      sessionTokensUsed: effectiveTokenAuditSessionId ? getSessionTokenUsage(effectiveTokenAuditSessionId) : undefined,
      downgradeDetected,
      latencyMs,
      latencyDriftDetected
    };
    const finalStageRemainingBudgetMs = result.guardInfo?.remainingBudgetMs;

    result.judgedFeedback = await runOptionalJudgedFeedback(
      options,
      () => runLoggedStage({
          requestId,
          stage: 'judged-feedback',
          runtimeBudget,
          preserveAggregateAbortContext: options.preserveAggregateAbortContext,
          timeoutMs: resolveAuxiliaryStageTimeoutMs(
            'TRINITY_JUDGED_FEEDBACK_TIMEOUT_MS',
            DEFAULT_TRINITY_JUDGED_FEEDBACK_TIMEOUT_MS,
            runtimeBudget
          ),
          operation: () =>
            recordTrinityJudgedFeedback({
              requestId,
              prompt: auditSafePrompt,
              response: finalText,
              clearAudit,
              tier,
              sessionId: effectiveMemorySessionId,
              sourceEndpoint: options.sourceEndpoint,
              internalMode,
              remainingBudgetMs: finalStageRemainingBudgetMs
            })
        })
    );

    if (outputControls.debugPipeline && !authorityPolicy) {
      result.pipelineDebug = {
        capabilityFlags,
        outputControls,
        intakeOutput: {
          framedRequest,
          activeModel: actualModel,
          fallbackUsed: intakeOutput.fallbackUsed
        },
        reasoningOutput: {
          output: gpt5Output,
          model: gpt5ModelUsed,
          fallbackUsed: reasoningOutput.fallbackUsed,
          honesty: reasoningHonesty,
          reasoningLedger
        },
        finalOutput: {
          rawModelOutput: finalOutput.output,
          translatedOutput: translatedFinalText,
          userVisibleResult: finalText,
          removedMetaSections: enforcedFinalOutput.removedMetaSections,
          blockedOrRewrittenClaims: enforcedFinalOutput.blockedOrRewrittenClaims
        }
      };
    }

    logCoreExecution('returning result', {
      requestId,
      sourceEndpoint: options.sourceEndpoint,
      durationMs: Date.now() - start,
      module: result.module
    });
    const mitigationOutcomeStage =
      finalRecoveryAction !== null || selfHealingMitigation.bypassFinalStage
        ? 'final'
        : selfHealingMitigation.forceDirectAnswer && selfHealingMitigation.stage
          ? selfHealingMitigation.stage
          : null;
    if (mitigationOutcomeStage) {
      noteTrinityMitigationOutcome({
        stage: mitigationOutcomeStage,
        outcome: 'success',
        requestId,
        sourceEndpoint: options.sourceEndpoint,
        action: finalRecoveryAction ?? selfHealingMitigation.activeAction,
        mitigationId: finalRecoveryMitigationId
      });
    }
    return markFinalizedPublicAnswer(result);

  } finally {
    if (effectiveTokenAuditSessionId && observedReasoningUsage && !reasoningUsageRecorded) {
      // Account for billed structured reasoning even when parsing or a later stage fails.
      // Preserve the original pipeline outcome if the session limit logger itself throws.
      try {
        recordSessionTokens(effectiveTokenAuditSessionId, observedReasoningUsage.total_tokens);
      } catch (error) {
        logger.warn('Unable to complete failed-stage reasoning token audit', {
          module: 'trinity',
          operation: 'reasoning-usage-audit',
          requestId,
          error: resolveErrorMessage(error)
        });
      }
    }
    releaseTierSlot?.();
  }
}
