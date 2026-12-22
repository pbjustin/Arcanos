import { runBuildPipeline, runGuidePipeline, runMetaPipeline } from "@services/gaming.js";
import { getGamingModuleTimeoutMs } from "@services/gamingConfig.js";
import { evaluateWithHRC } from "./hrcWrapper.js";
import { getRequestAbortContext, getRequestAbortSignal, isAbortError } from "@arcanos/runtime";
import { logger } from "@platform/logging/structuredLogging.js";
import { hasVisibleContent } from "@shared/promptUtils.js";
import { resolveGamingExecutionOutcome } from "@shared/gaming/gamingGrounding.js";
import { GAMING_RESPONSE_MAX_CHARACTERS } from "@shared/http/clientResponseCommon.js";
import { isRecord } from "@shared/typeGuards.js";
import { pickGamingPlayerContext, validateGamingPlayerContextInput } from "@shared/gaming/gamingPlayerContext.js";
import { extendGamingAnswerData } from "@shared/gaming/gamingPresentedAnswerBinding.js";
import {
  BackendQueryAgent,
  ClarificationAgent,
  IntentRouterAgent,
  ResponseComposerAgent,
  type GamingBackendActionPayload,
  type GamingIntent
} from "@services/gamingAgents.js";
import {
  formatGamingError,
  GamingSourceEvidenceError,
  resolveGamingMode,
  type GamingErrorEnvelope,
  type GamingMode,
  type GamingSuccessEnvelope,
  validateGamingRequest
} from "@services/gamingModes.js";

type GamingEnvelope = GamingSuccessEnvelope | GamingErrorEnvelope;
type GamingRequestLogContext = {
  module: "ARCANOS:GAMING";
  route: "gaming";
  requestId?: string;
  traceId?: string;
};

function buildGamingRequestLogContext(): GamingRequestLogContext {
  const requestId = getRequestAbortContext()?.requestId;
  return {
    module: "ARCANOS:GAMING",
    route: "gaming",
    ...(requestId ? { requestId, traceId: requestId } : {})
  };
}

function logGamingIntakeStep(
  logContext: GamingRequestLogContext,
  step: string,
  startedAt: number,
  details: Record<string, unknown> = {}
): void {
  const timeoutPhase = typeof details.timeoutPhase === "string" ? details.timeoutPhase : null;
  logger.info("gaming.intake.step", {
    ...logContext,
    step,
    ...details,
    timeoutPhase,
    elapsedMs: Date.now() - startedAt
  });
}

