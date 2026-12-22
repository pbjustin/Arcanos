/**
 * Trinity pipeline type definitions.
 * Used by trinity.ts and trinityStages.ts; consumers should import from trinity.js only.
 */

import type { PreviewAskChaosHook } from '@shared/ask/previewChaos.js';
import type { TrinityRequestedReasoningEffort } from '@shared/gpt/trinityReasoningPolicy.js';
import type { GAMING_PRE_LIMITATION_CANDIDATE } from '@shared/gaming/gamingPresentedAnswerBinding.js';
import type { IntentMode } from '@shared/text/intentModeClassifier.js';
import type {
  TrinityCapabilityFlags,
  TrinityCoreFixtureHonestyUnit,
  TrinityEvidenceTag,
  TrinityReasoningHonesty,
  TrinityResponseMode,
  TrinityToolBackedCapabilities
} from './trinityHonestyTypes.js';

export type {
  TrinityCapabilityFlags,
  TrinityConfidence,
  TrinityEvidenceTag,
  TrinityReasoningHonesty,
  TrinityResponseMode,
  TrinitySourceType,
  TrinityToolBackedCapabilities,
  TrinityVerificationStatus
} from './trinityHonestyTypes.js';

export interface TrinityMetaTokens {
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
}

export type TrinityReasoningEffort = TrinityRequestedReasoningEffort;

/** Internal caller-owned final JSON shape; never derived from model output. */
export interface TrinityStructuredOutputContract {
  name: string;
  schema: Record<string, unknown>;
}

/** Backend-only selection over the current request's admitted evidence. */
export interface GamingEvidenceSelection {
  instructions: string;
  sourceCatalog: string;
  format: { type: 'json_schema'; json_schema: TrinityStructuredOutputContract & { strict: true } };
  render(candidate: string): string;
}

/** Retain the existing publisher-side TypeScript name. */
export type GamingPatchSelection = GamingEvidenceSelection;

export interface TrinityReasoningConfig {
  effort: TrinityReasoningEffort;
}

export interface TrinityReasoningUsage extends TrinityMetaTokens {
  /** Reasoning tokens are included in completion_tokens and total_tokens. */
  reasoning_tokens?: number;
}

export interface TrinityProviderCompletionMetadata {
  finishReason?: string | null;
  responseStatus?: string | null;
  incompleteReason?: string | null;
  incomplete?: boolean;
  emptyOutput?: boolean;
  truncated?: boolean;
  lengthTruncated?: boolean;
  contentFiltered?: boolean;
}

export interface TrinityDirectAnswerIntegrityRepairOptions {
  /** The repair stage is hard-coded to one attempt; any other value disables it. */
  maxAttempts: 1;
  /** Finite provider-stage allowance reserved by the caller. */
  timeoutMs: number;
  /** Maximum tokens for the append-only repair response. */
  tokenLimit: number;
  /** Total visible-output allowance shared by the primary and repair stages. */
  totalOutputTokenCap: number;
  /** Smallest useful repair allowance; lower remaining capacity skips repair. */
  minimumOutputTokens: number;
  /** Runtime budget that must remain before repair begins. */
  minimumRuntimeRemainingMs: number;
  /** Ambient request/deadline budget that must remain before repair begins. */
  minimumRequestRemainingMs: number;
  /** Optional exact top-level numbered-item contract for missing-final-item detection. */
  expectedNumberedItemCount?: number;
}

export interface TrinityIntegrityRecoveryMeta {
  attempted: true;
  method: 'deterministic_renumber' | 'bounded_continuation';
  originalIssues: string[];
  repairedIssues: string[];
  outcome: 'repaired';
}

export type TrinityRequestedVerbosity = 'minimal' | 'normal' | 'detailed';
export type TrinityAnswerMode = 'direct' | 'explained' | 'audit' | 'debug';
export type TrinityIntentMode = IntentMode;

export interface TrinityOutputControls {
  requestedVerbosity: TrinityRequestedVerbosity;
  maxWords: number | null;
  answerMode: TrinityAnswerMode;
  debugPipeline: boolean;
  strictUserVisibleOutput: boolean;
  intentMode?: TrinityIntentMode;
  instructionalVerificationPolicy?: 'tutor-math-v1';
}

export interface TrinityPipelineDebug {
  capabilityFlags: TrinityCapabilityFlags;
  outputControls: TrinityOutputControls;
  intakeOutput: {
    framedRequest: string;
    activeModel: string;
    fallbackUsed: boolean;
  };
  reasoningOutput: {
    output: string;
    model: string;
    fallbackUsed: boolean;
    honesty: TrinityReasoningHonesty;
    reasoningLedger?: ReasoningLedger;
  };
  finalOutput: {
    rawModelOutput: string;
    translatedOutput: string;
    userVisibleResult: string;
    removedMetaSections: string[];
    blockedOrRewrittenClaims: string[];
  };
}

