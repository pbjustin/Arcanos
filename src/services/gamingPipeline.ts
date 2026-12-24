import { resolveGamingRequestEdition } from '@shared/gaming/gamingGameIdentity.js';
import type OpenAI from 'openai';
import { runTrinityWritingPipeline } from "@core/logic/trinityWritingPipeline.js";
import { gamingSelectionNotice } from '@core/logic/trinityHonesty.js';
import { logger } from "@platform/logging/structuredLogging.js";
import { createRuntimeBudgetWithLimit, getSafeRemainingMs, type RuntimeBudget } from "@platform/resilience/runtimeBudget.js";
import {
  createAbortError,
  getRequestAbortContext,
  getRequestAbortSignal,
  getRequestRemainingMs,
  isAbortError,
  runWithRequestAbortTimeout
} from "@arcanos/runtime";
import {
  GAMING_RUNTIME_BUDGET_SAFETY_BUFFER_MS,
  getGamingConfiguredStageTimeoutMs,
  getGamingExecutionBudget,
  getGamingRagChunkChars,
  getGamingRagMaxChunks,
  getGamingRagMaxSources,
  getGamingReadingContextMaxChars,
  getGamingWebContextMaxChars,
  resolveGamingGenerationBudget,
  type GamingGenerationStage
} from "@services/gamingConfig.js";
import { getOpenAIClientOrAdapter } from "@services/openai/clientBridge.js";
import { assessGamingProgressionRequest } from "@shared/gaming/gamingProgressionPolicy.js";
import { buildGamingRecoveryResponse, resolveGamingRecoveryClass } from "@shared/gaming/gamingRecoveryResponse.js";
import { tryExtractExactLiteralPromptShortcut } from "@services/exactLiteralPromptShortcut.js";
import {
  formatGamingSuccess,
  type GamingDiscoveryFailureReason,
  type GamingDiscoveryReason,
  type GamingEvidenceRequest,
  type GamingFallbackReason,
  type GamingGrounding,
  type GamingMode,
  type GamingSuccessEnvelope,
  type ValidatedGamingRequest
} from "@services/gamingModes.js";
import { buildGamingDiscoveryQuery } from "@services/gamingSourceDiscovery.js";
import {
  buildGamingGroundingSummary,
  createGamingSuppliedGuideEvidenceError,
  resolveGamingExecutionOutcome
} from "@shared/gaming/gamingGrounding.js";
import {
  extractExplicitGamingVersions,
  textContainsExactGamingVersion
} from "@services/gamingVersion.js";
import { redactString } from "@shared/redaction.js";
import { hasVisibleContent } from "@shared/promptUtils.js";
import { GAMING_JUDGE_RESERVE_MS, GAMING_READING_TIMEOUT_MS, gamingEvidenceValidationMode, gamingJudgeGenerationContext, gamingJudgeReserveMs, gamingReadingCovers, gamingReadingWriterNotes, gamingLinesBesideReading, gamingTextsOfReading, hasCurrentGamingJudgment,
  hasCurrentGamingReading, judgeGamingAnswer, readGamingEvidence, type GamingEvidenceReading, type GamingJudgment, type GamingJudgmentDiagnostic } from './gamingEvidenceJudge.js';
import type { GamingDelivery } from './gamingAnswerDelivery.js';
import { gamingClaimSupportPending, gamingSemanticLaneEligible, gamingUnansweredPartLabels } from '@shared/gaming/gamingSemanticLane.js';
import { buildGamingTrinityPrompt } from "@services/gamingPromptBuilder.js";
import {
  buildGamingRagContext,
  collectGamingGuideUrls,
  isGamingFreshnessSensitive,
  isCitableGamingWebSource,
  type GamingRagContext
} from "@services/gamingWebContext.js";
import {
  buildStoredGamingKnowledgeContext,
  type GamingStoredKnowledgeContext
} from "@services/gamingSourceIngestion.js";
import { selectGamingReviewableEvidence } from '@shared/gaming/gamingSemanticSelection.js';
import { formatStoredGamingEvidence } from "@services/gamingStoredKnowledge.js";
import { GAMING_QUESTION_READ, normalizeGamingVersionContext, pickGamingPlayerContext, resolveGamingPlayerContext, type GamingPlayerContext } from "@shared/gaming/gamingPlayerContext.js";
import { resolveGamingAnswerPolicy } from "@shared/gaming/gamingAnswerPolicy.js";
import { GAMING_HYBRID_INTAKE } from '@shared/gaming/gamingGuideIntakeCore.js';
import { readGamingMarkdownCitationDestination, withoutGamingMarkdownLinkTitles } from '@shared/gaming/gamingHybridPolicyCore.js';
import { assessGamingClearEvidence, assessGamingRequestCoverage } from '@shared/gaming/gamingClearEvidence.js';
import { createGamingGameplaySelection, requiresGamingBoundExecution } from './gamingGameplaySelection.js';
import { GAMING_SELECTION_REJECTED, readGamingSelection } from './gamingEvidenceSelection.js';
import { gamingLexicalTokens, type GamingCoverageIntent } from '@shared/gaming/gamingRetrievalPolicy.js';
import { gamingClearHash, type GamingClearAssessment } from '@shared/gaming/gamingClearPolicy.js';
import { checkGamingAnswerIntegrity, checkGamingConversationalAnswerIntegrity, gamingAnswerQualifications,
  createGamingEvidenceClaims, createGamingProseCitations, GAMING_WRITER_READING_RULES, PARTIAL_EXTRACTION_QUALIFICATION, PATCH_EXCERPT_QUALIFICATION,
  gamingAnswerDatesItsSources, gamingCitedLinesName, gamingClaimsBeyondEvidence, gamingVisibleProse, requiresGamingClosedPassages, resolveGamingGuideCitations, retainGamingSubjectClaims } from '@services/gamingAnswerIntegrity.js';
import { formatGamingGuidePresentation } from '@services/gamingGuidePresentation.js';
import { GAMING_FILTERED_ANSWER_REASON, GAMING_PRE_LIMITATION_CANDIDATE, GAMING_PRESENTED_ANSWER, GAMING_UNSTATED_PARTS,
  type GamingPresentedAnswer, type GamingUnstatedParts } from '@shared/gaming/gamingPresentedAnswerBinding.js';
import { GAMING_CLEAR_PRESENTATION_POLICY_VERSION, GAMING_CONVERSATIONAL_SYSTEM_POLICY, type GamingPromptInput } from '@shared/gaming/gamingPromptCore.js';
import { requiresGamingLiveCurrentness, resolveGamingFreshnessDisposition, type GamingFreshnessRequirement } from '@shared/gaming/gamingQuestionFreshnessPolicy.js';
import { gamingAnswerClaimsVerifiedCurrentness } from '@shared/gaming/gamingFreshnessDisposition.js';
import { gamingIntegrityFailure, projectGamingClaimCounts, type GamingCitationResolution, type GamingClaimCounts,
  type LiveValidationStageEvent } from '@shared/gaming/liveValidationObservation.js';

export type GamingPipelineInput = Pick<
  ValidatedGamingRequest,
  "mode" | "prompt" | "game" | "guideUrl" | "guideUrls" | "evidenceOrigin" | "requestedVersion" | "evidenceAttempt" | "auditEnabled"
> & GamingPlayerContext & {
  /** Region already validated by the hybrid request contract. */
  region?: string;
  freshnessRequirement?: GamingFreshnessRequirement;
  /** Untrusted, request-local ranking terms for grounded hybrid retrieval. */
  semanticTerms?: readonly string[];
  /** Request-derived title for preferring a verified ordered section. */
  procedureFocus?: string;
  coverageIntent?: GamingCoverageIntent;
  /** Server-selected before retrieval. An empty object still selects conversation. */
  conversation?: GamingPromptInput['conversation'] & { clarified?: boolean };
};

type GamingWebSource = GamingSuccessEnvelope["data"]["sources"][number];

type GamingLogContext = {
  module: "ARCANOS:GAMING";
  route: "gaming";
  mode: GamingMode;
  sourceEndpoint: string;
  requestId?: string;
  traceId?: string;
  promptLength: number;
  gameProvided: boolean;
  game?: string;
  guideSourceCount: number;
};

function readTimeoutPhase(error: unknown): string | undefined {
  if (!error || typeof error !== "object") {
    return undefined;
  }

  const candidate = error as Record<string, unknown>;
  for (const key of ["timeoutPhase", "trinityStage", "stage"]) {
    const value = candidate[key];
    if (typeof value === "string" && value.trim().length > 0) {
      return value.trim();
    }
  }

  return undefined;
}

function readErrorString(error: unknown, key: string): string | undefined {
  if (!error || typeof error !== "object") {
    return undefined;
  }

  const value = (error as Record<string, unknown>)[key];
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function createGamingGameRequiredError(mode: GamingMode): Error {
  const error = new Error(`Gaming mode '${mode}' requires a reliably detected game.`);
  Object.assign(error, { code: "GAMING_GAME_REQUIRED", mode });
  return error;
}

const PROVIDER_TIMEOUT_ERROR_MARKERS = [
  "openai_call_aborted_due_to_budget",
  "runtime_budget_exhausted",
  "runtimebudgetexceeded",
  "budgetexceeded",
  "watchdog threshold",
  "execution aborted by watchdog"
];

const PROVIDER_COMPLETION_INCOMPLETE_FALLBACK_REASON = "PROVIDER_COMPLETION_INCOMPLETE";
const PURE_PROVIDER_REFUSAL_MAX_CHARS = 320;
const MAX_GAMING_INTEGRITY_DIAGNOSTIC_CHARS = 120;
const MAX_GAMING_INTEGRITY_OUTPUT_CHARS = 1_000_000;
const MAX_GAMING_INTEGRITY_ISSUES = 8;
const GAMING_STORED_RETRIEVAL_TIMEOUT_MS = 1_000;
// Fetch time says nothing about publication currency; keep unversioned claims to a narrow release window.
const GAMING_RECENT_PUBLICATION_MAX_AGE_MS = 30 * 24 * 60 * 60_000;
const GAMING_INTEGRITY_ISSUES = new Set([
  "abrupt_mid_sentence_ending",
  "broken_numbering",
  "fallback_spliced_mid_answer"
]);

type GamingCitationNormalization = {
  response: string;
  maxInlineSourceRef: number;
  applied: boolean;
};

function getGamingStoredRetrievalTimeoutMs(): number {
  const remainingMs = getRequestRemainingMs();
  return remainingMs === null
    ? GAMING_STORED_RETRIEVAL_TIMEOUT_MS
    : Math.max(1, Math.min(GAMING_STORED_RETRIEVAL_TIMEOUT_MS, remainingMs));
}

/** Failed-source diagnostics remain public metadata; they never consume an evidence index. */
function omitGamingDiagnosticContextBlocks(context: string, sources: GamingWebSource[]): string {
  let omit = false;
  return context.split("\n").filter(line => {
    const match = line.match(/^\[Source (\d+)\] (https?:\/\/\S+)$/u);
    if (match) {
      const source = sources[Number(match[1]) - 1];
      if (source?.url === match[2]) omit = !isCitableGamingWebSource(source);
    }
    return !omit;
  }).join("\n").trim();
}

function hasCurrentStoredGamingEvidence(
  sources: GamingStoredKnowledgeContext["sources"],
  input: GamingPipelineInput
): boolean {
  const requestedVersions = Array.from(new Set([
    ...(input.requestedVersion ? [input.requestedVersion] : []),
    ...extractExplicitGamingVersions({ prompt: input.prompt, game: input.game })
  ]));
  if (requestedVersions.length > 0) {
    return requestedVersions.every((version) =>
      sources.some((source) =>
        Boolean(source.verifiedPatchVersion)
        && textContainsExactGamingVersion(
          source.verifiedPatchVersion ?? "",
          version
        )
      )
    );
  }

  return sources.some((source) => {
    if (
      !source.publishedAt
      || (source.sourceType !== "official" && source.sourceType !== "patch_notes")
    ) {
      return false;
    }
    const publishedAtMs = Date.parse(source.publishedAt);
    const publicationAgeMs = Date.now() - publishedAtMs;
    return Number.isFinite(publishedAtMs)
      && publicationAgeMs >= 0
      && publicationAgeMs <= GAMING_RECENT_PUBLICATION_MAX_AGE_MS;
  });
}

function isGamingProviderTimeoutError(error: unknown): boolean {
  if (isAbortError(error)) {
    return true;
  }

  if (!error || typeof error !== "object") {
    return false;
  }

  const candidate = error as { name?: unknown; code?: unknown; message?: unknown };
  const values = [candidate.name, candidate.code, candidate.message]
    .filter((value): value is string => typeof value === "string")
    .map((value) => value.toLowerCase());

  return values.some((value) =>
    PROVIDER_TIMEOUT_ERROR_MARKERS.some((marker) => value.includes(marker))
  );
}

function isGamingProviderCompletionIncompleteError(error: unknown): boolean {
  return readErrorString(error, "code") === "OPENAI_COMPLETION_INCOMPLETE";
}

function readBoundedGamingIntegrityString(error: unknown, key: string): string | undefined {
  const value = readErrorString(error, key);
  if (!value) {
    return undefined;
  }

  const normalized = value
    .normalize("NFKC")
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]/gu, " ")
    .replace(/\s+/gu, " ")
    .trim()
    .slice(0, MAX_GAMING_INTEGRITY_DIAGNOSTIC_CHARS);
  return normalized.length > 0 ? normalized : undefined;
}

function readGamingIntegrityBoolean(error: unknown, key: string): boolean | undefined {
  if (!error || typeof error !== "object") {
    return undefined;
  }
  const value = (error as Record<string, unknown>)[key];
  return typeof value === "boolean" ? value : undefined;
}

function readGamingIntegrityOutputChars(error: unknown): number | undefined {
  if (!error || typeof error !== "object") {
    return undefined;
  }
  const value = (error as Record<string, unknown>).outputChars;
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    ? Math.min(value, MAX_GAMING_INTEGRITY_OUTPUT_CHARS)
    : undefined;
}

function readGamingIntegrityIssues(error: unknown): string[] {
  if (!error || typeof error !== "object") {
    return [];
  }
  const issues = (error as Record<string, unknown>).integrityIssues;
  return Array.isArray(issues)
    ? Array.from(new Set(
        issues.filter(
          (issue): issue is string => typeof issue === "string" && GAMING_INTEGRITY_ISSUES.has(issue)
        )
      )).slice(0, MAX_GAMING_INTEGRITY_ISSUES)
    : [];
}