function readSafeErrorString(error: unknown, key: string): string | undefined {
  if (!error || typeof error !== "object") {
    return undefined;
  }
  const value = (error as Record<string, unknown>)[key];
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function readSafeErrorBoolean(error: unknown, key: string): boolean | undefined {
  if (!error || typeof error !== "object") {
    return undefined;
  }
  const value = (error as Record<string, unknown>)[key];
  return typeof value === "boolean" ? value : undefined;
}

function readSafeErrorNumber(error: unknown, key: string): number | undefined {
  if (!error || typeof error !== "object") {
    return undefined;
  }
  const value = (error as Record<string, unknown>)[key];
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function formatGenerationTimeout(mode: GamingMode, error: unknown): GamingErrorEnvelope {
  return formatGamingError({
    mode,
    error: {
      code: "GENERATION_TIMEOUT",
      message: "Gaming generation timed out before a complete answer was available.",
      details: {
        timeoutMs: readSafeErrorNumber(error, "timeoutMs"),
        stageTimeoutMs: readSafeErrorNumber(error, "stageTimeoutMs"),
        timeoutPhase: readSafeErrorString(error, "timeoutPhase")
      }
    }
  });
}

function formatKnownGenerationFailure(mode: GamingMode, error: unknown): GamingErrorEnvelope | null {
  const code = readSafeErrorString(error, "code");
  const requestAborted = getRequestAbortSignal()?.aborted === true;
  if (code === "GAMING_PROVIDER_TIMEOUT" && !requestAborted) {
    return formatGenerationTimeout(mode, error);
  }

  if (isAbortError(error) && !requestAborted) {
    return formatGenerationTimeout(mode, error);
  }

  if (code === "OPENAI_COMPLETION_INCOMPLETE") {
    return null;
  }

  if (code !== "TRINITY_OUTPUT_INTEGRITY_FAILED") {
    return null;
  }

  return formatGamingError({
    mode,
    error: {
      code: "GENERATION_INTEGRITY_FAILED",
      message: "Gaming generation did not complete cleanly; no partial answer was returned.",
      details: {
        finishReason: readSafeErrorString(error, "finishReason"),
        incompleteReason: readSafeErrorString(error, "incompleteReason"),
        truncated: readSafeErrorBoolean(error, "truncated"),
        lengthTruncated: readSafeErrorBoolean(error, "lengthTruncated"),
        contentFiltered: readSafeErrorBoolean(error, "contentFiltered"),
        outputChars: readSafeErrorNumber(error, "outputChars"),
        selectionReason: readSafeErrorString(error, "selectionReason"),
        recovery: readSafeErrorBoolean(error, "recovery"),
        trinityStage: readSafeErrorString(error, "trinityStage"),
        integrityIssues: Array.isArray((error as { integrityIssues?: unknown }).integrityIssues)
          ? (error as { integrityIssues: unknown[] }).integrityIssues.filter((issue): issue is string => typeof issue === "string")
          : undefined
      }
    }
  });
}

function describeGamingErrorEnvelope(error: GamingErrorEnvelope["error"]): string {
  const detailParts: string[] = [];
  if (error.details && typeof error.details === "object") {
    const details = error.details as Record<string, unknown>;
    const timeoutPhase = typeof details.timeoutPhase === "string" ? details.timeoutPhase : undefined;
    const timeoutMs = typeof details.timeoutMs === "number" ? details.timeoutMs : undefined;
    const stageTimeoutMs = typeof details.stageTimeoutMs === "number" ? details.stageTimeoutMs : undefined;
    if (timeoutPhase) {
      detailParts.push(`phase=${timeoutPhase}`);
    }
    if (timeoutMs) {
      detailParts.push(`timeoutMs=${timeoutMs}`);
    }
    if (stageTimeoutMs) {
      detailParts.push(`stageTimeoutMs=${stageTimeoutMs}`);
    }
  }

  return `${error.code}: ${error.message}${detailParts.length > 0 ? ` (${detailParts.join(", ")})` : ""}`;
}

async function executeGamingBackendQuery(payload: GamingBackendActionPayload): Promise<GamingEnvelope> {
  const validation = validateGamingRequest(payload);
  if (!validation.ok) {
    return validation.error;
  }

  const {
    mode,
    prompt,
    game,
    guideUrl,
    guideUrls,
    evidenceOrigin,
    requestedVersion,
    evidenceAttempt,
    auditEnabled,
    hrcEnabled
  } = validation.value;
  const pipelineInput = {
    ...pickGamingPlayerContext(validation.value),
    prompt,
    game,
    guideUrl,
    guideUrls,
    ...(evidenceOrigin ? { evidenceOrigin } : {}),
    ...(requestedVersion ? { requestedVersion } : {}),
    ...(evidenceAttempt !== undefined ? { evidenceAttempt } : {}),
    auditEnabled
  };

  let response: GamingSuccessEnvelope;
  try {
    response =
      mode === "guide"
        ? await runGuidePipeline(pipelineInput)
        : mode === "build"
        ? await runBuildPipeline(pipelineInput)
        : await runMetaPipeline(pipelineInput);
  } catch (error: unknown) {
    if (error instanceof GamingSourceEvidenceError) {
      return formatGamingError({
        mode,
        error: {
          code: error.code,
          message: error.message,
          details: { grounding: error.grounding }
        }
      });
    }
    if (readSafeErrorString(error, "code") === "GAMING_GAME_REQUIRED") {
      return formatGamingError({
        mode,
        error: {
          code: "CLARIFICATION_REQUIRED",
          message: `Which game should I use for this ${mode} request?`,
          details: { missing: ["game"] }
        }
      });
    }
    const knownGenerationFailure = formatKnownGenerationFailure(mode, error);
    if (knownGenerationFailure) {
      return knownGenerationFailure;
    }
    throw error;
  }

  if (!hrcEnabled) {
    return response;
  }

  try {
    const hrc = await evaluateWithHRC(response.data.response);
    return { ...response, data: extendGamingAnswerData(response.data, { hrc }) };
  } catch {
    return formatGamingError({
      mode,
      error: {
        code: "MODULE_ERROR",
        message: "Gaming response verification could not be completed safely."
      }
    });
  }
}

function formatSecurityBlocked(intent: GamingIntent): GamingErrorEnvelope {
  return formatGamingError({
    mode: intent.mode === "guide" || intent.mode === "build" || intent.mode === "meta" ? intent.mode : null,
    error: {
      code: intent.securityBlocked?.code ?? "SECURITY_BLOCKED",
      message: intent.securityBlocked?.message ?? "ARCANOS Gaming only handles writing-plane gameplay guidance.",
      details: {
        reason: intent.securityBlocked?.reason ?? "security_blocked"
      }
    }
  });
}

function formatInvalidMode(): GamingErrorEnvelope {
  return formatGamingError({
    mode: null,
    error: {
      code: "GAMEPLAY_MODE_REQUIRED",
      message: "Gameplay requests require explicit mode 'guide', 'build', or 'meta'."
    }
  });
}

function formatNonGamingRequest(): GamingErrorEnvelope {
  return formatGamingError({
    mode: null,
    error: {
      code: "NON_GAMING_REQUEST",
      message: "ARCANOS Gaming handles gameplay guide, build, and meta requests."
    }
  });
}

function formatClarification(clarification: Extract<ReturnType<typeof ClarificationAgent.evaluate>, { required: true }>): GamingErrorEnvelope {
  return formatGamingError({
    mode: clarification.mode,
    error: {
      code: "CLARIFICATION_REQUIRED",
      message: clarification.question,
      details: {
        missing: clarification.missing
      }
    }
  });
}

function isGamingMode(value: GamingIntent["mode"]): value is GamingMode {
  return value === "guide" || value === "build" || value === "meta";
}

function isUsableGamingSuccessEnvelope(value: GamingEnvelope): value is GamingSuccessEnvelope {
  return value.ok === true &&
    value.data !== null &&
    typeof value.data === "object" &&
    typeof value.data.response === "string" &&
    hasVisibleContent(value.data.response);
}

function buildTelemetryEntityFlags(intent: GamingIntent) {
  return {
    game: Boolean(intent.game),
    platform: Boolean(intent.platform),
    version: Boolean(intent.version),
    class: Boolean(intent.class),
    role: Boolean(intent.role),
    difficulty: Boolean(intent.difficulty),
    progressPoint: Boolean(intent.progressPoint),
    currentArea: Boolean(intent.currentArea),
    lastCompletedObjective: Boolean(intent.lastCompletedObjective),
    edition: Boolean(intent.edition),
    constraints: Boolean(intent.constraints.length),
    spoilerMode: intent.spoilerMode,
    answerDepth: intent.answerDepth,
    contextOrigins: intent.contextOrigins
  };
}

async function handleGamingRequest(payload: unknown): Promise<GamingEnvelope> {
  const requestLogContext = buildGamingRequestLogContext();
  const contextError = validateGamingPlayerContextInput(payload);
  if (contextError) return formatGamingError({ mode: resolveGamingMode(payload), error: { code: 'BAD_REQUEST', message: contextError } });
  if (isRecord(payload) && payload.candidateUrls !== undefined) {
    return formatGamingError({
      mode: resolveGamingMode(payload),
      error: {
        code: "BAD_REQUEST",
        message: "Gaming candidateUrls are accepted only by the evidence retry route."
      }
    });
  }
  const classifyStartedAt = Date.now();
  const intent = IntentRouterAgent.classify(payload);
  logger.info("gaming.routing.intent", {
    ...requestLogContext,
    mode: intent.mode,
    confidence: intent.confidence,
    signals: intent.routingSignals,
    ...(intent.game ? { detectedGame: intent.game } : {}),
    gameDetectionConfidence: intent.gameDetectionConfidence,
    gameDetectionSource: intent.gameDetectionSource,
    entityFlags: buildTelemetryEntityFlags(intent),
    securityBlocked: Boolean(intent.securityBlocked),
    timeoutPhase: null,
    elapsedMs: Date.now() - classifyStartedAt
  });
  logGamingIntakeStep(requestLogContext, "classify", classifyStartedAt, {
    mode: intent.mode,
    confidence: intent.confidence,
    gameProvided: Boolean(intent.game),
    ...(intent.game ? { detectedGame: intent.game } : {}),
    gameDetectionConfidence: intent.gameDetectionConfidence,
    gameDetectionSource: intent.gameDetectionSource,
    signalCount: intent.routingSignals.length,
    securityBlocked: Boolean(intent.securityBlocked)
  });

  if (intent.securityBlocked) {
    logger.warn("gaming.routing.security_blocked", {
      ...requestLogContext,
      mode: intent.mode,
      confidence: intent.confidence,
      reason: intent.securityBlocked.reason
    });
    return formatSecurityBlocked(intent);
  }

  if (intent.invalidMode) {
    return formatInvalidMode();
  }

  if (intent.mode === "non-gaming") {
    return formatNonGamingRequest();
  }

  const clarification = ClarificationAgent.evaluate(intent);
  if (clarification.required) {
    logger.info("gaming.routing.clarification", {
      ...requestLogContext,
      mode: clarification.mode,
      confidence: intent.confidence,
      missing: clarification.missing
    });
    return formatClarification(clarification);
  }

  if (!isGamingMode(intent.mode)) {
    return formatNonGamingRequest();
  }

  const gamingIntent: GamingIntent & { mode: GamingMode } = {
    ...intent,
    mode: intent.mode
  };
  const backendBuildStartedAt = Date.now();
  const backendAction = BackendQueryAgent.build(gamingIntent);
  logGamingIntakeStep(requestLogContext, "backend-build", backendBuildStartedAt, {
    mode: gamingIntent.mode,
    action: backendAction.action,
    gameProvided: Boolean(backendAction.payload.game),
    guideSourceCount: (backendAction.payload.url ? 1 : 0) + (backendAction.payload.guideUrls?.length ?? 0) + (backendAction.payload.urls?.length ?? 0)
  });
  const backendCallStartedAt = Date.now();
  try {
    const backendEnvelope = await BackendQueryAgent.call(backendAction, executeGamingBackendQuery);
    logGamingIntakeStep(requestLogContext, "backend-call", backendCallStartedAt, {
      mode: gamingIntent.mode,
      ok: backendEnvelope.ok,
      ...(backendEnvelope.ok ? { sourceCount: backendEnvelope.data.sources.length } : { errorCode: backendEnvelope.error.code })
    });
    if (!backendEnvelope.ok) {
      logger.warn("gaming.backend.failure", {
        ...requestLogContext,
        mode: gamingIntent.mode,
        confidence: gamingIntent.confidence,
        errorCode: backendEnvelope.error.code
      });
      if (backendEnvelope.error.code === "GENERATION_TIMEOUT") {
        return ResponseComposerAgent.composeBackendFailureFallback({
          intent: gamingIntent,
          error: new Error(describeGamingErrorEnvelope(backendEnvelope.error)),
          fallbackReason: "INTAKE_UPSTREAM_TIMEOUT"
        });
      }
      return backendEnvelope;
    }

    const preservedBackendSources = isRecord(backendEnvelope.data) && Array.isArray(backendEnvelope.data.sources)
      ? backendEnvelope.data.sources.filter(
          (source): source is GamingSuccessEnvelope["data"]["sources"][number] =>
            isRecord(source) && typeof source.url === "string" && source.url.trim().length > 0
        )
      : [];
    if (!isUsableGamingSuccessEnvelope(backendEnvelope)) {
      logger.warn("gaming.backend.failure", {
        ...requestLogContext,
        mode: gamingIntent.mode,
        confidence: gamingIntent.confidence,
        errorCode: "MALFORMED_BACKEND_RESPONSE"
      });
      const fallback = ResponseComposerAgent.composeBackendFailureFallback({
        intent: gamingIntent,
        error: new Error("Malformed backend response")
      });
      return {
        ...fallback,
        data: {
          ...fallback.data,
          sources: preservedBackendSources
        }
      };
    }

    logger.info("gaming.backend.end", {
      ...requestLogContext,
      mode: gamingIntent.mode,
      confidence: gamingIntent.confidence,
      sourceCount: backendEnvelope.data.sources.length,
      executionOutcome: resolveGamingExecutionOutcome(backendEnvelope.data.fallbackReason),
      groundingStatus: backendEnvelope.data.grounding?.groundingStatus ?? "unavailable",
      groundedInSuppliedEvidence: backendEnvelope.data.grounding?.groundedInSuppliedEvidence ?? false,
      ...(backendEnvelope.data.grounding ? { grounding: backendEnvelope.data.grounding } : {})
    });

    const composedResponse = ResponseComposerAgent.compose({
      intent: gamingIntent,
      backendEnvelope
    });
    const composedResponseCharacters = Array.from(composedResponse.data.response).length;
    const composedResponseBytes = Buffer.byteLength(composedResponse.data.response, "utf8");
    if (composedResponseCharacters <= GAMING_RESPONSE_MAX_CHARACTERS) {
      return composedResponse;
    }

    logger.warn("gaming.backend.failure", {
      ...requestLogContext,
      mode: gamingIntent.mode,
      confidence: gamingIntent.confidence,
      errorCode: "GAMING_RESPONSE_TOO_LARGE",
      responseCharacters: composedResponseCharacters,
      maxResponseCharacters: GAMING_RESPONSE_MAX_CHARACTERS,
      responseBytes: composedResponseBytes
    });
    const fallback = ResponseComposerAgent.composeBackendFailureFallback({
      intent: gamingIntent,
      error: new Error("Gaming response exceeded the public response size limit."),
      fallbackReason: "GAMING_PROVIDER_ERROR"
    });
    return {
      ...fallback,
      data: {
        ...fallback.data,
        sources: preservedBackendSources
      }
    };
  } catch (error: unknown) {
    if (getRequestAbortSignal()?.aborted || isAbortError(error)) {
      throw error;
    }

    logGamingIntakeStep(requestLogContext, "backend-call", backendCallStartedAt, {
      mode: gamingIntent.mode,
      ok: false,
      errorCode: "BACKEND_EXCEPTION"
    });
    logger.warn("gaming.backend.failure", {
      ...requestLogContext,
      mode: gamingIntent.mode,
      confidence: gamingIntent.confidence,
      errorCode: "BACKEND_EXCEPTION"
    });
    return ResponseComposerAgent.composeBackendFailureFallback({
      intent: gamingIntent,
      error
    });
  }
}

export const ArcanosGaming = {
  name: "ARCANOS:GAMING",
  description: "Deterministic gameplay guide, build, and meta advisor.",
  gptIds: ["arcanos-gaming", "gaming"],
  defaultAction: "query",
  defaultTimeoutMs: getGamingModuleTimeoutMs(),
  actions: {
    async query(payload: unknown) {
      try {
        return await handleGamingRequest(payload);
      } catch (error: unknown) {
        if (getRequestAbortSignal()?.aborted || isAbortError(error)) {
          throw error;
        }
        logger.error("gaming.request.failure", {
          ...buildGamingRequestLogContext(),
          errorCode: "MODULE_ERROR"
        });
        return formatGamingError({
          mode: resolveGamingMode(payload),
          error: {
            code: "MODULE_ERROR",
            message: "ARCANOS Gaming could not complete the request safely."
          }
        });
      }
    },
  },
};

export default ArcanosGaming;