/**
 * Comprehensive result from the Trinity processing pipeline.
 * Includes the AI-generated response, metadata, audit information, and routing details.
 */
export interface ReasoningLedger {
  steps: string[];
  assumptions: string[];
  constraints: string[];
  tradeoffs: string[];
  alternatives: string[];
  justification: string;
  responseMode: TrinityResponseMode;
  achievableSubtasks: string[];
  blockedSubtasks: string[];
  userVisibleCaveats: string[];
  evidenceTags: TrinityEvidenceTag[];
}

export interface TrinityResult {
  /** Internal Gaming admission input, omitted from public serialization. */
  [GAMING_PRE_LIMITATION_CANDIDATE]?: string;
  result: string;
  module: string;
  meta: {
    tokens?: TrinityMetaTokens | undefined;
    id: string;
    created: number;
    pipeline?: 'trinity';
    bypass?: false;
    sourceEndpoint?: string;
    classification?: 'writing';
    gptId?: string;
    moduleId?: string;
    requestedAction?: string | null;
    executionMode?: string;
    tokenLimit?: number;
    outputLimit?: number;
    background?: Record<string, unknown>;
    provider?: TrinityProviderCompletionMetadata;
    integrityRecovery?: TrinityIntegrityRecoveryMeta;
  };
  activeModel: string;
  fallbackFlag: boolean;
  routingStages?: string[];
  gpt5Used?: boolean;
  gpt5Model?: string;
  gpt5Error?: string;
  dryRun: boolean;
  dryRunPreview?: TrinityDryRunPreview;
  fallbackSummary: {
    intakeFallbackUsed: boolean;
    gpt5FallbackUsed: boolean;
    finalFallbackUsed: boolean;
    fallbackReasons: string[];
  };
  auditSafe: {
    mode: boolean;
    overrideUsed: boolean;
    overrideReason?: string;
    auditFlags: string[];
    processedSafely: boolean;
  };
  memoryContext: {
    entriesAccessed: number;
    contextSummary: string;
    memoryEnhanced: boolean;
    maxRelevanceScore: number;
    averageRelevanceScore: number;
  };
  taskLineage: {
    requestId: string;
    logged: boolean;
  };
  tierInfo?: {
    tier: 'simple' | 'complex' | 'critical';
    originalTier?: 'simple' | 'complex' | 'critical';
    reasoningEffort?: TrinityReasoningEffort;
    reflectionApplied: boolean;
    invocationsUsed: number;
    invocationBudget: number;
    utalReason?: string;
    downgradedBy?: string | null;
    internalMode?: boolean;
    clarificationAllowed?: boolean;
    escalated?: boolean;
    escalationReason?: string;
  };
  guardInfo?: {
    elapsedMs: number;
    remainingBudgetMs: number;
    tierSoftCap: number;
    effectiveLimit: number;
    tokenCapApplied: number;
    sessionTokensUsed?: number;
    downgradeDetected: boolean;
    latencyMs: number;
    latencyDriftDetected: boolean;
  };
  reasoningLedgerStored?: boolean;
  reasoningLedger?: ReasoningLedger;
  clearAudit?: {
    clarity: number;
    leverage: number;
    efficiency: number;
    alignment: number;
    resilience: number;
    overall: number;
  };
  /** Server-owned policy applied to the complete Gaming generation attempt. */
  gamingPresentationPolicy?: typeof import('@shared/gaming/gamingPromptCore.js').GAMING_CLEAR_PRESENTATION_POLICY_VERSION;
  judgedFeedback?: {
    enabled: boolean;
    attempted: boolean;
    source: 'clear_audit';
    reason?: string;
    traceId?: string;
    accepted?: boolean;
    score?: number;
    scoreScale?: import('@shared/types/reinforcement.js').ClearScoreScale;
    normalizedScore?: number;
    persisted?: boolean;
  };
  confidence?: number;
  capabilityFlags?: TrinityCapabilityFlags;
  outputControls?: TrinityOutputControls;
  reasoningHonesty?: TrinityReasoningHonesty;
  pipelineDebug?: TrinityPipelineDebug;
  timeoutKind?: 'pipeline_timeout' | 'provider_timeout' | 'worker_timeout' | 'budget_abort';
  timeoutPhase?: string;
  degradedModeReason?: string;
  bypassedSubsystems?: string[];
}