function isPureGamingProviderRefusal(value: string): boolean {
  const normalized = value
    .normalize("NFKC")
    .replace(/[\u2018\u2019]/gu, "'")
    .replace(/\s+/gu, " ")
    .trim();
  if (normalized.length === 0 || normalized.length > PURE_PROVIDER_REFUSAL_MAX_CHARS) {
    return false;
  }

  const refusalText = normalized.replace(
    /^(?:(?:[-*>#\u2022]+\s*)|(?:(?:sorry|unfortunately|regrettably)\s*[,!:-]?\s*)|(?:as\s+an?\s+(?:ai|language\s+model)\s*[,!:-]?\s*))+/iu,
    ""
  );
  const refusalStart = /^(?:(?:i|we)\s+can(?:not|'t)|(?:i(?:\s+am|'m)|we(?:\s+are|'re))\s+unable\s+to|(?:i|we)\s+do(?:n't|\s+not)\s+have)\b/iu.exec(refusalText);
  if (!refusalStart) return false;
  // Match only a complete generic refusal so a limitation alongside real guidance survives.
  const genericRefusal = /^(?:help(?:\s+with\s+(?:this|that)(?:\s+request)?)?|answer(?:\s+(?:this|that|your)\s+question)?|provide\s+(?:this|that|the\s+requested)\s+information)[.!?]*$/iu;
  if (genericRefusal.test(refusalText.slice(refusalStart[0].length).trimStart())) return true;

  const namesUnavailableCapability = /\b(?:browse|call\s+tools?|access\s+(?:the\s+)?(?:web|live\s+external\s+data)|verify\s+(?:any\s+)?external\s+state)\b/iu.test(normalized);
  const continuesWithAnswer = /\b(?:but|however|still|instead|based\s+on|using\s+(?:the\s+)?(?:provided|supplied))\b/iu.test(refusalText);
  const hasAdditionalSentence = /[.!?;]\s+\S/iu.test(refusalText);
  return namesUnavailableCapability && !continuesWithAnswer && !hasAdditionalSentence;
}

/** Remove complete citation links for the substance check without modifying the candidate. */
function stripNumberedMarkdownCitations(answer: string): string {
  let remaining = "";
  let cursor = 0;
  for (const match of answer.matchAll(/\[\s*(?:sources?\s+)?\d+(?:\s*,\s*\d+)*\s*\]\(/giu)) {
    if (match.index < cursor) continue;
    const start = match.index + match[0].length;
    const destination = readGamingMarkdownCitationDestination(answer.slice(start));
    if (!destination) continue;
    remaining += answer.slice(cursor, match.index) + " ";
    cursor = start + destination.end;
  }
  return remaining + answer.slice(cursor);
}

function classifyGamingProviderFallbackReason(timeoutPhase?: string): GamingFallbackReason {
  const normalizedPhase = timeoutPhase?.toLowerCase();
  if (
    normalizedPhase === "intake" ||
    normalizedPhase === "reasoning" ||
    normalizedPhase === "final" ||
    normalizedPhase === "provider" ||
    normalizedPhase?.includes("direct-answer") === true ||
    normalizedPhase?.includes("direct_answer") === true
  ) {
    return "INTAKE_UPSTREAM_TIMEOUT";
  }
  if (normalizedPhase === "retrieval") {
    return "INTAKE_RETRIEVAL_TIMEOUT";
  }
  if (normalizedPhase === "parse") {
    return "INTAKE_PARSE_TIMEOUT";
  }
  return "INTAKE_UNKNOWN_TIMEOUT";
}

function estimateResponsePayloadChars(response: string, sources: GamingWebSource[]): number {
  return sources.reduce(
    (total, source) =>
      total + source.url.length + (source.snippet?.length ?? 0) + (source.error?.length ?? 0),
    response.length
  );
}

function logGamingIntakeStep(
  logContext: GamingLogContext,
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

function parseCitationNumbers(value: string): number[] {
  return Array.from(value.matchAll(/\d+/g))
    .map((match) => Number.parseInt(match[0], 10))
    .filter((number) => Number.isInteger(number) && number > 0);
}

function formatCitationNumbers(numbers: number[], sourceCount: number, wrapper: "paren" | "bracket"): string {
  const validNumbers = Array.from(new Set(numbers.filter((number) => number <= sourceCount)));
  if (validNumbers.length === 0) {
    return "";
  }

  const label = validNumbers.length === 1 ? "source" : "sources";
  const joined = validNumbers.join(", ");
  if (wrapper === "bracket") {
    return `[${label === "source" ? "Source" : "Sources"} ${joined}]`;
  }

  return `(${label} ${joined})`;
}

export function normalizeGamingInlineSourceReferences(
  response: string, sourceCount: number, purpose: 'presentation' | 'substance' = 'presentation'
): GamingCitationNormalization {
  let maxInlineSourceRef = 0;
  let applied = false;
  // Repair only the gap left by a removed citation. Preserve all other spacing,
  // including code, list indentation, and trailing Markdown hard-break spaces.
  const replaceReferences = (text: string, pattern: RegExp, rewrite: (
    fullMatch: string, rawNumbers: string, offset: number, fullText: string
  ) => string): string => {
    let result = '';
    let cursor = 0;
    for (const match of text.matchAll(pattern)) {
      const offset = match.index;
      result += text.slice(cursor, offset);
      const replacement = rewrite(match[0], match[1], offset, text);
      cursor = offset + match[0].length;
      if (replacement) {
        result += replacement;
        continue;
      }
      const trailing = /^[ \t]*/u.exec(text.slice(cursor))?.[0] ?? '';
      const linePrefix = result.slice(result.lastIndexOf('\n') + 1);
      const leading = /[ \t]+$/u.exec(result)?.[0] ?? '';
      const next = text[cursor + trailing.length];
      if (linePrefix.trim()) {
        result = result.slice(0, result.length - leading.length);
        if (!next || next === '\r' || next === '\n') result += trailing;
        else if ((leading || trailing) && !/[.,;:!?]/u.test(next)) result += ' ';
      }
      cursor += trailing.length;
    }
    return result + text.slice(cursor);
  };
  const normalizeMatch = (fullMatch: string, rawNumbers: string, wrapper: "paren" | "bracket"): string => {
    const numbers = parseCitationNumbers(rawNumbers);
    for (const number of numbers) {
      maxInlineSourceRef = Math.max(maxInlineSourceRef, number);
    }

    const normalized = formatCitationNumbers(numbers, sourceCount, wrapper);
    if (normalized !== fullMatch) {
      applied = true;
    }
    return normalized;
  };

  let normalized = replaceReferences(response, /\[(?:sources?)\s+([\d,\s]+)\]/gi, (fullMatch, rawNumbers: string) =>
      normalizeMatch(fullMatch, rawNumbers, "bracket")
    );
  // Checkboxes and key labels are meaningful in presentation, but cannot turn a refusal into guidance.
  const bareReferences = purpose === 'substance' ? /\[([\d,\s]+)\]/g : /\[([,\s]*\d[\d,\s]*)\]/g;
  normalized = replaceReferences(normalized, bareReferences, (fullMatch, rawNumbers: string) => {
      const numbers = parseCitationNumbers(rawNumbers);
      for (const number of numbers) {
        maxInlineSourceRef = Math.max(maxInlineSourceRef, number);
      }

      const validNumbers = Array.from(new Set(numbers.filter((number) => number <= sourceCount)));
      const normalizedMatch = validNumbers.length > 0 ? `[${validNumbers.join(", ")}]` : "";
      if (normalizedMatch !== fullMatch) {
        applied = true;
      }
      return normalizedMatch;
    });
  normalized = replaceReferences(normalized, /\((?:sources?)\s+([\d,\s]+)\)/gi, (fullMatch, rawNumbers: string) =>
      normalizeMatch(fullMatch, rawNumbers, "paren")
    );
  normalized = replaceReferences(normalized, /\b(?:sources?)\s+(\d+(?:\s*,\s*\d+)*)\b/gi, (
      fullMatch: string,
      rawNumbers: string,
      offset: number,
      fullText: string
    ) => {
      const previousChar = fullText[offset - 1];
      const nextChar = fullText[offset + fullMatch.length];
      if (previousChar === "[" || previousChar === "(" || nextChar === "]" || nextChar === ")") {
        return fullMatch;
      }

      const numbers = parseCitationNumbers(rawNumbers);
      for (const number of numbers) {
        maxInlineSourceRef = Math.max(maxInlineSourceRef, number);
      }

      const normalized = formatCitationNumbers(numbers, sourceCount, "paren");
      if (normalized !== fullMatch) {
        applied = true;
      }
      return normalized;
    }).trim();

  return {
    response: normalized,
    maxInlineSourceRef,
    applied
  };
}

function formatGameplaySuccessWithLogs(params: {
  mode: GamingMode;
  response: string;
  sources: GamingWebSource[];
  logContext: GamingLogContext;
  requestStartedAt: number;
  retrievedSourceCount?: number;
  omittedSourceCount?: number;
  fallbackReason?: GamingFallbackReason;
  discoveryReason?: GamingDiscoveryReason;
  discoveryFailureReason?: GamingDiscoveryFailureReason;
  evidenceRequest?: GamingEvidenceRequest;
  grounding?: GamingGrounding;
  answerBinding?: GamingPresentedAnswer;
  /** Request parts that the selected evidence was found not to state, or a conflict in it. */
  unstatedParts?: GamingUnstatedParts;
}): GamingSuccessEnvelope {
  const postprocessStartedAt = Date.now();
  const citableSourceCount = params.sources.filter(isCitableGamingWebSource).length;
  const citationNormalization = normalizeGamingInlineSourceReferences(params.response, citableSourceCount);
  const response = params.answerBinding ? params.response : citationNormalization.response;
  const grounding: GamingGrounding = params.grounding ?? {
    groundingStatus: "unavailable",
    requestedSourceCount: 0,
    fetchedSourceCount: 0,
    fetchedSuppliedSourceCount: 0,
    usableSourceCount: 0,
    citableSourceCount: 0,
    selectedChunkCount: 0,
    suppliedEvidenceSourceCount: 0,
    groundedInSuppliedEvidence: false
  };
  // Retrieval availability is distinct from a provider or deterministic fallback answer.
  const responseGrounding = {
    ...grounding,
    groundedInSuppliedEvidence: !params.fallbackReason && grounding.groundedInSuppliedEvidence
  };
  logger.info("gaming.postprocess.start", {
    ...params.logContext,
    responseChars: params.response.length,
    sourceCount: params.sources.length,
    retrievedSourceCount: params.retrievedSourceCount ?? params.sources.length,
    publicSourceCount: params.sources.length,
    citableSourceCount,
    omittedSourceCount: params.omittedSourceCount ?? 0,
    maxInlineSourceRef: citationNormalization.maxInlineSourceRef,
    citationNormalizationApplied: !params.answerBinding && citationNormalization.applied,
    ...(params.fallbackReason ? { fallbackReason: params.fallbackReason } : {})
  });

  const envelope = formatGamingSuccess({
    mode: params.mode,
    data: {
      response,
      sources: params.sources,
      grounding: responseGrounding,
      ...(params.fallbackReason ? { fallbackReason: params.fallbackReason } : {}),
      ...(params.discoveryReason ? { discoveryReason: params.discoveryReason } : {}),
      ...(params.discoveryFailureReason
        ? { discoveryFailureReason: params.discoveryFailureReason }
        : {}),
      ...(params.evidenceRequest ? { evidenceRequest: params.evidenceRequest } : {})
    }
  });
  if (params.answerBinding) Object.defineProperty(envelope.data, GAMING_PRESENTED_ANSWER, {
    value: Object.freeze(params.answerBinding), enumerable: false
  });
  if (params.unstatedParts) Object.defineProperty(envelope.data, GAMING_UNSTATED_PARTS, {
    value: Object.freeze(params.unstatedParts), enumerable: false
  });

  logger.info("gaming.postprocess.end", {
    ...params.logContext,
    postprocessMs: Date.now() - postprocessStartedAt,
    responseChars: response.length,
    sourceCount: params.sources.length,
    retrievedSourceCount: params.retrievedSourceCount ?? params.sources.length,
    publicSourceCount: params.sources.length,
    citableSourceCount,
    omittedSourceCount: params.omittedSourceCount ?? 0,
    maxInlineSourceRef: citationNormalization.maxInlineSourceRef,
    citationNormalizationApplied: !params.answerBinding && citationNormalization.applied,
    ...(params.fallbackReason ? { fallbackReason: params.fallbackReason } : {})
  });

  const payloadEstimateStartedAt = Date.now();
  const responsePayloadChars = estimateResponsePayloadChars(response, params.sources);
  logger.info("gaming.response.serialization", {
    ...params.logContext,
    serializedByTransport: true,
    payloadEstimateMs: Date.now() - payloadEstimateStartedAt,
    responsePayloadChars
  });
  logger.info("gaming.request.end", {
    ...params.logContext,
    ok: true,
    executionOutcome: resolveGamingExecutionOutcome(params.fallbackReason),
    grounding: responseGrounding,
    groundingStatus: responseGrounding.groundingStatus,
    groundedInSuppliedEvidence: responseGrounding.groundedInSuppliedEvidence,
    totalElapsedMs: Date.now() - params.requestStartedAt
  });

  return envelope;
}

function buildGamingProviderFallbackResponse(params: {
  input: GamingPipelineInput;
  sources: GamingWebSource[];
  fallbackReason: string;
  timeoutPhase?: string;
  sourceKnown?: boolean;
}): string {
  const recovery = {
    ...params.input,
    sourceKnown: params.sourceKnown ?? params.sources.some(isCitableGamingWebSource),
    evidenceSelected: params.sources.some(isCitableGamingWebSource),
    timedOut: params.fallbackReason.includes("TIMEOUT") && params.timeoutPhase !== "retrieval"
  };
  logger.info("gaming.recovery.selected", {
    module: "ARCANOS:GAMING", mode: params.input.mode,
    requestId: getRequestAbortContext()?.requestId,
    recoveryClass: resolveGamingRecoveryClass(recovery),
    fallbackReason: params.fallbackReason,
    ...(params.timeoutPhase ? { timeoutPhase: params.timeoutPhase } : {}),
    sourceKnown: recovery.sourceKnown,
    evidenceSelected: recovery.evidenceSelected
  });
  return buildGamingRecoveryResponse(recovery);
}
function buildGamingRunOptions(mode: GamingMode, conversational: boolean) {
  const researchGuide = mode === "guide" && !conversational;
  return {
    answerMode: conversational || mode === "build" ? "direct" as const : "explained" as const,
    ...(researchGuide ? { requestedVerbosity: "normal" as const, gamingGuideIntakePolicy: "compact-v1" as const } : {}),
    strictUserVisibleOutput: true,
    disableOptionalSideEffects: true,
    redactAuditContent: true
  };
}

export interface GamingPreparedEvidence {
  /** Tentative frontend reading, excluded from source and coverage decisions. */
  interpretation?: GamingPromptInput['researchInterpretation'];
  /** Internal authorization scope; never accepted from the public request body. */
  actorScopeHash?: string;
  knowledge: GamingStoredKnowledgeContext;
  current: boolean;
  /** Backend qualification for an acquired guide or a verified release scope. */
  scopedNotice?: string;
  /** Internal permission to describe supported evidence with unresolved applicability. */
  allowSourceScopedDelivery?: boolean;
  /** Hybrid-only grant after the bounded currentness operation was exhausted. */
  advisoryFreshnessAllowed?: boolean;
  qualification: string;
  clearEvidenceAssessment?: GamingClearAssessment;
  /** Backend-only v2 policy retained through admission and delivery. */
  requireRequestCoverage?: boolean;
  /** The hybrid delivery gate verifies typed prose against its selected evidence. */
  verifyTypedCoverageAtDelivery?: boolean;
  /** Backend-only: the hybrid service routed this request to the semantic lane.
   * The answer is written from evidence read whole and needs a current verdict. */
  semanticLane?: boolean;
  evidenceClaimCoverage?: import('@shared/gaming/gamingClearEvidence.js').GamingRequestCoverageAssessment;
  documentedOverviewCoverage?: GamingPreparedEvidence['evidenceClaimCoverage'];
  /** Coverage for the default passage selection of an ordinary guide answer. */
  passageSelectionCoverage?: GamingPreparedEvidence['evidenceClaimCoverage'];
  /** Bound to this workflow's selected evidence, never serialized into a prompt. */
  reviewGamingClaim?: import('@core/logic/trinityTypes.js').TrinityRunOptions['reviewGamingClaim'];
  gamingPatchSelection?: import('@core/logic/trinityTypes.js').GamingEvidenceSelection;
  gamingGameplaySelection?: import('./gamingGameplaySelection.js').GamingGameplaySelection;
  /** The workflow can still take more pages. An answer that has to leave a part of the question open waits for them. */
  searchRemaining?: boolean;
  /** Internal, actor/workflow-valid acquired receipts; never a public discovery hint. */
  suppliedGuides?: Array<{ requestedUrl: string; sourceId: string; publicUrl: string }>;
}

/** Server-only timing and failure metadata, no prompts, evidence passages or answers. */
export interface GamingPipelineStageObservation extends LiveValidationStageEvent {
  stage: 'selection' | 'intake' | 'reasoning' | 'final' | 'generation';
}

/** Server-owned transient execution dependencies; never accepted from a public request body. */
export interface GamingPipelineRuntime {
  client: OpenAI;
  /** This isolated lane acquires live documents without reading durable backend data. */
  skipStoredRetrieval: true;
  onRetrieval?: (result: GamingRagContext) => void;
  onEvidenceAssessment?: (assessment: GamingClearAssessment) => void;
  observeGamingFixtureAnswer?: import('@core/logic/trinityTypes.js').TrinityRunOptions['observeGamingFixtureAnswer'];
  onStage?: (event: Readonly<GamingPipelineStageObservation>) => void;
}

function observeGamingPipelineStage(runtime: GamingPipelineRuntime | undefined, event: GamingPipelineStageObservation): void {
  try {
    runtime?.onStage?.(Object.freeze({ ...event }));
  } catch {
    logger.warn('Gaming stage observer failed.', { module: 'ARCANOS:GAMING', stage: event.stage });
  }
}

/**
 * The closed patch report, where it holds every line that the reading listed. It picks single sentences of the publisher's article by
 * their wording and checks them by rules made for prose, so a change can be missing from it without a word. The question is then
 * written and reviewed like any other. So it is where the article holds a line beside those that may restrict or withdraw one of them,
 * because no second model would notice that the reading passed over it. No review follows, so the final stage neither adds a line of the catalog nor drops one:
 * the publisher's line may announce what is only planned.
 */
function completePatchReport(offered: GamingPreparedEvidence['gamingPatchSelection'], reading: GamingEvidenceReading | undefined) {
  if (!offered) return;
  const { facts } = JSON.parse(offered.sourceCatalog) as { facts: Array<{ id: string; excerpt: string; source: number }> };
  const listed = gamingTextsOfReading(reading, facts.map(({ source, excerpt }) => ({ source, text: excerpt })));
  if (!listed) return;
  const { listed: printed, beside } = gamingLinesBesideReading(reading);
  const subjects = printed.map(line => new Set(gamingLexicalTokens(line).filter(word => word.length > 3 && !/^(?:where|would|when|with|that|this|from|were|been|have|could|which|after|before|fixed|issue)$/u.test(word))));
  if (beside.some(line => /\b(?:only|except|unless|(?:does|do)\s+not\s+apply|planned|withdrawn|reverted|undone|postponed|delayed|temporar\p{L}*|until)\b/iu.test(line)
    || subjects.some(words => gamingLexicalTokens(line).filter(word => words.has(word)).length > 1))) return;
  const print = () => offered.render(JSON.stringify({ claims: facts.filter((_, index) => listed.has(index)).map(fact => fact.id) }));
  try { print(); } catch { return; }
  return { ...offered, render(candidate: string) {
    readGamingSelection(candidate, facts.map(fact => fact.id));
    return print();
  } };
}

export async function runGameplayPipeline(params: GamingPipelineInput, prepared?: GamingPreparedEvidence,
  runtime?: GamingPipelineRuntime): Promise<GamingSuccessEnvelope> {
  if (params.mode === "guide" && !params.contextOrigins) {
    params = { ...params, ...resolveGamingPlayerContext(params, params.prompt) };
  }
  params = { ...params, edition: resolveGamingRequestEdition(params) };
  const requestStartedAt = Date.now();
  const sourceEndpoint = `arcanos-gaming.${prepared && params.mode !== 'guide' ? 'hybrid-' : ''}${params.mode}`;
  const requestContext = getRequestAbortContext();
  const requestId = requestContext?.requestId;
  const traceId = requestId;
  const guideUrls = collectGamingGuideUrls(params);
  const guideSourceCount = new Set(guideUrls.filter((url): url is string =>
    typeof url === "string" && url.trim().length > 0
  ).map((url) => {
    try {
      const parsed = new URL(url.trim());
      parsed.hash = "";
      return parsed.href;
    } catch {
      return url.trim();
    }
  })).size;
  const conversation = params.conversation;
  if (conversation && (prepared || guideSourceCount > 0 || resolveGamingFreshnessDisposition(params) === 'REQUIRED')) {
    throw new Error('Conflicting Gaming generation route.');
  }
  const freshnessSensitive = !conversation && (Boolean(params.freshnessRequirement) || isGamingFreshnessSensitive(params));
  const suppliedGuideRequired = params.mode === "guide" && guideSourceCount > 0
    && !(params.evidenceOrigin === "frontend_web_search" && freshnessSensitive);
  const baseLogContext: GamingLogContext = {
    module: "ARCANOS:GAMING",
    route: "gaming",
    mode: params.mode,
    sourceEndpoint,
    ...(requestId ? { requestId } : {}),
    ...(traceId ? { traceId } : {}),
    promptLength: params.prompt.length,
    gameProvided: Boolean(params.game),
    ...(params.game ? { game: params.game } : {}),
    guideSourceCount
  };

  logger.info("gaming.request.start", { ...baseLogContext, answerMode: conversation ? 'conversation' : 'research' });
  if (params.mode === "guide") {
    logger.info("gaming.guide.policy", {
      ...baseLogContext,
      ...resolveGamingAnswerPolicy(params),
      contextOrigins: params.contextOrigins,
      contextConflicts: params.contextConflicts
    });
  }

  const shortcutStartedAt = Date.now();
  const exactLiteralShortcut = conversation ? undefined : tryExtractExactLiteralPromptShortcut(params.prompt);
  logGamingIntakeStep(baseLogContext, "shortcut", shortcutStartedAt, {
    ok: Boolean(exactLiteralShortcut)
  });
  if (exactLiteralShortcut && !suppliedGuideRequired && !prepared) {
    return formatGameplaySuccessWithLogs({
      mode: params.mode,
      response: exactLiteralShortcut.literal,
      sources: [],
      logContext: baseLogContext,
      requestStartedAt
    });
  }

  const retrievalStartedAt = Date.now();
  let webContext = "";
  let sources: GamingWebSource[] = [];
  let retrievalAttempted = guideUrls.length > 0;
  let retrievalHadUsableSources = false;
  // Keep live document retrieval distinct from stored-source merge telemetry.
  let retrievedSourceCount = 0;
  let publicSourceCount = 0;
  let omittedSourceCount = 0;
  let suppliedEvidenceSourceCount = 0;
  let suppliedSourceUrls: readonly string[] = [];
  let fetchedSuppliedSourceCount = 0;
  let selectedChunkCount = 0;
  let storedSourceKnown = false;
  let storedRetrievalUnavailable = false;
  let retrievedGame: string | undefined;
  let fallbackReason: GamingFallbackReason | undefined;
  let discoveryReason: GamingDiscoveryReason | undefined;
  let discoveryFailureReason: GamingDiscoveryFailureReason | undefined;
  let currentEvidenceAvailable = false;
  let clearKnowledge: GamingStoredKnowledgeContext = prepared?.knowledge ?? { context: '', sources: [], evidence: [] };
  if (prepared) {
    webContext = [prepared.knowledge.context, prepared.qualification].filter(Boolean).join('\n\n');
    sources = prepared.knowledge.sources.map(source => ({
      url: source.url, title: source.title, snippet: source.snippet, sourceId: source.sourceId,
      sourceType: source.sourceType, patchVersion: source.verifiedPatchVersion,
      fetchedAt: source.fetchedAt, origin: source.origin ?? 'stored'
    }));
    retrievedSourceCount = sources.length;
    publicSourceCount = sources.length;
    selectedChunkCount = prepared.knowledge.evidence?.length ?? 0;
    retrievalAttempted = true;
    retrievalHadUsableSources = sources.length > 0 && selectedChunkCount > 0;
    storedSourceKnown = prepared.knowledge.sourceKnown === true;
    currentEvidenceAvailable = prepared.current;
    if (prepared.suppliedGuides) {
      const normalizeSuppliedUrl = (value: string): string => {
        try { const url = new URL(value.trim()); url.hash = ''; return url.href; } catch { return value.trim(); }
      };
      const requiredUrls = new Set(guideUrls.map(normalizeSuppliedUrl));
      const matched = prepared.suppliedGuides.filter(receipt => requiredUrls.has(normalizeSuppliedUrl(receipt.requestedUrl))
        && prepared.knowledge.sources.some(source => source.sourceId === receipt.sourceId && source.url === receipt.publicUrl)
        && prepared.knowledge.evidence?.some(chunk => chunk.sourceId === receipt.sourceId && chunk.publicUrl === receipt.publicUrl && chunk.text.trim()));
      // Every explicitly required guide must have an acquired receipt and retained
      // passage. A partial mapping cannot turn unrelated discovery into supplied grounding.
      if ([...requiredUrls].every(url => matched.some(receipt => normalizeSuppliedUrl(receipt.requestedUrl) === url))) {
        fetchedSuppliedSourceCount = new Set(matched.map(receipt => normalizeSuppliedUrl(receipt.requestedUrl))).size;
        suppliedEvidenceSourceCount = new Set(matched.map(receipt => receipt.sourceId)).size;
      }
    }
  } else if (!conversation) try {
    const webContextResult = await buildGamingRagContext(gamingEvidenceValidationMode() !== 'legacy' && gamingSemanticLaneEligible(params)
      ? { ...params, evidenceReading: true } : params, baseLogContext, getRequestAbortSignal());
    runtime?.onRetrieval?.(structuredClone(webContextResult));
    clearKnowledge = webContextResult.clearKnowledge ?? { context: '', sources: [], evidence: [] };
    webContext = webContextResult.context;
    sources = webContextResult.sources;
    retrievalAttempted = webContextResult.retrievalEnabled;
    retrievalHadUsableSources = sources.some(isCitableGamingWebSource);
    retrievedSourceCount = webContextResult.retrievedSourceCount;
    publicSourceCount = webContextResult.publicSourceCount;
    omittedSourceCount = webContextResult.omittedSourceCount;
    suppliedEvidenceSourceCount = webContextResult.acceptedSuppliedSourceCount;
    suppliedSourceUrls = webContextResult.acceptedSuppliedSourceUrls;
    fetchedSuppliedSourceCount = webContextResult.fetchedSuppliedSourceCount;
    selectedChunkCount = webContextResult.selectedChunkCount;
    retrievedGame = webContextResult.detectedGame;
    fallbackReason = webContextResult.fallbackReason;
    discoveryReason = webContextResult.discoveryReason;
    discoveryFailureReason = webContextResult.discoveryFailureReason;
    currentEvidenceAvailable = webContextResult.currentEvidenceAvailable;
    logGamingIntakeStep(baseLogContext, "retrieval", retrievalStartedAt, {
      ok: true,
      retrievalEnabled: webContextResult.retrievalEnabled,
      retrievalReason: webContextResult.retrievalReason,
      discoveryEnabled: webContextResult.discoveryEnabled,
      discoveryTriggered: webContextResult.discoveryTriggered,
      discoveryReason: webContextResult.discoveryReason,
      ...(webContextResult.searchProvider ? { searchProvider: webContextResult.searchProvider } : {}),
      ...(webContextResult.searchQueryHash ? { searchQueryHash: webContextResult.searchQueryHash } : {}),
      searchResultCount: webContextResult.searchResultCount,
      candidateCount: webContextResult.candidateCount,
      rejectedCandidateCount: webContextResult.rejectedCandidateCount,
      fetchedCandidateCount: webContextResult.fetchedCandidateCount,
      acceptedSourceCount: webContextResult.acceptedSourceCount,
      suppliedCandidateCount: webContextResult.suppliedCandidateCount,
      acceptedSuppliedSourceCount: webContextResult.acceptedSuppliedSourceCount,
      rejectedSuppliedCandidateCount: webContextResult.rejectedSuppliedCandidateCount,
      discoveryCacheHit: webContextResult.discoveryCacheHit,
      discoveryElapsedMs: webContextResult.discoveryElapsedMs,
      candidateRankingElapsedMs: webContextResult.candidateRankingElapsedMs,
      ...(webContextResult.discoveryFailureReason
        ? { discoveryFailureReason: webContextResult.discoveryFailureReason }
        : {}),
      retrievalElapsedMs: webContextResult.retrievalElapsedMs,
      retrievalLatencyMs: webContextResult.retrievalElapsedMs,
      rankingElapsedMs: webContextResult.rankingElapsedMs,
      sourceCount: sources.length,
      retrievedSourceCount,
      publicSourceCount,
      omittedSourceCount,
      sourceDomains: webContextResult.sourceDomains,
      cacheHit: webContextResult.cacheHit,
      usableSourceCount: sources.filter(isCitableGamingWebSource).length,
      failedSourceCount: sources.filter((source) => Boolean(source.error)).length,
      clearPassed: webContextResult.clear.passed,
      ...(webContextResult.fallbackReason ? { fallbackReason: webContextResult.fallbackReason } : {})
    });
  } catch (error) {
    if (getRequestAbortSignal()?.aborted || isAbortError(error)) {
      throw error;
    }
    const errorCode = readErrorString(error, "code");
    const timeoutPhase = readTimeoutPhase(error) ?? (errorCode === "INTAKE_RETRIEVAL_TIMEOUT" ? "retrieval" : undefined);
    fallbackReason = timeoutPhase
      ? classifyGamingProviderFallbackReason(timeoutPhase)
      : "INTAKE_RETRIEVAL_FAILED";
    logger.warn("gaming.retrieval.failure", {
      ...baseLogContext,
      elapsedMs: Date.now() - retrievalStartedAt,
      ...(timeoutPhase ? { timeoutPhase } : {}),
      fallbackReason,
      errorName: error instanceof Error ? error.name : typeof error,
      ...(errorCode ? { errorCode } : {})
    });
    logGamingIntakeStep(baseLogContext, "retrieval", retrievalStartedAt, {
      ok: false,
      ...(timeoutPhase ? { timeoutPhase } : {}),
      retrievalEnabled: true,
      retrievalReason: "retrieval_exception",
      retrievalElapsedMs: Date.now() - retrievalStartedAt,
      retrievalLatencyMs: Date.now() - retrievalStartedAt,
      rankingElapsedMs: 0,
      sourceCount: 0,
      sourceDomains: [],
      cacheHit: false,
      fallbackReason
    });
  }

  let grounding: GamingGrounding = buildGamingGroundingSummary({
    requestedSourceCount: guideSourceCount,
    fetchedSourceCount: retrievedSourceCount,
    fetchedSuppliedSourceCount,
    sources,
    selectedChunkCount,
    suppliedEvidenceSourceCount
  });
  const evidenceError = suppliedGuideRequired ? createGamingSuppliedGuideEvidenceError(grounding) : null;
  if (evidenceError) {
    const error = evidenceError;
    grounding = error.grounding;
    logger.warn("gaming.grounding.insufficient", {
      ...baseLogContext,
      errorCode: error.code,
      grounding,
      providerInvoked: false
    });
    logger.info("gaming.request.end", {
      ...baseLogContext,
      ok: false,
      executionOutcome: "evidence_rejected",
      errorCode: error.code,
      grounding,
      groundingStatus: grounding.groundingStatus,
      groundedInSuppliedEvidence: false,
      totalElapsedMs: Date.now() - requestStartedAt
    });
    throw error;
  }

  const resolvedParams: GamingPipelineInput = !params.game && retrievedGame
    ? { ...params, game: retrievedGame }
    : params;
  if ((resolvedParams.mode === "build" || resolvedParams.mode === "meta") && !resolvedParams.game) {
    throw createGamingGameRequiredError(resolvedParams.mode);
  }

  const resolvedGame = resolvedParams.game;
  if (resolvedGame && !conversation && !prepared && !runtime?.skipStoredRetrieval) {
    const storedRetrievalStartedAt = Date.now();
    const storedRetrievalTimeoutMs = getGamingStoredRetrievalTimeoutMs();
    const liveEvidenceContext = omitGamingDiagnosticContextBlocks(webContext, sources);
    const liveCitableSources = sources.filter(isCitableGamingWebSource);
    const storedContextBudget = Math.max(0, getGamingWebContextMaxChars() - liveEvidenceContext.length - (liveEvidenceContext ? 2 : 0));
    let storedKnowledge: GamingStoredKnowledgeContext = { context: "", sources: [] };
    let storedRetrievalError: unknown;
    try {
      storedKnowledge = await runWithRequestAbortTimeout(
        {
          timeoutMs: storedRetrievalTimeoutMs,
          requestId,
          parentSignal: getRequestAbortSignal(),
          abortMessage: `Gaming stored retrieval timed out after ${storedRetrievalTimeoutMs}ms`
        },
        () => buildStoredGamingKnowledgeContext({
          failOnUnavailable: true,
          ...pickGamingPlayerContext(resolvedParams),
          game: resolvedGame,
          prompt: resolvedParams.prompt,
          mode: resolvedParams.mode,
          requestedVersion: resolvedParams.requestedVersion,
          sourceIndexOffset: liveCitableSources.length,
          maxContextChars: storedContextBudget,
          excludePublicUrls: sources.filter(isCitableGamingWebSource).map(source => source.url),
          queryTimeoutMs: storedRetrievalTimeoutMs,
          signal: getRequestAbortSignal() ?? undefined
        })
      );
    } catch (error) {
      if (getRequestAbortSignal()?.aborted) {
        throw error;
      }
      storedRetrievalError = error;
      storedRetrievalUnavailable = true;
      logger.warn("gaming.stored_retrieval_failed", {
        ...baseLogContext,
        elapsedMs: Date.now() - storedRetrievalStartedAt,
        timeoutMs: storedRetrievalTimeoutMs,
        errorName: error instanceof Error ? error.name : typeof error
      });
    }
    storedSourceKnown = storedKnowledge.sourceKnown === true || storedKnowledge.sources.length > 0;
    if (storedKnowledge.sources.length > 0) {
      const existingUrls = new Set(
        sources.filter(isCitableGamingWebSource).map((source) => source.url)
      );
      let uniqueStoredSources = storedKnowledge.sources
        .filter((source) => !existingUrls.has(source.url));
      let storedContext = "";
      let storedSelectedChunkCount = 0;
      if (storedKnowledge.evidence) {
        const candidates = storedKnowledge.evidence.flatMap(evidence => {
          const source = uniqueStoredSources.find(candidate => candidate.url === evidence.publicUrl);
          return source ? [{ source, evidence }] : [];
        });
        const projected = formatStoredGamingEvidence(candidates, { sourceIndexOffset: liveCitableSources.length, maxContextChars: storedContextBudget, spoilerMode: resolvedParams.spoilerMode });
        uniqueStoredSources = projected.sources;
        storedContext = projected.context;
        storedSelectedChunkCount = projected.evidence?.length ?? 0;
        clearKnowledge = { context: '', sources: [...clearKnowledge.sources, ...projected.sources],
          evidence: [...(clearKnowledge.evidence ?? []), ...(projected.evidence ?? [])] };
        logger.info("gaming.stored_evidence.selected", {
          ...baseLogContext,
          chunks: (projected.evidence ?? []).map(evidence => ({
            sourceIndex: liveCitableSources.length + projected.sources.findIndex(source => source.url === evidence.publicUrl) + 1,
            sourceId: evidence.sourceId, revisionId: evidence.revisionId, recordId: evidence.recordId,
            recordType: evidence.recordType, ordinal: evidence.ordinal,
            fetchedAt: evidence.provenance.fetchedAt,
            resolverId: evidence.provenance.resolverId,
            resolverVersion: evidence.provenance.resolverVersion,
            resolutionStrategy: evidence.provenance.resolutionStrategy
          }))
        });
      } else {
        // Compatibility with lexical source projections produced before chunk evidence existed.
        const acceptedSources: typeof uniqueStoredSources = [];
        for (const source of uniqueStoredSources) {
          const part = [
            `[Source ${liveCitableSources.length + acceptedSources.length + 1}]`,
            "Origin: stored gaming knowledge", `URL: ${source.url}`,
            source.sourceType ? `Type: ${source.sourceType}` : "",
            source.patchVersion ? `Patch: ${source.patchVersion}` : "",
            source.publishedAt ? `Published: ${source.publishedAt}` : "",
            source.title ? `Title: ${source.title}` : "", source.snippet
          ].filter(Boolean).join("\n");
          const nextContext = [storedContext, part].filter(Boolean).join("\n\n");
          if (!source.snippet || nextContext.length > storedContextBudget) continue;
          storedContext = nextContext;
          acceptedSources.push(source);
        }
        uniqueStoredSources = acceptedSources;
        storedSelectedChunkCount = acceptedSources.length;
      }
      const storedSources: GamingWebSource[] = uniqueStoredSources
        .map((source) => ({
          url: source.url,
          snippet: source.snippet,
          sourceId: source.sourceId,
          sourceType: source.sourceType,
          ...(source.patchVersion ? { patchVersion: source.patchVersion } : {}),
          fetchedAt: source.fetchedAt,
          ...(source.title ? { title: source.title } : {}),
          origin: "stored"
        }));
      if (storedSources.length > 0) {
        const storedUrls = new Set(storedSources.map((source) => source.url));
        const failedSources = sources.filter(source => !isCitableGamingWebSource(source) && !storedUrls.has(source.url));
        webContext = [liveEvidenceContext, storedContext].filter(Boolean).join("\n\n");
        sources = [...liveCitableSources, ...storedSources, ...failedSources];
        retrievalAttempted = true;
        retrievalHadUsableSources = true;
        selectedChunkCount += storedSelectedChunkCount;
        publicSourceCount = sources.length;
        if (hasCurrentStoredGamingEvidence(uniqueStoredSources, resolvedParams)) {
          currentEvidenceAvailable = true;
        }
      }
    }
    logger.info("gaming.stored_retrieval", {
      ...baseLogContext,
      ok: storedRetrievalError === undefined,
      elapsedMs: Date.now() - storedRetrievalStartedAt,
      timeoutMs: storedRetrievalTimeoutMs,
      sourceCount: storedKnowledge.sources.length,
      mergedSourceCount: sources.filter((source) => source.origin === "stored").length
    });
  }

  grounding = {
    ...grounding,
    groundingStatus: sources.some(isCitableGamingWebSource) && selectedChunkCount > 0
      ? "grounded" : grounding.groundingStatus,
    usableSourceCount: sources.filter(isCitableGamingWebSource).length,
    citableSourceCount: sources.filter(isCitableGamingWebSource).length,
    selectedChunkCount
  };
  logger.info(grounding.groundingStatus === "grounded"
    ? "gaming.grounding.success" : "gaming.grounding.insufficient", {
    ...baseLogContext,
    grounding,
    groundingStatus: grounding.groundingStatus,
    groundedInSuppliedEvidence: grounding.groundedInSuppliedEvidence
  });

  // A known game is a scope, not a gameplay point. Do not spend an intake call
  // or select a guessed chapter when the request cannot identify safe evidence.
  getRequestAbortSignal()?.throwIfAborted();
  if (!conversation && resolvedParams.mode === "guide" && assessGamingProgressionRequest(resolvedParams).clarificationNeeded) {
    const clarificationReason: GamingFallbackReason = "INTAKE_RETRIEVAL_FAILED";
    const sourceKnown = storedSourceKnown || retrievalHadUsableSources;
    logger.info("gaming.progress.clarification", {
      ...baseLogContext,
      sourceKnown,
      evidenceSelected: false,
      clarificationNeeded: true,
      recoveryClass: "clarification_required",
      providerInvoked: false,
      generationElapsedMs: 0
    });
    return formatGameplaySuccessWithLogs({
      mode: resolvedParams.mode,
      response: buildGamingProviderFallbackResponse({
        input: resolvedParams, sources: [], sourceKnown, fallbackReason: clarificationReason
      }),
      sources: [], logContext: baseLogContext, requestStartedAt,
      grounding: { ...grounding, groundingStatus: "insufficient_evidence", selectedChunkCount: 0,
        usableSourceCount: 0, citableSourceCount: 0, groundedInSuppliedEvidence: false },
      retrievedSourceCount, omittedSourceCount,
      fallbackReason: clarificationReason, discoveryReason, discoveryFailureReason
    });
  }
  if (
    fallbackReason === "INTAKE_RETRIEVAL_TIMEOUT"
    && (resolvedParams.game || (resolvedParams.mode !== "build" && resolvedParams.mode !== "meta"))
  ) {
    if (!retrievalHadUsableSources) {
      logger.warn("gaming.fallback.used", {
        ...baseLogContext,
        sourceCount: sources.length,
        retrievedSourceCount,
        publicSourceCount,
        omittedSourceCount,
        generationElapsedMs: 0,
        fallbackReason,
        timeoutPhase: "retrieval"
      });
      return formatGameplaySuccessWithLogs({
        mode: resolvedParams.mode,
        response: buildGamingProviderFallbackResponse({
          input: resolvedParams,
          sources,
          fallbackReason,
          timeoutPhase: "retrieval"
        }),
        sources,
        logContext: baseLogContext,
        requestStartedAt,
        grounding,
        retrievedSourceCount,
        omittedSourceCount,
        fallbackReason,
        discoveryReason,
        discoveryFailureReason,
        ...(freshnessSensitive
          ? { evidenceRequest: buildFrontendGamingEvidenceRequest(resolvedParams) }
          : {})
      });
    }
    fallbackReason = undefined;
  }

  const allowAdvisoryFreshness = prepared?.advisoryFreshnessAllowed === true
    && prepared.qualification.trim().length > 0
    && resolveGamingFreshnessDisposition(resolvedParams) === 'ADVISORY';
  const scopedNotice = prepared?.requireRequestCoverage && !requiresGamingLiveCurrentness(resolvedParams)
    ? prepared.scopedNotice : undefined;
  const allowSourceScopedDelivery = resolvedParams.mode === 'guide' && Boolean(scopedNotice)
    && prepared?.allowSourceScopedDelivery === true;
  const answerQualifications = gamingAnswerQualifications(resolvedParams, clearKnowledge,
    allowAdvisoryFreshness ? prepared?.qualification : undefined, scopedNotice);
  // Preserve trusted qualifiers in the delivered answer without turning
  // an empty provider answer into a substantive candidate.
  const qualifyAnswer = (answer: string): string => {
    if (!answer.trim() || !answerQualifications.length) return answer;
    // Only leading, standalone qualification paragraphs can serve as the trusted notice.
    // An exact quote inside generated prose, a blockquote or a code sample does not.
    const present = new Set<string>();
    const paragraphs = answer.split(/(\r?\n(?:[ \t]*\r?\n)+)/u);
    let endOfNotices = 0;
    let leadingNotices = '';
    while (endOfNotices < paragraphs.length && answerQualifications.includes(paragraphs[endOfNotices])) {
      const paragraph = paragraphs[endOfNotices];
      if (!present.has(paragraph)) leadingNotices += paragraph + (paragraphs[endOfNotices + 1] ?? '');
      present.add(paragraph);
      endOfNotices += 2;
    }
    return [...answerQualifications.filter(qualification => !present.has(qualification)),
      leadingNotices + paragraphs.slice(endOfNotices).join('')].join('\n\n');
  };
  // The scoped notice is what the hybrid workflow decided about the freshness of its evidence. Where that evidence is read,
  // single words of the question ("which version of the key") do not decide it a second time.
  if (freshnessSensitive && !currentEvidenceAvailable && !allowAdvisoryFreshness && !allowSourceScopedDelivery
    && !(scopedNotice && (resolvedParams.requestedVersion || resolvedParams[GAMING_QUESTION_READ]))) {
    const currentEvidenceFallbackReason: GamingFallbackReason = "CURRENT_EVIDENCE_UNAVAILABLE";
    logger.warn("gaming.fallback.used", {
      ...baseLogContext,
      fallbackReason: currentEvidenceFallbackReason,
      ...(discoveryReason ? { discoveryReason } : {}),
      ...(discoveryFailureReason ? { discoveryFailureReason } : {})
    });
    return formatGameplaySuccessWithLogs({
      mode: params.mode,
      response: buildGamingProviderFallbackResponse({
        input: resolvedParams,
        sources,
        fallbackReason: currentEvidenceFallbackReason
      }),
      sources,
      logContext: baseLogContext,
      requestStartedAt,
      grounding,
      retrievedSourceCount,
      omittedSourceCount,
      fallbackReason: currentEvidenceFallbackReason,
      discoveryReason,
      discoveryFailureReason,
      evidenceRequest: buildFrontendGamingEvidenceRequest(resolvedParams)
    });
  }

  if (!conversation && resolvedParams.mode === "guide" && (!retrievalHadUsableSources || selectedChunkCount === 0)) {
    const unavailableReason: GamingFallbackReason = fallbackReason ?? "INTAKE_RETRIEVAL_FAILED";
    return formatGameplaySuccessWithLogs({
      mode: resolvedParams.mode,
      response: storedRetrievalUnavailable ? 'I couldn’t check the saved guide information right now. Please try again shortly.' : buildGamingProviderFallbackResponse({
        input: resolvedParams, sources: [], sourceKnown: storedSourceKnown, fallbackReason: unavailableReason
      }),
      sources, logContext: baseLogContext, requestStartedAt, grounding,
      retrievedSourceCount, omittedSourceCount,
      fallbackReason: unavailableReason, discoveryReason, discoveryFailureReason
    });
  }

  clearKnowledge = { ...clearKnowledge, context: webContext };
  const evidenceContext = { actorScopeHash: prepared?.actorScopeHash, allowAdvisoryFreshness,
    allowVersionScope: Boolean(scopedNotice) && !allowSourceScopedDelivery,
    allowSourceScopedDelivery, requireRequestCoverage: prepared?.requireRequestCoverage === true,
    // On the direct route the reading decides about every eligible request. A prepared request says which lane it took.
    evidenceReading: false };
  let evidenceAssessment: GamingClearAssessment | undefined;
  const validationMode = gamingEvidenceValidationMode();
  // Every answer that rests on acquired evidence needs the evidence reading.
  // It needs both reviews as well, whether a model wrote it or a closed
  // renderer printed it: no single reply of a model is enough. Only a patch
  // report that is printed whole from the publisher's own verified release and
  // article goes without them. Only the explicit legacy mode returns to the
  // wording-based checks.
  const publisherBound = validationMode === 'legacy' && Boolean(prepared?.gamingPatchSelection || prepared?.reviewGamingClaim);
  const readingRequired = !conversation && validationMode !== 'legacy';
  // On hybrid v2 a wording rule refuses only what no cited line prints, and the words of a question about a game ask this service for
  // nothing. The direct route, v1 and the rollback keep these rules as they are. Only v2 opens a conversation.
  const evidenceDecides = validationMode !== 'legacy' && (Boolean(conversation) || prepared?.requireRequestCoverage === true);
  const laneOpen = readingRequired && !prepared?.gamingGameplaySelection && !prepared?.gamingPatchSelection
    && (prepared ? prepared.semanticLane === true : gamingSemanticLaneEligible(resolvedParams));
  evidenceContext.evidenceReading = laneOpen;
  // A supplied address can lead to the page under another one, for example without a reader position.
  const suppliedSourceIds = () => clearKnowledge.sources.filter(source => suppliedSourceUrls.includes(source.url) || guideUrls.some(value => {
    try { const url = new URL(value); url.hash = ''; return url.href === source.url; }
    catch { return false; }
  })).map(source => source.sourceId);
  const suppliedEvidenceIds = () => prepared?.suppliedGuides?.map(guide => guide.sourceId) ?? suppliedSourceIds();
  let supportPending = false;
  if (!conversation) {
    const selectionStartedAt = Date.now();
    observeGamingPipelineStage(runtime, { stage: 'selection', phase: 'started', elapsedMs: 0 });
    evidenceAssessment = assessGamingClearEvidence({ ...resolvedParams, game: resolvedParams.game ?? '' }, clearKnowledge, evidenceContext);
    // The whole pool was assessed above, so what is left out here hides no conflict in it.
    const shown = laneOpen && !prepared && (evidenceAssessment.decision === 'accept' || gamingClaimSupportPending(evidenceAssessment))
      ? selectGamingReviewableEvidence(clearKnowledge, { spoilerMode: resolvedParams.spoilerMode, signal: getRequestAbortSignal() ?? undefined },
        { chunkChars: getGamingRagChunkChars(), maxChunks: getGamingRagMaxChunks(), maxSources: getGamingRagMaxSources(),
          maxContextChars: getGamingWebContextMaxChars(), structuredEvidenceChars: 0 }, suppliedSourceIds()) : undefined;
    if (shown) {
      clearKnowledge = shown;
      const kept = new Set(shown.sources.map(source => source.url));
      sources = sources.filter(source => !isCitableGamingWebSource(source) || kept.has(source.url));
      evidenceAssessment = assessGamingClearEvidence({ ...resolvedParams, game: resolvedParams.game ?? '' }, clearKnowledge, evidenceContext);
    }
    observeGamingPipelineStage(runtime, { stage: 'selection', phase: 'completed', elapsedMs: Date.now() - selectionStartedAt });
    runtime?.onEvidenceAssessment?.(structuredClone(evidenceAssessment));
    logger.info('gaming.clear.evidence.completed', {
      ...baseLogContext, rubricVersion: evidenceAssessment.rubricVersion, profile: evidenceAssessment.profile,
      policyProfile: evidenceAssessment.policyProfile, subjectHash: evidenceAssessment.subjectHash,
      assessmentMethod: evidenceAssessment.assessmentMethod, assessmentStatus: evidenceAssessment.assessmentStatus,
      dimensionScores: evidenceAssessment.dimensionScores, overall: evidenceAssessment.overall,
      decision: evidenceAssessment.decision, reasonCodes: evidenceAssessment.findings.map(finding => finding.code),
      blockingFindingCount: evidenceAssessment.blockingFindings.length, providerInvoked: false
    });
    // Word overlap between the question and the evidence does not decide that
    // admitted evidence fails to answer it: the evidence reading does. Every
    // other finding blocks as before.
    supportPending = laneOpen && gamingClaimSupportPending(evidenceAssessment);
    if (evidenceAssessment.decision !== 'accept' && !supportPending) {
      const reason: GamingFallbackReason = evidenceAssessment.gates.freshness === 'unknown'
        ? 'CURRENT_EVIDENCE_UNAVAILABLE' : 'INTAKE_RETRIEVAL_FAILED';
      return formatGameplaySuccessWithLogs({ mode: params.mode,
        response: buildGamingProviderFallbackResponse({ input: resolvedParams, sources: [], fallbackReason: reason,
          sourceKnown: storedSourceKnown }), sources, logContext: baseLogContext, requestStartedAt,
        grounding: { ...grounding, groundedInSuppliedEvidence: false, groundingStatus: 'insufficient_evidence' },
        retrievedSourceCount, omittedSourceCount, fallbackReason: reason, discoveryReason, discoveryFailureReason,
        ...(reason === 'CURRENT_EVIDENCE_UNAVAILABLE' ? { evidenceRequest: buildFrontendGamingEvidenceRequest(resolvedParams) } : {}) });
    }
  }
  const client = runtime ? runtime.client : getOpenAIClientOrAdapter().client;

  if (!client) {
    logger.warn("gaming.provider.unavailable", {
      ...baseLogContext,
      provider: "openai",
      recoveryClass: "generation_unavailable"
    });

    return formatGameplaySuccessWithLogs({
      mode: params.mode,
      response: buildGamingProviderFallbackResponse({
        input: resolvedParams, sources, sourceKnown: storedSourceKnown,
        fallbackReason: "GAMING_PROVIDER_UNAVAILABLE"
      }),
      sources,
      logContext: baseLogContext,
      requestStartedAt,
      grounding,
      retrievedSourceCount,
      omittedSourceCount,
      fallbackReason: "GAMING_PROVIDER_UNAVAILABLE",
      discoveryReason,
      discoveryFailureReason
    });
  }

  const requestRemainingMsAtDispatch = getRequestRemainingMs();
  const executionBudget = getGamingExecutionBudget(params.mode, requestRemainingMsAtDispatch);
  const { pipelineTimeoutMs } = executionBudget;
  const mcpOperationTimeoutMs = getRequestAbortContext()?.timeoutMs ?? executionBudget.mcpOperationTimeoutMs;
  const configuredStageTimeoutMs = getGamingConfiguredStageTimeoutMs(params.mode);
  // Reserve within this same pipeline deadline. Never extend the request for a review.
  let judgeReserveMs = 0;
  const providerStartedAt = Date.now();
  let lastGenerationBudget = resolveGamingGenerationBudget({ mode: params.mode, stage: "intake",
    pipelineTimeoutMs, requestRemainingMs: requestRemainingMsAtDispatch, configuredStageTimeoutMs });
  let lastGenerationStage: GamingGenerationStage = "intake";
  let lastAdditionalDownstreamReserveMs = 0;
  const stageTimeoutMs = lastGenerationBudget.effectiveStageTimeoutMs;
  const generationBudgetLog = () => {
    const providerElapsedMs = Math.max(0, Date.now() - providerStartedAt);
    const requestRemainingMs = requestRemainingMsAtDispatch === null
      ? null : Math.max(0, requestRemainingMsAtDispatch - providerElapsedMs);
    const remaining = resolveGamingGenerationBudget({ mode: params.mode, stage: lastGenerationStage,
      pipelineTimeoutMs, pipelineElapsedMs: providerElapsedMs, requestRemainingMs,
      additionalDownstreamReserveMs: lastAdditionalDownstreamReserveMs });
    return { mcpOperationTimeoutMs, pipelineTimeoutMs, requestRemainingMs,
      pipelineRemainingMs: remaining.pipelineRemainingMs, generationRemainingMs: remaining.generationRemainingMs,
      effectiveStageTimeoutMs: lastGenerationBudget.effectiveStageTimeoutMs,
      downstreamReserveMs: lastGenerationBudget.downstreamReserveMs,
      generationDownstreamReserveMs: lastGenerationBudget.downstreamReserveMs,
      outerHeadroomMs: executionBudget.outerHeadroomMs, providerDispatchHeadroomMs: executionBudget.providerDispatchHeadroomMs,
      terminalReserveMs: executionBudget.terminalReserveMs, providerElapsedMs, requestRemainingMsAtDispatch,
      configuredStageTimeoutMs: configuredStageTimeoutMs ?? null,
      evidenceSelected: retrievalHadUsableSources, freshnessDisposition: resolveGamingFreshnessDisposition(resolvedParams) };
  };
  const resolveModelStageTimeoutMs = (stage: GamingGenerationStage, runtimeBudget: RuntimeBudget, remainingWatchdogMs: number,
    additionalDownstreamReserveMs = 0): number => {
    const elapsedMs = Date.now() - providerStartedAt;
    lastGenerationStage = stage;
    lastAdditionalDownstreamReserveMs = additionalDownstreamReserveMs + judgeReserveMs;
    lastGenerationBudget = resolveGamingGenerationBudget({ mode: params.mode, stage, pipelineTimeoutMs,
      pipelineElapsedMs: elapsedMs, requestRemainingMs: requestRemainingMsAtDispatch === null
        ? null : Math.max(0, requestRemainingMsAtDispatch - elapsedMs),
      runtimeRemainingMs: Math.min(getSafeRemainingMs(runtimeBudget), remainingWatchdogMs), configuredStageTimeoutMs,
      additionalDownstreamReserveMs: additionalDownstreamReserveMs + judgeReserveMs });
    logger.info("gaming.provider.stage_budget", { ...baseLogContext, provider: "trinity", stage,
      ...generationBudgetLog(), remainingWatchdogMs, elapsedMs });
    if (lastGenerationBudget.effectiveStageTimeoutMs <= 0) {
      throw Object.assign(createAbortError("Gaming generation budget exhausted."), { timeoutPhase: stage });
    }
    return lastGenerationBudget.effectiveStageTimeoutMs;
  };
  logger.info("gaming.provider.start", {
    ...baseLogContext,
    provider: "trinity",
    timeoutMs: pipelineTimeoutMs,
    stageTimeoutMs,
    ...generationBudgetLog()
  });
  logger.info("gaming.stream.start", {
    ...baseLogContext,
    provider: "trinity",
    streaming: false
  });

  let reading: GamingEvidenceReading | undefined;
  if (readingRequired && evidenceAssessment && pipelineTimeoutMs > 0) {
    // No answer exists yet, so none can lead the reading. What the evidence
    // does not state is known before a writer is asked, and nothing is written
    // for it. The reading runs inside the pipeline deadline and never extends it.
    const timeoutMs = Math.min(GAMING_READING_TIMEOUT_MS, lastGenerationBudget.effectiveStageTimeoutMs);
    let diagnostic: GamingJudgmentDiagnostic | undefined;
    const result = await readGamingEvidence(client, { input: resolvedParams, knowledge: clearKnowledge, assessment: evidenceAssessment, sources },
      timeoutMs, failure => { diagnostic = failure; });
    logger.info('gaming.evidence_reading.completed', { ...baseLogContext, status: result.status, timeoutMs, supportPending,
      ...(result.excludedSources ? { excludedSources: result.excludedSources } : {}), ...(result.unanswered?.length ? { unansweredParts: result.unanswered.length } : {}), ...diagnostic });
    // An answer has to rest on the guides the player supplied. When one of them is about something else, or none states any part
    // of the answer, that is known here, and an answer that could not be delivered is not written.
    const guides = suppliedEvidenceIds().map(id => clearKnowledge.sources.findIndex(source => source.sourceId === id) + 1);
    const guideOutOfScope = guides.some(number => result.reading?.excludedSources.has(number));
    // Another page may state the part that these leave open. A part of an answer is for when no search is left.
    const searchFirst = Boolean(result.unanswered?.length) && prepared?.searchRemaining === true;
    if (result.status !== 'STATED' || searchFirst || guideOutOfScope || guides.length > 0 && !guides.some(number => result.reading?.statingSources.has(number))) {
      const outOfTime = diagnostic?.reason === 'NO_TIME';
      const noReply = result.status === 'UNAVAILABLE' || result.status === 'INVALID_READING';
      // Without a usable reply nothing was generated. That is an outage, not a rejected answer.
      const readingFailure: GamingFallbackReason = outOfTime ? classifyGamingProviderFallbackReason('intake')
        : noReply ? 'GAMING_PROVIDER_ERROR' : 'GAMING_ANSWER_REJECTED';
      // Evidence that cannot be shown whole answers nothing either, however often the request is repeated.
      const unanswered = result.unanswered ?? gamingUnansweredPartLabels([resolvedParams.prompt], resolvedParams.prompt);
      const unstatedParts: GamingUnstatedParts | undefined = readingFailure !== 'GAMING_ANSWER_REJECTED' ? undefined
        : result.status === 'CONFLICTING' ? { parts: [], conflict: true } : guideOutOfScope ? { parts: unanswered, suppliedGuideOutOfScope: true }
        : { parts: unanswered, ...(result.status === 'OUT_OF_SCOPE' ? { outOfScope: true as const } : {}) };
      const failure = { claimCounts: projectGamingClaimCounts({ supported: 0, unsupported: 0, indeterminate: 0, notAssessed: 1, subjectBindingFailures: 0,
        citationBindingFailures: 0, qualifications: answerQualifications.length ? 'withheld' : 'none', substantiveContentSurvived: false,
        coverageGaps: 1, rejectionReasons: result.status === 'CONFLICTING' ? ['CONTRADICTED', 'NOT_ASSESSED'] : ['COVERAGE_GAP', 'NOT_ASSESSED'] }) };
      if (readingFailure === 'GAMING_ANSWER_REJECTED') {
        observeGamingPipelineStage(runtime, { stage: 'generation', phase: 'failed', generationFailure: 'integrity_rejected',
          integrityFailure: 'UNSUPPORTED_CLAIM', ...failure });
        logger.info('gaming.answer.integrity_rejected', { ...baseLogContext, reason: 'UNSUPPORTED_CLAIM', ...failure });
      }
      logger.warn('gaming.fallback.used', { ...baseLogContext, provider: 'openai', fallbackReason: readingFailure,
        elapsedMs: Date.now() - providerStartedAt, generationElapsedMs: 0 });
      return formatGameplaySuccessWithLogs({ mode: params.mode,
        response: buildGamingProviderFallbackResponse({ input: resolvedParams, sources, fallbackReason: readingFailure,
          ...(outOfTime ? { timeoutPhase: 'intake' } : {}) }),
        sources, logContext: baseLogContext, requestStartedAt, grounding, retrievedSourceCount, omittedSourceCount,
        fallbackReason: readingFailure, discoveryReason, discoveryFailureReason, ...(unstatedParts ? { unstatedParts } : {}) });
    }
    reading = result.reading;
  }

  // Only selected, accepted documentation can identify a release noun. A
  // requested version or the model's wording alone confers no authority.
  const requestedVersion = !allowSourceScopedDelivery && prepared?.requireRequestCoverage
    && (scopedNotice || prepared.current) && resolvedParams.requestedVersion
    ? normalizeGamingVersionContext(resolvedParams.requestedVersion) : undefined;
  const gamingDocumentedVersion = requestedVersion && evidenceAssessment?.decision === 'accept'
    && clearKnowledge.sources.some(source => (source.freshnessMetadata?.patch === requestedVersion
      || source.verifiedPatchVersion === requestedVersion) && clearKnowledge.evidence?.some(chunk =>
      chunk.sourceId === source.sourceId && chunk.publicUrl === source.url && chunk.text.trim())) ? requestedVersion : undefined;
  let trinityResult: Awaited<ReturnType<typeof runTrinityWritingPipeline>>;
  let claimCounts: GamingClaimCounts | undefined;
  let typedCoverageDeferred = false;
  let citationResolution: GamingCitationResolution | undefined;
  let integrityFailureReported = false;
  const observeCitationResolution = (outcome: GamingCitationResolution) => {
    if (outcome !== 'RESOLVED_VISIBLE_REFERENCE' || !citationResolution) citationResolution = outcome;
  };
  const groundedGuide = !conversation && resolvedParams.mode === 'guide' && evidenceAssessment?.decision === 'accept';
  const executionRequiresBinding = groundedGuide && requiresGamingBoundExecution(resolvedParams);
  const preparedGameplaySelection = (prepared?.current || scopedNotice) && prepared?.requireRequestCoverage
    && evidenceAssessment?.decision === 'accept' ? prepared.gamingGameplaySelection : undefined;
  const closedSelection = preparedGameplaySelection ?? (executionRequiresBinding && !allowSourceScopedDelivery
    ? createGamingGameplaySelection(resolvedParams, { ...clearKnowledge, clearEvidenceAssessment: evidenceAssessment },
      assessGamingRequestCoverage(resolvedParams, clearKnowledge), scopedNotice, readingRequired) : undefined);
  // The closed procedure renderer chooses its text by wording. It is used only
  // when the reading tied all of that text to the question. Other procedures
  // are written as prose. Both are reviewed.
  const gameplaySelection = closedSelection && (!readingRequired || gamingReadingCovers(reading, closedSelection.printable, evidenceDecides))
    ? closedSelection : undefined;
  const ordinaryGuide = groundedGuide && !gameplaySelection && !publisherBound;
  // The text the server printed for a patch report. Nothing else is exempt from the reviews.
  let printedReport: string | undefined;
  const offeredPatch = readingRequired ? completePatchReport(prepared?.gamingPatchSelection, reading) : prepared?.gamingPatchSelection;
  const patchSelection = !offeredPatch || !readingRequired ? offeredPatch
    : { ...offeredPatch, render(candidate: string) { printedReport = offeredPatch.render(candidate); return printedReport; } };
  const reviewRequired = readingRequired && !patchSelection;
  // The model writes this answer itself.
  const reviewedProse = reviewRequired && !gameplaySelection;
  // The article of a release was selected for the closed report, in excerpts, and the heading of that report says so. An answer that is
  // written in its place says it too. No review can miss a change that it was not shown.
  if (reviewedProse && prepared?.gamingPatchSelection) answerQualifications.push(PATCH_EXCERPT_QUALIFICATION);
  if (reviewRequired) judgeReserveMs = gamingJudgeReserveMs(pipelineTimeoutMs);
  // The closed passage selections below belong to the legacy mode.
  const legacyGuide = ordinaryGuide && !readingRequired;
  const legacyCoverage = legacyGuide && !prepared?.requireRequestCoverage ? assessGamingRequestCoverage(resolvedParams, clearKnowledge) : undefined;
  const evidenceClaimCoverage = legacyGuide ? prepared?.evidenceClaimCoverage ?? (legacyCoverage
    && requiresGamingClosedPassages(resolvedParams, clearKnowledge, legacyCoverage) ? legacyCoverage : undefined) : undefined;
  const documentedOverviewCoverage = legacyGuide && gamingDocumentedVersion ? prepared?.documentedOverviewCoverage : undefined;
  const selectionCoverage = evidenceClaimCoverage ?? documentedOverviewCoverage
    ?? (legacyGuide ? prepared?.passageSelectionCoverage ?? legacyCoverage : undefined);
  const evidenceClaims = selectionCoverage ? createGamingEvidenceClaims(resolvedParams, clearKnowledge, selectionCoverage,
    prepared?.suppliedGuides?.map(guide => guide.sourceId) ?? [], observeCitationResolution,
    counts => { claimCounts = projectGamingClaimCounts(counts); }, answerQualifications.length > 0,
    allowSourceScopedDelivery, documentedOverviewCoverage ? gamingDocumentedVersion : undefined) : undefined;
  let judgeProof: object | undefined;
  let reviewedDelivery: GamingDelivery | undefined;
  let answerAccepted = false;
  let unansweredParts: string[] | undefined;
  const proseCitations = reviewedProse && resolvedParams.mode === 'guide'
    || legacyGuide && !evidenceClaims && !evidenceClaimCoverage && !allowSourceScopedDelivery
    ? createGamingProseCitations(resolvedParams, clearKnowledge, observeCitationResolution,
      prepared?.requireRequestCoverage === true, reviewedProse, reading?.excludedSources) : undefined;
  let generationFailureDetails: Pick<LiveValidationStageEvent,
    'generationFailure' | 'integrityFailure' | 'claimCounts' | 'citationResolution'> | undefined;
  let generationResponseCheck: 'primary_response' | 'gameplay_content' | undefined;
  const reportGenerationFailure = (details: NonNullable<typeof generationFailureDetails>,
    responseCheck?: typeof generationResponseCheck) => {
    generationFailureDetails = details;
    generationResponseCheck = responseCheck;
    observeGamingPipelineStage(runtime, { stage: 'generation', phase: 'failed', ...details });
  };
  const reportIntegrityFailure = (reason: string) => {
    const generationFailure = reason.startsWith('CITATION_') ? 'citation_rejected' : 'integrity_rejected';
    if (generationFailure === 'citation_rejected' && !claimCounts) {
      claimCounts = { supported: 0, unsupported: 0, indeterminate: 0, subjectBindingFailures: 0,
        citationBindingFailures: 1, qualifications: answerQualifications.length ? 'withheld' : 'none',
        rejectionReasons: ['EVIDENCE_BINDING'], coverageGaps: 1 };
    }
    if (claimCounts) {
      claimCounts.substantiveContentSurvived = false;
      if (answerQualifications.length) claimCounts.qualifications = 'withheld';
    }
    reportGenerationFailure({ generationFailure, integrityFailure: gamingIntegrityFailure(reason, generationFailure),
      claimCounts, citationResolution });
    logger.info('gaming.answer.integrity_rejected', { ...baseLogContext, reason, claimCounts, citationResolution });
    integrityFailureReported = true;
  };
  try {
    if (!reviewedProse && (evidenceClaimCoverage || allowSourceScopedDelivery || executionRequiresBinding && !gameplaySelection) && !evidenceClaims) {
      claimCounts = { supported: 0, unsupported: 0, indeterminate: 0, notAssessed: 1, subjectBindingFailures: 0,
        citationBindingFailures: 0, qualifications: answerQualifications.length ? 'withheld' : 'none',
        coverageGaps: 1, rejectionReasons: ['COVERAGE_GAP', 'NOT_ASSESSED'] };
      reportIntegrityFailure('UNSUPPORTED_CLAIM');
      throw Object.assign(new Error('Gaming claim evidence is unavailable.'), { code: 'GAMING_PROVIDER_UNUSABLE_RESPONSE' });
    }
    if (reviewedProse) {
      // The writer reads what the reviews read, without the sources left out.
      const judgeContext = gamingJudgeGenerationContext(clearKnowledge,
        prepared?.semanticLane ? getGamingReadingContextMaxChars() : getGamingWebContextMaxChars(), reading?.excludedSources);
      if (!judgeContext) {
        reportIntegrityFailure('UNSUPPORTED_CLAIM');
        throw Object.assign(new Error('No complete attributable Gaming context.'), { code: 'GAMING_PROVIDER_UNUSABLE_RESPONSE' });
      }
      // The conditions and disagreements that the reading found are words of the pages, and stand among them.
      webContext = [judgeContext, gamingReadingWriterNotes(reading), ...answerQualifications].filter(Boolean).join('\n\n');
    } else if (validationMode === 'legacy' && !conversation && !publisherBound) {
      // The operator chose the wording-based checks. Every answer they decide is reported.
      logger.warn('gaming.evidence_validation.legacy', { ...baseLogContext, reason: 'LEGACY_MODE' });
    }
    // A zero budget must stop before runtime constructors normalize it upward.
    if (pipelineTimeoutMs <= 0) {
      throw Object.assign(createAbortError("Gaming execution budget exhausted."), { timeoutPhase: "provider" });
    }
    // The reading already used part of the same deadline.
    const generationTimeoutMs = reading ? Math.max(1, pipelineTimeoutMs - (Date.now() - providerStartedAt)) : pipelineTimeoutMs;
    // Trinity selects the actual first model stage before its allocator admits
    // dispatch; direct answers do not need an unused intake/final-stage reserve.
    trinityResult = await runWithRequestAbortTimeout(
      {
        timeoutMs: generationTimeoutMs,
        requestId,
        parentSignal: getRequestAbortSignal(),
        abortMessage: `Gaming ${params.mode} pipeline timed out after ${pipelineTimeoutMs}ms`
      },
      () =>
        runTrinityWritingPipeline({
          input: {
            prompt: buildGamingTrinityPrompt(
              prepared ? { ...resolvedParams, includePlayerContext: true, researchInterpretation: prepared.interpretation } : resolvedParams,
              webContext,
              retrievalAttempted || retrievalHadUsableSources,
              retrievalHadUsableSources
            ) + (reviewedProse && !proseCitations
              ? '\nWrite self-contained paragraphs in natural language. Keep each condition with its effect. End every paragraph with its supporting source numbers in square brackets.'
                // Every sentence is reviewed against the sources. A remark about the sources themselves has none to rest on.
                + ' Leave out what the sources do not answer, and add no remark of your own about the sources or about what you can do. ' + GAMING_WRITER_READING_RULES
              : ''),
            moduleId: "ARCANOS:GAMING",
            sourceEndpoint,
            requestedAction: "query",
            body: prepared ? { ...resolvedParams, [GAMING_HYBRID_INTAKE]: true } : resolvedParams,
            executionMode: "request"
          },
          context: {
            client,
            ...(requestId ? { requestId } : {}),
            runtimeBudget: createRuntimeBudgetWithLimit(
              generationTimeoutMs,
              GAMING_RUNTIME_BUDGET_SAFETY_BUFFER_MS
            ),
            runOptions: {
              ...buildGamingRunOptions(params.mode, Boolean(conversation)),
              ...(runtime?.onStage ? { onStage: (event: import('@core/logic/trinityTypes.js').TrinityStageObservation) => {
                if (event.stage === 'intake' || event.stage === 'reasoning' || event.stage === 'final') {
                  observeGamingPipelineStage(runtime, { ...event, stage: event.stage });
                }
              } } : {}),
              gamingPresentationPolicy: GAMING_CLEAR_PRESENTATION_POLICY_VERSION,
              ...(proseCitations ? { gamingProseCitations: proseCitations } : {}),
              // The review decides each statement. Trinity then rewrites none
              // of them and withholds an answer whose subject is this service.
              ...(reviewedProse ? { gamingEvidenceReview: true } : {}),
              // The reviews decide the printed procedure as well, and the publisher's release the printed report.
              ...((gameplaySelection || patchSelection) && validationMode !== 'legacy' ? { gamingPrintedEvidence: true } : {}),
              ...(evidenceDecides ? { gamingQuestion: true as const } : {}),
              ...(evidenceDecides && !conversation ? { gamingClaimsBeyondEvidence: (answer: string, recognized: (text: string) => boolean) =>
                gamingClaimsBeyondEvidence(answer, clearKnowledge, recognized) } : {}),
              ...(evidenceClaims ? { gamingEvidenceClaims: evidenceClaims } : {}),
              ...(gamingDocumentedVersion ? { gamingDocumentedVersion } : {}),
              ...(prepared?.requireRequestCoverage && runtime?.skipStoredRetrieval && runtime.observeGamingFixtureAnswer
                ? { observeGamingFixtureAnswer: runtime.observeGamingFixtureAnswer } : {}),
              ...(gameplaySelection ? { gamingGameplaySelection: gameplaySelection } : {}),
              ...((publisherBound || patchSelection) && prepared?.current && prepared.requireRequestCoverage && prepared.reviewGamingClaim
                && evidenceAssessment?.decision === 'accept' ? {
                  reviewGamingClaim: prepared.reviewGamingClaim,
                  ...(patchSelection ? { gamingPatchSelection: patchSelection } : {})
                } : {}),
              ...(prepared ? { disableOptionalSideEffects: true, redactAuditContent: true, gamingGuideIntakePolicy: 'compact-v1' as const } : {}),
              ...(runtime || conversation ? { disableOptionalSideEffects: true, redactAuditContent: true, disableMemoryAccess: true } : {}),
              ...(conversation ? { directAnswerSystemPolicyPrompt: conversation.clarified
                ? GAMING_CONVERSATIONAL_SYSTEM_POLICY + '\nUse the player’s clarification in the updated context to answer the original request. Do not repeat a resolved question.'
                : GAMING_CONVERSATIONAL_SYSTEM_POLICY } : {}),
              // Page text in the prompt is evidence. A word in it, such as "internal cooldown", changes no mode of Trinity.
              ...(params.mode === "guide" || prepared || conversation || reviewedProse ? { trustedPolicyPrompt: resolvedParams.prompt, internalMode: false } : {}),
              intentMode: "EXECUTE_TASK",
              ...(retrievalHadUsableSources
                ? { toolBackedCapabilities: { verifyProvidedData: true } }
                : {}),
              watchdogModelTimeoutMs: generationTimeoutMs,
              modelStageTimeoutMs: Math.min(stageTimeoutMs, generationTimeoutMs),
              resolveModelStageTimeoutMs
            }
          }
        })
    );
    const completion = trinityResult.meta?.provider;
    if (completion?.incomplete || completion?.truncated || completion?.lengthTruncated
      || completion?.finishReason === "length" || completion?.responseStatus === "incomplete") {
      throw Object.assign(new Error("Gaming provider completion is incomplete."), {
        code: "OPENAI_COMPLETION_INCOMPLETE",
        finishReason: completion.finishReason,
        incompleteReason: completion.incompleteReason
      });
    }
    if (trinityResult.fallbackFlag || trinityResult.dryRun || completion?.contentFiltered
      || trinityResult.gamingPresentationPolicy !== GAMING_CLEAR_PRESENTATION_POLICY_VERSION) {
      reportGenerationFailure({ generationFailure: !trinityResult.fallbackFlag ? 'unusable_response'
        : trinityResult.fallbackSummary?.fallbackReasons?.includes(GAMING_FILTERED_ANSWER_REASON)
          ? 'honesty_filtered' : 'trinity_fallback' }, 'primary_response');
      throw Object.assign(new Error("Gaming provider did not produce a completed primary answer."), {
        code: "GAMING_PROVIDER_UNUSABLE_RESPONSE"
      });
    }
    if (
      trinityResult.meta?.provider?.emptyOutput === true
      || typeof trinityResult.result !== "string"
      || !hasVisibleContent(trinityResult.result)
    ) {
      reportGenerationFailure({ generationFailure: 'no_gameplay' }, 'primary_response');
      throw Object.assign(new Error("Gaming provider returned an empty response."), {
        code: "GAMING_PROVIDER_EMPTY_RESPONSE"
      });
    }
    // Limitations inserted by Trinity cannot turn a refusal or empty candidate into guidance.
    const gameplayCandidate = trinityResult[GAMING_PRE_LIMITATION_CANDIDATE] ?? trinityResult.result;
    delete trinityResult[GAMING_PRE_LIMITATION_CANDIDATE];
    const withoutQualifications = answerQualifications.reduce(
      (text, qualification) => text.replaceAll(qualification, " "), gameplayCandidate);
    const substantiveCandidate = normalizeGamingInlineSourceReferences(
      stripNumberedMarkdownCitations(withoutQualifications), 0, 'substance'
    ).response;
    if (
      trinityResult.reasoningHonesty?.responseMode === "refusal"
      // A guide can say what nobody can browse or reach yet. A sentence about something that a line it cites names is for the reviews.
      || isPureGamingProviderRefusal(substantiveCandidate)
        && !(evidenceDecides && reviewRequired && gamingCitedLinesName(gameplayCandidate, clearKnowledge, isPureGamingProviderRefusal))
      || !hasVisibleContent(substantiveCandidate)
    ) {
      // A citation after the removed sentence can survive as a separate segment.
      // It supplies no gameplay, regardless of why the sentence was absent.
      reportGenerationFailure({
        generationFailure: hasVisibleContent(substantiveCandidate) ? 'unusable_response' : 'no_gameplay'
      }, 'gameplay_content');
      throw Object.assign(new Error("Gaming provider returned a refusal instead of gameplay guidance."), {
        code: "GAMING_PROVIDER_UNUSABLE_RESPONSE"
      });
    }
    if (!evidenceClaims && !gameplaySelection && !patchSelection) {
      // The model wrote this text. No source check reads a link's hover title, so it is not delivered.
      trinityResult.result = withoutGamingMarkdownLinkTitles(trinityResult.result);
    }
    if (reviewedProse) {
      // The reviews judge what the player will see, and nothing that is hidden from either.
      const visible = gamingVisibleProse(trinityResult.result);
      if (!visible) {
        reportIntegrityFailure('UNSUPPORTED_CLAIM');
        throw Object.assign(new Error('The Gaming answer carries hidden text.'), { code: 'GAMING_PROVIDER_UNUSABLE_RESPONSE' });
      }
      trinityResult.result = visible;
    }
    if (evidenceClaims && !evidenceClaims.matches(trinityResult.result)) {
      reportIntegrityFailure('UNSUPPORTED_CLAIM');
      throw Object.assign(new Error('Gaming evidence claims do not match delivery.'), { code: 'GAMING_PROVIDER_UNUSABLE_RESPONSE' });
    }
    if (gameplaySelection) {
      trinityResult.result = gameplaySelection.present(trinityResult.result, trinityResult.reasoningHonesty);
    }
    if (patchSelection && readingRequired) {
      if (!printedReport || trinityResult.result !== printedReport && !trinityResult.result.startsWith(printedReport + '\n\n')) {
        reportIntegrityFailure('UNSUPPORTED_CLAIM');
        throw Object.assign(new Error('The Gaming patch report does not match its selection.'), { code: 'GAMING_PROVIDER_UNUSABLE_RESPONSE' });
      }
      // A remark of the reasoning model below the report was never reviewed. The server's closed notices stand in its place.
      trinityResult.result = [printedReport, trinityResult.reasoningHonesty ? gamingSelectionNotice(trinityResult.reasoningHonesty) : '']
        .filter(Boolean).join('\n\n');
    }
    trinityResult.result = qualifyAnswer(trinityResult.result);
    const alreadyBound = citationResolution === 'RESOLVED_ASSOCIATION' || citationResolution === 'RESOLVED_ASSOCIATION_WITHOUT_MARKER';
    const integrity = { prompt: resolvedParams.prompt, knowledge: clearKnowledge, advisory: allowAdvisoryFreshness,
      leadingQualifications: answerQualifications, requireCitation: alreadyBound || readingRequired, reviewed: readingRequired, citedLinesDecide: evidenceDecides,
      sourceScopedNotice: allowSourceScopedDelivery ? scopedNotice : undefined };
    let integrityFailure = conversation ? checkGamingConversationalAnswerIntegrity(trinityResult.result)
      : checkGamingAnswerIntegrity({ answer: trinityResult.result, ...integrity, observeCitationResolution });
    const claimsCurrentness = (answer: string) => evidenceDecides ? gamingClaimsBeyondEvidence(answer, clearKnowledge, gamingAnswerClaimsVerifiedCurrentness)
      : gamingAnswerClaimsVerifiedCurrentness(answer);
    if (scopedNotice && !allowSourceScopedDelivery && claimsCurrentness(trinityResult.result)) integrityFailure = 'UNSUPPORTED_CURRENTNESS_CLAIM';
    // Hybrid v2 independently assesses advice at delivery. On the direct and
    // v1 paths this pipeline is the final authority for every grounded claim.
    if (!readingRequired && !conversation && !integrityFailure && !prepared?.requireRequestCoverage
      && (resolvedParams.mode === 'build' || resolvedParams.mode === 'meta')) {
      const retained = retainGamingSubjectClaims(trinityResult.result, resolvedParams, clearKnowledge, answerQualifications,
        counts => { claimCounts = projectGamingClaimCounts(counts); }, true);
      if (!retained || retained !== trinityResult.result) integrityFailure = 'UNSUPPORTED_CLAIM';
    }
    if (!evidenceClaims && !conversation && !integrityFailure && resolvedParams.mode === 'guide' && resolvedParams.game) {
      const candidate = trinityResult.result;
      const formatted = gameplaySelection || alreadyBound || reviewedProse ? candidate : formatGamingGuidePresentation({
        answer: candidate, prompt: resolvedParams.prompt, game: resolvedParams.game,
        singleSource: clearKnowledge.sources.length === 1,
        leadingQualifications: [...answerQualifications, PARTIAL_EXTRACTION_QUALIFICATION]
      });
      if (formatted !== candidate && !checkGamingAnswerIntegrity({ answer: formatted, ...integrity })) {
        trinityResult.result = formatted;
      }
      if (prepared?.requireRequestCoverage === true && !alreadyBound) {
        const answer = resolveGamingGuideCitations(trinityResult.result, clearKnowledge, observeCitationResolution);
        if (answer === undefined) {
          integrityFailure = 'CITATION_NOT_FOUND';
        } else if (answer !== trinityResult.result) {
          integrityFailure = checkGamingAnswerIntegrity({ answer, ...integrity, observeCitationResolution });
          trinityResult.result = answer;
        }
      }
      if (!reviewedProse && !integrityFailure && !gameplaySelection && !prepared?.reviewGamingClaim) {
        // A citation association does not verify the prose. Apply factual
        // checks to conventional guide output as well as structured output.
        const retained = retainGamingSubjectClaims(trinityResult.result, resolvedParams, clearKnowledge, answerQualifications,
          counts => { claimCounts = projectGamingClaimCounts(counts); }, alreadyBound || prepared?.requireRequestCoverage === true,
          prepared?.verifyTypedCoverageAtDelivery ? () => { typedCoverageDeferred = true; } : undefined);
        if (!retained) {
          if (claimCounts?.citationBindingFailures) observeCitationResolution('EVIDENCE_BINDING_CONFLICT');
          integrityFailure = 'UNSUPPORTED_CLAIM';
        }
        else if (retained !== trinityResult.result) {
          trinityResult.result = qualifyAnswer(retained);
          integrityFailure = checkGamingAnswerIntegrity({ answer: trinityResult.result, ...integrity, observeCitationResolution });
        }
      }
    }
    // Whether a guide still holds is for the notices of this service to say. A sentence that claims it is refused whatever the reviews find.
    // That is no reason to withhold what else the answer says: it is taken out like any other that does not hold.
    const exceedsNotices = (statement: string, citations: readonly number[]) => {
      const answer = [...answerQualifications, statement + ' [' + citations.join(', ') + ']'].join('\n\n');
      return checkGamingAnswerIntegrity({ answer, ...integrity }) === 'UNSUPPORTED_CURRENTNESS_CLAIM' || Boolean(scopedNotice) && !allowSourceScopedDelivery && claimsCurrentness(answer);
    };
    const claimsRelease = reviewedProse && evidenceAssessment !== undefined && integrityFailure === 'UNSUPPORTED_CURRENTNESS_CLAIM'
      && !gamingAnswerDatesItsSources(trinityResult.result, answerQualifications, clearKnowledge);
    if (claimsRelease) integrityFailure = undefined;
    if (reviewRequired && !integrityFailure && evidenceAssessment) {
      const remaining = resolveGamingGenerationBudget({ mode: params.mode, stage: 'final', pipelineTimeoutMs,
        pipelineElapsedMs: Date.now() - providerStartedAt, requestRemainingMs: getRequestRemainingMs(), configuredStageTimeoutMs });
      const timeoutMs = Math.min(GAMING_JUDGE_RESERVE_MS, remaining.effectiveStageTimeoutMs);
      // An admitted discovery result cannot stand in for a supplied guide.
      const supplied = suppliedEvidenceIds();
      // A supplied guide that states no part of the answer has nothing to be cited for.
      const stating = supplied.filter(id => reading?.statingSources.has(clearKnowledge.sources.findIndex(source => source.sourceId === id) + 1));
      let diagnostic: GamingJudgmentDiagnostic | undefined;
      if (supplied.length < suppliedEvidenceSourceCount) diagnostic = { reason: 'SUPPLIED_GUIDE_MISSING' };
      // Trinity adds no notice to reviewed prose. The capability notices its
      // limitations call for come from the server's closed set, as they do
      // for a printed procedure, which holds them already. They end the answer
      // outside the reviews.
      const closingNotices = trinityResult.reasoningHonesty
        ? gamingSelectionNotice(trinityResult.reasoningHonesty).split('\n\n').filter(Boolean) : [];
      if (closingNotices.length && reviewedProse) trinityResult.result = [trinityResult.result, ...closingNotices].join('\n\n');
      const judgment: GamingJudgment = diagnostic ? { status: 'NOT_ASSESSED', outcome: 'WITHHELD' }
        : await judgeGamingAnswer(client, {
          input: resolvedParams, answer: trinityResult.result, knowledge: clearKnowledge, assessment: evidenceAssessment, reading,
          sources, qualifications: answerQualifications, closingNotices, requiredSourceIds: stating, printed: gameplaySelection !== undefined, ...(claimsRelease ? { exceedsNotices } : {})
        }, timeoutMs, failure => { diagnostic = failure; });
      // The first status is what the answer is as it was written. A part of it that is delivered leaves that status as it is.
      logger.info('gaming.evidence_judge.completed', { ...baseLogContext, status: judgment.status, outcome: judgment.outcome, timeoutMs, supportPending,
        ...(judgment.delivery ? { removedStatements: judgment.delivery.removed, printedStatements: judgment.delivery.printed } : {}), ...diagnostic });
      // Only text that both reviews uphold, or that the backend printed from the pages, is delivered. There is no retry, no
      // second reviewer and no return to the wording-based checks.
      if (judgment.delivery && judgment.proof) {
        judgeProof = judgment.proof;
        reviewedDelivery = judgment.delivery;
        answerAccepted = judgment.status === 'SUPPORTED';
        if (claimsRelease || reviewedDelivery.answer !== trinityResult.result) {
          trinityResult.result = reviewedDelivery.answer;
          // The checks above saw the answer as written. They hold for the text that leaves.
          integrityFailure = checkGamingAnswerIntegrity({ answer: trinityResult.result, ...integrity, observeCitationResolution })
            ?? (scopedNotice && !allowSourceScopedDelivery && claimsCurrentness(trinityResult.result) ? 'UNSUPPORTED_CURRENTNESS_CLAIM' : undefined);
        }
      } else {
        integrityFailure = judgment.status === 'EVIDENCE_BINDING' ? 'CITATION_SOURCE_MISMATCH' : 'UNSUPPORTED_CLAIM';
        if (judgment.status === 'INCOMPLETE_ANSWER') unansweredParts = judgment.unanswered;
      }
    }
    if (integrityFailure) {
      reportIntegrityFailure(integrityFailure);
      throw Object.assign(new Error("Gaming provider returned an answer that failed integrity checks."), {
        code: "GAMING_PROVIDER_UNUSABLE_RESPONSE"
      });
    }
  } catch (error) {
    if (!integrityFailureReported && proseCitations?.answeredNothing()) {
      // The reviewed guide writer leaves out what its sources do not answer.
      // An empty list reports that they answer no part of the question. That is
      // an unanswered request, which a search can still serve. No text is delivered.
      unansweredParts = gamingUnansweredPartLabels([resolvedParams.prompt]);
      claimCounts = { supported: 0, unsupported: 0, indeterminate: 0, notAssessed: 1, subjectBindingFailures: 0,
        citationBindingFailures: 0, qualifications: answerQualifications.length ? 'withheld' : 'none',
        coverageGaps: 1, rejectionReasons: ['COVERAGE_GAP', 'NOT_ASSESSED'] };
      reportIntegrityFailure('UNSUPPORTED_CLAIM');
    } else if (!integrityFailureReported && citationResolution && !citationResolution.startsWith('RESOLVED_')) {
      reportIntegrityFailure(citationResolution === 'SOURCE_IDENTITY_MISMATCH' || citationResolution === 'EVIDENCE_BINDING_CONFLICT'
        ? 'CITATION_SOURCE_MISMATCH' : 'CITATION_NOT_FOUND');
    } else if (!integrityFailureReported && (evidenceClaims?.delivery === 'WITHHELD' && claimCounts
      || readErrorString(error, 'code') === GAMING_SELECTION_REJECTED)) {
      // Only a selection the server rejected is a rejected answer. A failure
      // after an accepted selection keeps its own cause.
      reportIntegrityFailure('UNSUPPORTED_CLAIM');
    } else if (!integrityFailureReported && readingRequired && readErrorString(error, 'code') === 'TRINITY_STRUCTURED_OUTPUT_INVALID'
      && readErrorString(error, 'reason') === 'unsupported_claim') {
      // Text that claims service activity is a rejected answer, not an outage.
      reportIntegrityFailure('UNSUPPORTED_CLAIM');
    }
    const elapsedMs = Date.now() - providerStartedAt;
    logger.info("gaming.stream.end", {
      ...baseLogContext,
      provider: "trinity",
      streaming: false,
      ok: false,
      elapsedMs,
      generationElapsedMs: elapsedMs,
      upstreamModelLatencyMs: elapsedMs
    });

    if (isGamingProviderTimeoutError(error)) {
      if (getRequestAbortSignal()?.aborted) {
        logger.info("gaming.request.end", {
          ...baseLogContext,
          ok: false,
          totalElapsedMs: Date.now() - requestStartedAt,
          errorCode: "REQUEST_ABORTED"
        });
        throw error;
      }

      const timeoutPhase = readTimeoutPhase(error) ?? "provider";
      const fallbackReason = classifyGamingProviderFallbackReason(timeoutPhase);
      logger.warn("gaming.provider.timeout", {
        ...baseLogContext,
        ...generationBudgetLog(),
        provider: "trinity",
        timeoutMs: pipelineTimeoutMs,
        stageTimeoutMs,
        elapsedMs,
        generationElapsedMs: elapsedMs,
        upstreamModelLatencyMs: elapsedMs,
        timeoutPhase,
        fallbackReason,
        errorName: error instanceof Error ? error.name : typeof error,
        errorCode: readErrorString(error, "code")
      });
      logGamingIntakeStep(baseLogContext, "provider", providerStartedAt, {
        ok: false,
        provider: "trinity",
        timeoutMs: pipelineTimeoutMs,
        stageTimeoutMs,
        timeoutPhase,
        upstreamModelLatencyMs: elapsedMs,
        generationElapsedMs: elapsedMs,
        fallbackReason
      });
      logger.warn("gaming.fallback.used", {
        ...baseLogContext,
        provider: "trinity",
        fallbackReason,
        timeoutPhase,
        elapsedMs,
        generationElapsedMs: elapsedMs,
        timeoutMs: pipelineTimeoutMs,
        stageTimeoutMs
      });
      return formatGameplaySuccessWithLogs({
        mode: params.mode,
        response: buildGamingProviderFallbackResponse({
          input: resolvedParams,
          sources,
          fallbackReason,
          timeoutPhase
        }),
        sources,
        logContext: baseLogContext,
        requestStartedAt,
        grounding,
        retrievedSourceCount,
        omittedSourceCount,
        fallbackReason,
        discoveryReason,
        discoveryFailureReason
      });
    }

    if (isGamingProviderCompletionIncompleteError(error)) {
      const fallbackReason = PROVIDER_COMPLETION_INCOMPLETE_FALLBACK_REASON;
      const errorCode = readErrorString(error, "code");
      logger.warn("gaming.provider.incomplete", {
        ...baseLogContext,
        ...(resolvedParams.game ? { game: resolvedParams.game } : {}),
        provider: "trinity",
        elapsedMs,
        generationElapsedMs: elapsedMs,
        upstreamModelLatencyMs: elapsedMs,
        errorCode,
        finishReason: readErrorString(error, "finishReason"),
        incompleteReason: readErrorString(error, "incompleteReason"),
        fallbackReason
      });
      logGamingIntakeStep(baseLogContext, "provider", providerStartedAt, {
        ok: false,
        provider: "trinity",
        upstreamModelLatencyMs: elapsedMs,
        generationElapsedMs: elapsedMs,
        errorCode,
        fallbackReason
      });
      logger.warn("gaming.fallback.used", {
        ...baseLogContext,
        ...(resolvedParams.game ? { game: resolvedParams.game } : {}),
        provider: "trinity",
        fallbackReason,
        elapsedMs,
        generationElapsedMs: elapsedMs,
        errorCode
      });
      return formatGameplaySuccessWithLogs({
        mode: params.mode,
        response: buildGamingProviderFallbackResponse({
          input: resolvedParams,
          sources,
          fallbackReason
        }),
        sources,
        logContext: baseLogContext,
        requestStartedAt,
        grounding,
        retrievedSourceCount,
        omittedSourceCount,
        fallbackReason,
        discoveryReason,
        discoveryFailureReason
      });
    }

    if (readErrorString(error, "code") === "TRINITY_OUTPUT_INTEGRITY_FAILED") {
      const integrityIssues = readGamingIntegrityIssues(error);
      const outputChars = readGamingIntegrityOutputChars(error);
      const selectionReason = readBoundedGamingIntegrityString(error, "selectionReason");
      const trinityStage = readBoundedGamingIntegrityString(error, "trinityStage");
      const recoveryFromStage = readBoundedGamingIntegrityString(error, "recoveryFromStage");
      const activeModel = readBoundedGamingIntegrityString(error, "activeModel");
      const finishReason = readBoundedGamingIntegrityString(error, "finishReason");
      const responseStatus = readBoundedGamingIntegrityString(error, "responseStatus");
      const incompleteReason = readBoundedGamingIntegrityString(error, "incompleteReason");
      const recovery = readGamingIntegrityBoolean(error, "recovery");
      const incomplete = readGamingIntegrityBoolean(error, "incomplete");
      const emptyOutput = readGamingIntegrityBoolean(error, "emptyOutput");
      const truncated = readGamingIntegrityBoolean(error, "truncated");
      const lengthTruncated = readGamingIntegrityBoolean(error, "lengthTruncated");
      const contentFiltered = readGamingIntegrityBoolean(error, "contentFiltered");
      logger.warn("gaming.provider.integrity_failed", {
        ...baseLogContext,
        provider: "trinity",
        elapsedMs,
        generationElapsedMs: elapsedMs,
        upstreamModelLatencyMs: elapsedMs,
        errorCode: "TRINITY_OUTPUT_INTEGRITY_FAILED",
        integrityIssues,
        ...(outputChars !== undefined ? { outputChars } : {}),
        ...(selectionReason ? { selectionReason } : {}),
        ...(recovery !== undefined ? { recovery } : {}),
        ...(trinityStage ? { trinityStage } : {}),
        ...(recoveryFromStage ? { recoveryFromStage } : {}),
        ...(activeModel ? { activeModel } : {}),
        ...(finishReason ? { finishReason } : {}),
        ...(responseStatus ? { responseStatus } : {}),
        ...(incompleteReason ? { incompleteReason } : {}),
        ...(incomplete !== undefined ? { incomplete } : {}),
        ...(emptyOutput !== undefined ? { emptyOutput } : {}),
        ...(truncated !== undefined ? { truncated } : {}),
        ...(lengthTruncated !== undefined ? { lengthTruncated } : {}),
        ...(contentFiltered !== undefined ? { contentFiltered } : {})
      });
      throw error;
    }

    logGamingIntakeStep(baseLogContext, "provider", providerStartedAt, {
      ok: false,
      provider: "trinity",
      timeoutPhase: readTimeoutPhase(error) ?? "provider",
      upstreamModelLatencyMs: elapsedMs,
      generationElapsedMs: elapsedMs,
      errorCode: readErrorString(error, "code")
    });
    const { claimCounts: rejectedClaimCounts, ...generationFailureContext } = generationFailureDetails ?? {};
    logger.error("gaming.provider.error", {
      ...baseLogContext,
      provider: "trinity",
      elapsedMs,
      generationElapsedMs: elapsedMs,
      errorName: error instanceof Error ? error.name : typeof error,
      errorCode: readErrorString(error, "code"),
      // Retain bounded failure evidence even at error-only log levels.
      ...generationFailureContext,
      ...(generationResponseCheck ? { generationResponseCheck } : {})
    }, rejectedClaimCounts ? { claimCounts: rejectedClaimCounts } : undefined);
    // An answer the checks or the review withheld is not a generation outage.
    // A review that returned no verdict withholds the answer under the same
    // reason. Its own log event tells the two apart.
    const fallbackReason: GamingFallbackReason = integrityFailureReported ? "GAMING_ANSWER_REJECTED" : "GAMING_PROVIDER_ERROR";
    logger.warn("gaming.fallback.used", {
      ...baseLogContext,
      provider: "trinity",
      fallbackReason,
      elapsedMs,
      generationElapsedMs: elapsedMs,
      errorCode: readErrorString(error, "code")
    });
    return formatGameplaySuccessWithLogs({
      mode: params.mode,
      response: buildGamingProviderFallbackResponse({
        input: resolvedParams,
        sources,
        fallbackReason
      }),
      sources,
      logContext: baseLogContext,
      requestStartedAt,
      grounding,
      retrievedSourceCount,
      omittedSourceCount,
      fallbackReason,
      discoveryReason,
      discoveryFailureReason,
      // The selection read the passages and reported the question unanswered in them.
      ...(integrityFailureReported && evidenceClaims?.delivery === 'WITHHELD' && evidenceClaims.notStated.length
        ? { unstatedParts: { parts: [...evidenceClaims.notStated] } }
        // The verdict found every statement supported and part of the request unanswered.
        : integrityFailureReported && unansweredParts?.length ? { unstatedParts: { parts: unansweredParts } } : {})
    });
  }

  logger.info("gaming.stream.end", {
    ...baseLogContext,
    provider: "trinity",
    streaming: false,
    ok: true,
    elapsedMs: Date.now() - providerStartedAt,
    generationElapsedMs: Date.now() - providerStartedAt,
    upstreamModelLatencyMs: Date.now() - providerStartedAt
  });
  logger.info("gaming.provider.end", {
    ...baseLogContext,
    ...generationBudgetLog(),
    provider: "trinity",
    elapsedMs: Date.now() - providerStartedAt,
    generationElapsedMs: Date.now() - providerStartedAt,
    upstreamModelLatencyMs: Date.now() - providerStartedAt,
    activeModel: trinityResult.activeModel,
    finishReason: trinityResult.meta?.provider?.finishReason ?? "unknown"
  });
  logGamingIntakeStep(baseLogContext, "provider", providerStartedAt, {
    ok: true,
    provider: "trinity",
    upstreamModelLatencyMs: Date.now() - providerStartedAt,
    generationElapsedMs: Date.now() - providerStartedAt,
    activeModel: trinityResult.activeModel,
    finishReason: trinityResult.meta?.provider?.finishReason ?? "unknown"
  });

  if (conversation) {
    return formatGameplaySuccessWithLogs({ mode: params.mode, response: trinityResult.result, sources: [],
      logContext: baseLogContext, requestStartedAt, grounding });
  }

  // Revalidate the exact evidence set and applicability after generation.
  const finalEvidenceAssessment = assessGamingClearEvidence({ ...resolvedParams, game: resolvedParams.game ?? '' }, clearKnowledge, evidenceContext);
  const citationBindingDrifted = citationResolution?.startsWith('RESOLVED_ASSOCIATION') && !(evidenceClaims ?? proseCitations)?.matchesEvidence();
  if (citationBindingDrifted) {
    observeCitationResolution('EVIDENCE_BINDING_CONFLICT');
    reportIntegrityFailure('CITATION_SOURCE_MISMATCH');
  }
  const finalEvidence = { input: resolvedParams, knowledge: clearKnowledge, assessment: finalEvidenceAssessment, sources };
  const judgmentDrifted = readingRequired && (!hasCurrentGamingReading(reading, finalEvidence)
    || reviewRequired && !hasCurrentGamingJudgment(judgeProof, { ...finalEvidence, answer: trinityResult.result }));
  // Pending claim support is deliverable only beside the current verdict checked above.
  const finalAdmitted = finalEvidenceAssessment.decision === 'accept'
    || reviewedProse && supportPending && gamingClaimSupportPending(finalEvidenceAssessment);
  if (judgmentDrifted || citationBindingDrifted || !evidenceAssessment || !finalAdmitted
    || finalEvidenceAssessment.contextFingerprint !== evidenceAssessment.contextFingerprint
    || finalEvidenceAssessment.subjectHash !== evidenceAssessment.subjectHash) {
    const recoveryReason: GamingFallbackReason = finalEvidenceAssessment.gates.freshness === 'unknown'
      ? 'CURRENT_EVIDENCE_UNAVAILABLE' : 'INTAKE_RETRIEVAL_FAILED';
    logger.info('gaming.answer.recovery', { ...baseLogContext, providerCompleted: true,
      reasonCodes: finalEvidenceAssessment.findings.map(finding => finding.code) });
    return formatGameplaySuccessWithLogs({ mode: params.mode,
      response: buildGamingProviderFallbackResponse({ input: resolvedParams, sources, fallbackReason: recoveryReason }),
      sources, logContext: baseLogContext, requestStartedAt, grounding,
      retrievedSourceCount, omittedSourceCount, fallbackReason: recoveryReason, discoveryReason, discoveryFailureReason });
  }

  const completed = formatGameplaySuccessWithLogs({
    mode: params.mode,
    response: trinityResult.result,
    answerBinding: { policyVersion: GAMING_CLEAR_PRESENTATION_POLICY_VERSION,
      subjectHash: gamingClearHash(trinityResult.result), contextFingerprint: finalEvidenceAssessment.contextFingerprint,
      evidenceSubjectHash: finalEvidenceAssessment.subjectHash,
      ...(evidenceClaims && evidenceClaims.delivery !== 'WITHHELD'
        ? { factualIntegrity: 'evidence_claims_v1' as const, claimDelivery: evidenceClaims.delivery } : {}),
      ...(judgeProof ? { factualIntegrity: 'semantic_evidence_v1' as const, judgeProof, ...(reviewedDelivery ? { claimDelivery: reviewedDelivery.outcome, answerAccepted } : {}) } : {}),
      ...(reading ? { evidenceReading: reading } : {}),
      // The closed renderer printed this answer and the legacy mode reviews nothing. A reviewed procedure has the proof above.
      ...(gameplaySelection && !judgeProof ? { factualIntegrity: 'gameplay_selection_v1' as const } : {}),
      ...(typedCoverageDeferred ? { typedCoverageDeferred: true } : {}) },
    ...(evidenceClaims?.delivery === 'PARTIAL' && evidenceClaims.notStatedNotice
      ? { unstatedParts: { parts: [...evidenceClaims.notStated], notice: evidenceClaims.notStatedNotice } }
      : reviewedDelivery?.coverageNotice ? { unstatedParts: { parts: reviewedDelivery.unanswered, notice: reviewedDelivery.coverageNotice } } : {}),
    sources,
    logContext: baseLogContext,
    requestStartedAt,
    grounding,
    retrievedSourceCount,
    omittedSourceCount,
    fallbackReason,
    discoveryReason,
    discoveryFailureReason
  });
  if (claimCounts || citationResolution) {
    observeGamingPipelineStage(runtime, { stage: 'generation', phase: 'completed', claimCounts, citationResolution });
    if (claimCounts?.rejectionReasons?.length) logger.info('gaming.answer.integrity_retained', { ...baseLogContext, claimCounts, citationResolution });
  }
  return completed;
}

function buildFrontendGamingEvidenceRequest(input: GamingPipelineInput): GamingEvidenceRequest | undefined {
  if (!input.game || input.evidenceAttempt === 1) {
    return undefined;
  }

  const game = input.game
    .normalize("NFKC")
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120)
    .trim();
  if (!game) {
    return undefined;
  }
  if (
    redactString(game) === "[REDACTED]"
    || /https?:\/\/|\b\S+@\S+\.\S+\b|\bgh[opusr]_[A-Za-z0-9]{12,}\b/iu.test(game)
  ) {
    return undefined;
  }
  const version = input.requestedVersion
    ?? extractExplicitGamingVersions({ prompt: input.prompt, game })[0];
  const query = buildGamingDiscoveryQuery({
    game,
    mode: input.mode,
    patchSensitive: true,
    prompt: version ? `version ${version}` : "current release"
  });
  if (!query) {
    return undefined;
  }

  return {
    required: true,
    reason: "CURRENT_VERSION_EVIDENCE_REQUIRED",
    game,
    ...(version ? { version } : {}),
    maxCandidateUrls: 4,
    queries: [query]
  };
}