/** Server observation of timing and failure category only. */
export interface TrinityStageObservation {
  stage: string;
  phase: 'started' | 'completed' | 'failed';
  elapsedMs: number;
  remainingBudgetMs: number;
  requestRemainingMs: number | null;
  timedOut?: boolean;
  intakeFailure?: import('@shared/gaming/liveValidationObservation.js').GamingIntakeFailure;
}

export type TrinityCoreFixtureStage = 'intake-framing' | 'structured-reasoning' | 'raw-authority'
  | 'raw-core-authority-contract' | 'translated' | 'honesty-filtered' | 'enforced';

export interface TrinityRunOptions {
  /** In-process only. The isolated fixture adapter reduces these values before any evidence leaves runtime. */
  observeCoreFixtureStage?: (stage: TrinityCoreFixtureStage, text: string) => void;
  /** Isolated Gaming diagnostic. Only final answer prose, never intake or reasoning. */
  observeGamingFixtureAnswer?: (generated: string, honestyFiltered: string) => void;
  /** In-process first-pass review for isolated explained Core fixtures. */
  observeCoreFixtureHonesty?: (unit: TrinityCoreFixtureHonestyUnit) => void;
  /** Require validated provider CLEAR scores for isolated Core replacement fixtures. */
  requireValidCoreFixtureClearScores?: boolean;
  /** Server-owned Core policy for original request retention and final review of reasoning limitations. */
  preserveOriginalRequestContext?: boolean;
  /** Backend-selected, internally rendered output policy for eligible explained Core jobs. */
  coreAuthorityOutputPolicy?: 'core-authority-output/v1';
  /** Server-owned final JSON contract, never selected from public request data or evidence. */
  finalOutputContract?: TrinityStructuredOutputContract;
  /** Optional diagnostic observer for the intake, reasoning and final stages. */
  onStage?: (event: Readonly<TrinityStageObservation>) => void;
  /** Server-owned Gaming presentation policy; never read from request JSON. */
  gamingPresentationPolicy?: typeof import('@shared/gaming/gamingPromptCore.js').GAMING_CLEAR_PRESENTATION_POLICY_VERSION;
  /** Server-owned Gaming guide task-card policy; the writing facade verifies the module and route. */
  gamingGuideIntakePolicy?: 'compact-v1';
  /** Verified version used only to distinguish release nouns from persistence actions. */
  gamingDocumentedVersion?: string;
  /** Only a fully checked claim and its cited explanation can form a linked unit.
   * Headings and limitations confer no evidentiary support. */
  reviewGamingClaim?: ((statement: string) => boolean | 'linked' | 'heading' | 'limitation' | undefined)
    & { bindCitations?(line: string): string };
  /** Selection is valid only alongside a server-owned publisher reviewer. */
  gamingPatchSelection?: GamingEvidenceSelection;
  /** Gameplay can select whole instructions, with no publisher claim privileges. */
  gamingGameplaySelection?: GamingEvidenceSelection;
  /** Grounded guide prose with backend-bound source identifiers. */
  gamingProseCitations?: GamingEvidenceSelection;
  /** A Gaming semantic evidence review decides every statement of the final
   * answer, so Trinity rewrites none of it and adds no notice of its own. A
   * statement whose subject is this service rejects the whole output. */
  gamingEvidenceReview?: boolean;
  /** The text a closed selection prints is copied from pages, and the caller bound it to the question or to the publisher's
   * release. Trinity then keeps it as printed, like prose under review. */
  gamingPrintedEvidence?: boolean;
  /** The question is about a game, also where it shares its words with the control plane. Server-owned, and set by hybrid v2 in its
   * default mode only. */
  gamingQuestion?: true;
  /** Whether the answer makes a claim that a rule recognizes and that no page line it cites prints. Set like `gamingQuestion`. Where it
   * is given, the cited lines and the caller's reviews also decide about the words of the audit vocabulary. */
  gamingClaimsBeyondEvidence?: (answer: string, recognized: (text: string) => boolean) => boolean;
  gamingEvidenceClaims?: GamingEvidenceSelection;
  dryRun?: boolean;
  dryRunReason?: string;
  /** Disable non-essential feedback and self-improvement writes for tightly bounded workflows. */
  disableOptionalSideEffects?: boolean;
  /** Server-owned stateless integrations must not initialize or read backend memory. */
  disableMemoryAccess?: boolean;
  /**
   * Preserve the caller-owned ambient AbortSignal/deadline as the sole
   * cancellation context and await cooperative stage drain on abort.
   */
  preserveAggregateAbortContext?: boolean;
  cognitiveDomain?: import('@shared/types/cognitiveDomain.js').CognitiveDomain;
  internalMode?: boolean;
  sourceEndpoint?: string;
  memorySessionId?: string;
  tokenAuditSessionId?: string;
  /** Overall Trinity watchdog model cap. Existing callers also use it as the stage cap unless overridden below. */
  watchdogModelTimeoutMs?: number;
  /** Optional per-model-stage cap when it must differ from the overall Trinity watchdog. */
  modelStageTimeoutMs?: number;
  /** Server-owned allocation evaluated at each model stage, reserving any pending auxiliary work. */
  resolveModelStageTimeoutMs?: (
    stage: 'model-validation' | 'intake' | 'reasoning' | 'final' | 'direct-answer',
    runtimeBudget: import('@platform/resilience/runtimeBudget.js').RuntimeBudget,
    remainingWatchdogMs: number,
    additionalDownstreamReserveMs?: number
  ) => number;
  /** Abort and drain a timed direct-answer provider call before the stage settles. */
  cooperativeModelStageTimeout?: boolean;
  toolBackedCapabilities?: TrinityToolBackedCapabilities;
  /** Server-owned Tutor policy for learner-directed local arithmetic instructions; grants no capability. */
  instructionalVerificationPolicy?: 'tutor-math-v1';
  requestedVerbosity?: TrinityRequestedVerbosity;
  maxWords?: number | null;
  answerMode?: TrinityAnswerMode;
  /** Server-owned final output allowance for queued Core, subject to the resolved answer mode and tier. */
  queuedCoreFinalOutputCapacity?: true;
  debugPipeline?: boolean;
  strictUserVisibleOutput?: boolean;
  intentMode?: TrinityIntentMode;
  /** @deprecated Backward-compatible alias; normalize through `resolveIntentMode()` and prefer `intentMode`. */
  requestIntent?: TrinityIntentMode;
  directAnswerModelOverride?: string;
  /** Optional caller-owned direct-answer output budget; Trinity enforces the effective direct-answer cap. */
  directAnswerTokenLimitOverride?: number;
  /** Optional trusted direct-answer cap exception; invalid values fall back to Trinity's 1,200-token cap and valid values never exceed 8,000. */
  directAnswerTokenCapOverride?: number;
  /** Original user directive for honesty checks when the execution prompt contains trusted context. */
  directAnswerUserIntentPrompt?: string;
  /** Internal creative-deliverable guard; syntax demonstrations retain generic behavior. */
  directAnswerRejectEmptyMarkdownTail?: boolean;
  /** Server-owned structured Booker delivery policy; other endpoints ignore it. */
  directAnswerPreservePresentation?: boolean;
  /** Internal caller-owned directive used for policy parsing when the execution prompt contains untrusted context. */
  trustedPolicyPrompt?: string;
  /** Internal caller-owned policy appended to the direct-answer system instruction. */
  directAnswerSystemPolicyPrompt?: string;
  /** Untrusted supplemental data delivered before the primary user message; requires a nonblank system policy. */
  directAnswerUntrustedContextPrompt?: string;
  /** Redact sensitive audit/provider diagnostics and force stateless provider execution. */
  redactAuditContent?: boolean;
  /** Optional server-owned, exactly-once structural repair allowance. */
  directAnswerIntegrityRepair?: TrinityDirectAnswerIntegrityRepairOptions;
  reasoningStagePreviewChaosHook?: PreviewAskChaosHook;
}

export interface TrinityDryRunPreview {
  requestId: string;
  intakeModelCandidate: string;
  finalModelCandidate: string;
  gpt5ModelCandidate: string;
  routingPlan: string[];
  capabilityFlags: TrinityCapabilityFlags;
  auditSafeMode: boolean;
  memoryEntryCount: number;
  auditFlags: string[];
  notes: string[];
}

export interface TrinityIntakeOutput {
  framedRequest: string;
  capabilityFlags: TrinityCapabilityFlags;
  activeModel: string;
  fallbackUsed: boolean;
  usage?: TrinityMetaTokens | undefined;
  responseId?: string;
  created?: number;
}

export interface TrinityReasoningOutput {
  output: string;
  model: string;
  fallbackUsed: boolean;
  error?: string;
  usage?: TrinityReasoningUsage;
  requestedReasoningEffort?: TrinityReasoningEffort;
  reasoningLedger?: ReasoningLedger;
  reasoningHonesty: TrinityReasoningHonesty;
}

export interface TrinityFinalOutput {
  output: string;
  activeModel: string;
  fallbackUsed: boolean;
  usage?: TrinityMetaTokens | undefined;
  responseId?: string;
  created?: number;
  provider?: TrinityProviderCompletionMetadata;
}
