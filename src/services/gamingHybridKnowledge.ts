import { resolveGamingRequestEdition, buildGamingSourceEditionQualification, isUnnamedGamingExpansion } from '@shared/gaming/gamingGameIdentity.js';
import { normalizeGamingRegistryEdition, gamingRegistryEditionChoices, gamingRegistrySourceGameMatchesRequest,
  resolveGamingRegistryGame, gamingRegistryLiteralPattern, GAMING_GAME_REGISTRY } from '@shared/gaming/gamingGameRegistry.js';
import { createGamingSourceEvaluation, GAMING_SOURCE_EVALUATION_VERSION, GAMING_SOURCE_EVALUATION_RULE_VERSION } from '@shared/gaming/gamingSourceEvaluation.js';
import { normalizeGamingPlatformIdentity } from '@shared/gaming/gamingPlatformIdentity.js';
import { createHash, randomUUID } from 'node:crypto';
import { createLinkedAbortController, getRequestRemainingMs } from '@arcanos/runtime';
import { getEnvBoolean } from '@platform/runtime/env.js';
import { logger } from '@platform/logging/structuredLogging.js';
import { redactString } from '@shared/redaction.js';
import { GAMING_HYBRID_CONTRACT_VERSION, GAMING_HYBRID_V2_CONTRACT_VERSION, GAMING_HYBRID_V2_LIMITS, gamingHybridLimitsForVersion, GAMING_HYBRID_LIMITS as LIMITS,
  gamingHybridQuerySchema, gamingHybridCandidatesSchema, gamingHybridIngestionSchema, gamingHybridRequestedContractVersion,
  type GamingHybridQuery, type GamingHybridResponse, type GamingSemanticAssistance } from '@shared/gaming/gamingHybridContract.js';
import { GAMING_CONTEXT_MAX_CHARACTERS, GAMING_CONTEXT_MAX_CONSTRAINTS, GAMING_CONTEXT_MAX_CONSTRAINT_CHARACTERS,
  GAMING_CONTEXT_PUBLIC_FIELDS, GAMING_ANSWERED_CHOICES, GAMING_QUESTION_READ, normalizeGamingVersionContext,
  gamingQuestionNamesScope, isGamingScopeName, resolveGamingPlayerContext, resolveGamingQuestionScope, validateGamingPlayerContextInput } from '@shared/gaming/gamingPlayerContext.js';
import { gamingApplicabilityScopeRequired } from '@shared/gaming/gamingGuideApplicability.js';
import { buildGamingRequestRequirements, buildGamingRetrievalTerms, gamingLexicalTokens, gamingRequestFraming, gamingSemanticTerms, gamingRequestAsksForScope, gamingRequestTopicOpen, gamingSelectedPreference, resolveGamingCoverageIntent, resolveGamingUserDecisionGap } from '@shared/gaming/gamingRetrievalPolicy.js';
import { allowsGamingSourceScopedDelivery, GAMING_HISTORICAL_SCOPE, isGamingPatchChangeQuestion, requiresGamingLiveCurrentness } from '@shared/gaming/gamingQuestionFreshnessPolicy.js';
import { assessGamingProgressionRequest } from '@shared/gaming/gamingProgressionPolicy.js';
import { buildGamingRecoveryResponse, resolveGamingGenerationFailureReason } from '@shared/gaming/gamingRecoveryResponse.js';
import { assessGamingSourcePolicy, classifyGamingQuestionFreshness, evaluateGamingFreshness, getGamingCurrentnessDiscoverySources,
  gamingReviewedPatchPlatforms, REVIEWED_GAMING_SOURCE_RULES, GAMING_FRESHNESS_DEFAULTS, type GamingFreshnessEvidence } from '@shared/gaming/gamingFreshnessCore.js';
import { combineGamingCurrentnessEvidence, GAMING_CURRENTNESS_ADAPTER_VERSION } from '@shared/gaming/gamingCurrentnessAdapters.js';
import { resolveGamingHybridCandidateAttempt, resolveGamingHybridCurrentnessReason, projectGamingHybridCandidateRetention,
  projectGamingHybridCandidateEvidence, normalizeGamingHybridCandidateUrl, gamingHybridRequiredGuideUrls, gamingHybridCitationLinks,
  gamingHybridCitationTargets, projectGamingHybridSuppliedGuides, projectGamingGuideOutcome, gamingGuideSearchHint } from '@shared/gaming/gamingHybridPolicyCore.js';
import { assessGamingClearEvidence, gamingSourceSupportSettled, type GamingRequestCoverageAssessment } from '@shared/gaming/gamingClearEvidence.js';
import { assessGamingClaimCorroboration } from '@shared/gaming/gamingClaimCorroboration.js';
import { GAMING_PRESENTED_ANSWER, GAMING_UNSTATED_PARTS, hasBoundGamingPresentedAnswer,
  type GamingPresentedAnswerCarrier, type GamingUnstatedPartsCarrier } from '@shared/gaming/gamingPresentedAnswerBinding.js';
import { gamingClearHash } from '@shared/gaming/gamingClearPolicy.js';
import { namedVersions } from '@shared/evidence/semanticFigures.js';
import { gamingEvidenceValidationMode, hasCurrentGamingJudgment, hasCurrentGamingReading } from './gamingEvidenceJudge.js';
import { gamingComparedReleaseNotes, gamingJudgeSpanChoices } from '@shared/gaming/gamingJudgeEvidence.js';
import { gamingClaimSupportPending, gamingGameplayEvidenceMissing, gamingRequestNamesNothing, gamingSemanticLaneEligible, gamingSemanticLaneServes, gamingUnansweredPartLabels } from '@shared/gaming/gamingSemanticLane.js';
import { gamingSourceAuthorityGameKeys } from '@shared/gaming/gamingSourceAuthority.js';
import { DEFAULT_GAMING_STAGE_TIMEOUT_MS, DEFAULT_GAMING_GUIDE_STAGE_TIMEOUT_MS,
  GAMING_GENERATION_FINAL_STAGE_RESERVE_MS,
  GAMING_GENERATION_TERMINAL_HEADROOM_MS, GAMING_RUNTIME_BUDGET_SAFETY_BUFFER_MS } from '@shared/gaming/gamingGenerationBudgetCore.js';
import { readGamingSourceAuthoritySnapshot } from '@core/db/repositories/gamingSourceRepository.js';
import { resolveGamingFreshnessDisposition, selectGamingAdvisoryGameplayEvidence, isGamingAdvisoryCurrentnessOperation,
  gamingAnswerClaimsVerifiedCurrentness, gamingComparedNotesNotice, gamingGuideScopeNotice, gamingHistoricalGuideNotice, gamingReleaseName, gamingSourceScopedEvidenceEligible, gamingSourceScopedGuideNotice } from '@shared/gaming/gamingFreshnessDisposition.js';
import { buildStoredGamingKnowledgeContext, type GamingSourceGatewayContext } from './gamingSourceIngestion.js';
import { formatStoredGamingEvidence, type GamingStoredKnowledgeContext } from './gamingStoredKnowledge.js';
import type { runGameplayPipeline, GamingPipelineInput } from './gamingPipeline.js';
import { filterGamingDocumentInstructionLine } from './gamingDocumentExtraction.js';
import { createGamingPatchSelection } from './gamingPatchSelection.js';
import { createGamingGameplaySelection, requiresGamingBoundExecution, requiresGamingGameplaySelection } from './gamingGameplaySelection.js';
import { extractExplicitGamingVersions } from './gamingVersion.js';
import { assessGamingAnswerCoverage, checkGamingConversationalAnswerIntegrity, createGamingPatchClaimReview,
  gamingAnswerQualifications, gamingQuestionRequestsCitations, gamingUnquotedText, hasGamingAnswerClaimCoverage, isGamingBroadOverview,
  requiresGamingEvidenceClaims, gamingClaimsBeyondEvidence,
  type GamingAnswerRequirementDecision } from './gamingAnswerIntegrity.js';
import { getGamingReadingContextMaxChars, getGamingWebContextMaxChars, getGamingConfiguredStageTimeoutMs, getGamingExecutionBudget } from './gamingConfig.js';
import { buildGamingDiscoveryQueries, discoverGamingSources, sanitizeGamingDiscoveryCandidateUrl } from './gamingSourceDiscovery.js';
import { evaluateGamingHybridCandidates, createApprovedGamingHybridIngestion, selectGamingHybridEvidence,
  selectGamingHybridSemanticEvidence, selectGamingHybridAcceptedEvidence, assertGamingHybridEvidenceMembership, hasGamingFetchProvenance, type GamingHybridAcceptedCandidate,
  type GamingHybridRetainedCandidate, gamingHybridAuthorityBindings, assertGamingHybridAuthorityCurrent,
  gamingHybridAdmittedSourceIdentity, type GamingHybridAuthorityBinding } from './gamingHybridCandidates.js';

export interface GamingHybridCallContext extends GamingSourceGatewayContext { signal?: AbortSignal; canStore?: boolean; canAutoStore?: boolean }
export interface GamingHybridResult { status: number; body: GamingHybridResponse }
type Operation = { hash: string; promise: Promise<GamingHybridResult>; retryable?: boolean; generationTimedOutWithEvidence?: boolean };
type DiscoveryType = 'gameplay_evidence' | 'currentness_verification';
type CandidateSubmission = { key: string; knowledge: GamingStoredKnowledgeContext;
  decisions: GamingHybridResponse['candidates']; freshness: GamingFreshnessEvidence[]; currentnessFailureBlocksAdvisory?: boolean };
interface CurrentVerification {
  artifactHash: string;
  indexHash: string;
  canonicalUrl?: string;
  evidence: GamingFreshnessEvidence;
  snippet: string;
  workflowId?: string;
  actorScopeHash?: string;
  contextHash?: string;
  policyVersion?: string;
  bindingHash?: string;
}
type Workflow = {
  id: string; actor: string; createdAt: number; input: GamingHybridQuery; pipeline: GamingPipelineInput;
  researchInterpretation?: ReturnType<typeof gamingResearchInterpretation>;
  revision: number; closed?: boolean; activeOperationKey?: string;
  acquisitionWorkMs: number; submittedUrls: Set<string>; attemptedAcquisitionUrls: Set<string>;
  backendAcquisitionAllowanceMs?: number;
  round: number; currentnessRound: number; accepted: GamingHybridAcceptedCandidate[]; operations: Map<string, Operation>;
  retained?: GamingHybridRetainedCandidate[];
  pendingDiscovery?: DiscoveryType;
  budgetKey: string;
  last?: GamingHybridResponse;
  knowledge?: GamingStoredKnowledgeContext;
  /** Advisory terms used when the stored records were selected. */
  storedSemanticTerms?: readonly string[];
  candidateOperationKey?: string;
  candidateSubmission?: CandidateSubmission;
  candidateDecisions?: NonNullable<GamingHybridResponse['candidates']>;
  currentnessOperationKey?: string;
  currentnessSubmission?: CandidateSubmission;
  answer?: GamingHybridResponse['answer'];
  authorityBindings?: GamingHybridAuthorityBinding[];
  answerKnowledge?: GamingStoredKnowledgeContext;
  authorityInvalid?: boolean;
  /** Earliest expiry of the actual applicability proof, not the workflow creation time. */
  evidenceExpiresAt?: number;
};
const hash = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('hex');

/** Forward only the tentative reading. Source URLs and evidence policy are handled separately. */
function gamingResearchInterpretation(hints?: GamingSemanticAssistance) {
  if (hints?.version !== 'gaming-semantic-v2') return hints?.interpretation && redactString(hints.interpretation);
  const clean = (value: string) => filterGamingDocumentInstructionLine(redactString(value));
  const interpretation = hints.interpretation && clean(hints.interpretation);
  const topic = hints.topic && clean(hints.topic);
  const evidenceRequirements = hints.evidenceRequirements?.map(clean).filter(Boolean);
  if (!interpretation && !topic && !evidenceRequirements?.length) return undefined;
  return { ...(interpretation ? { interpretation } : {}), ...(topic ? { topic } : {}),
    ...(evidenceRequirements?.length ? { evidenceRequirements } : {}) };
}

/** Whether every answer to this request rests on a reading of its evidence. Each passage then needs an intact witness. */
/** A scope label of a page as a server notice may repeat it: its names where all of them are known ones, otherwise only that there is one. */
const reportedScope = (kind: 'platform' | 'region', values: readonly string[]): string =>
  values.every(value => isGamingScopeName(kind, value)) ? kind + ' scope ' + JSON.stringify(values.slice(0, 2)) : 'a ' + kind + ' scope of its own';
/** The version in a page's version label. The rest of the label is page text. */
const reportedVersion = (value?: string): string | undefined => value === undefined ? undefined : namedVersions('version ' + value)[0];

const readsGamingEvidence = (input: GamingPipelineInput): boolean => gamingEvidenceValidationMode() !== 'legacy' && gamingSemanticLaneServes(input);

/** Admit optional acquisition only with a full intake allowance, an ordinary
 * stage window for reasoning, downstream reserves and existing outer headroom.
 * This is a conservative admission target, not a new reasoning cap or deadline. */
function backendGenerationReserveMs(mode: GamingHybridQuery['mode']): number | undefined {
  const configuredStageMs = getGamingConfiguredStageTimeoutMs(mode);
  const intakeMs = configuredStageMs ?? (mode === 'guide' ? DEFAULT_GAMING_GUIDE_STAGE_TIMEOUT_MS : DEFAULT_GAMING_STAGE_TIMEOUT_MS);
  const reasoningMs = Math.min(configuredStageMs ?? DEFAULT_GAMING_STAGE_TIMEOUT_MS, DEFAULT_GAMING_STAGE_TIMEOUT_MS);
  const pipelineMs = intakeMs + reasoningMs + GAMING_GENERATION_FINAL_STAGE_RESERVE_MS
    + GAMING_GENERATION_TERMINAL_HEADROOM_MS + GAMING_RUNTIME_BUDGET_SAFETY_BUFFER_MS;
  const execution = getGamingExecutionBudget(mode, null);
  if (execution.pipelineTimeoutMs < pipelineMs) return undefined;
  return pipelineMs + execution.outerHeadroomMs;
}
/** Account for the admitted acquisition URL, so tracking aliases cannot spend recovery on the same source. */
function candidateSubmissionUrl(value: string): string {
  const admission = sanitizeGamingDiscoveryCandidateUrl(value);
  // Rejected input keeps its original identity and must still reach normal candidate rejection.
  return normalizeGamingHybridCandidateUrl(!admission.rejected && admission.url ? admission.url : value);
}
const normalizedBudgetValue = (value: unknown): unknown => typeof value === 'string'
  ? value.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase()
  : Array.isArray(value) ? value.map(normalizedBudgetValue) : value;
function gamingRequestRefersToSpecificSource(question: string, semantic: boolean, read: boolean): boolean {
  // "The heat source" is no source of the answer, and what the player reads in the game ("where do I read that article") is
  // no instruction to read it.
  if (read) question = question.replace(/\b(?!(?:the|that|this|official|original|\p{L}+ed)\s)[\p{L}\d'-]+\s+sources?\b/giu, ' ')
    .replace(/\b((?:where|when|how|why|who|what|which)\b[^.!?\n]{0,40}\b(?:i|we)\s+)(?:use|check|read|consult|review|explain)\b/giu, '$1');
  // Without semantic context an attribution may just describe another
  // player's setup. Keep ordinary platform and region clarifications intact.
  return semantic && /\b(?:according\s+to|based\s+on)\s+(?:the|that|this)\s+(?:[\p{L}\d'-]+\s+){0,4}(?:guide|walkthrough|wiki|article|source|documentation)\b/iu.test(question)
    || /\b(?:use|check|read|consult|summari[sz]e|review|explain|analy[sz]e)\s+(?:that|this)\s+(?:pasted\s+)?(?:guide|walkthrough|wiki|article|source|documentation)\b/iu.test(question);
}

/**
 * The versions that a question asks about. What the player last played is context, and so is a version in a sentence that
 * only tells about the player where another one is asked about. A decimal in brackets is a version only after the name of
 * the game or a release word. Where the question asks about several, the reading compares them and none is the requested one.
 */
function gamingAskedVersions(request: { game: string; prompt: string }): string[] {
  const registered = resolveGamingRegistryGame(request.game);
  const names = [request.game, ...(registered ? [registered.name, ...registered.aliases] : [])].map(gamingRegistryLiteralPattern).join('|');
  const named = new RegExp(`(?:${names}|\\b(?:patch|version|update|release|hotfix|build))\\s*$`, 'iu');
  const prompt = request.prompt.replace(/\(\s*\d{1,3}(?:\.\d{1,3}){1,2}\s*\)/gu, (decimal, at: number) => named.test(request.prompt.slice(0, at)) || /(?:^|[?!.])\s*$/u.test(request.prompt.slice(0, at)) ? decimal : ' ');
  const opening = '^\\s*(?:(?:and|but|so|well|because|since|when|before|after|while|although|though)\\s+)*';
  const tells = new RegExp(opening + '(?:i|we|my|our)\\b', 'iu');
  const lastPlayed = new RegExp(opening + '(?:i|we)\\s+last\\s+(?:played|tried|finished|stopped|left)\\b', 'iu');
  // A comma ends such a sentence too: "I last played in 1.2, where is the smith in 1.4?"
  const sentences = prompt.split(/(?<=[!?;\n]|\.(?!\d))/u).flatMap(sentence => tells.test(sentence) ? sentence.split(/(?<=,)/u) : [sentence]).filter(sentence => sentence.trim());
  const versions = (parts: string[]) => extractExplicitGamingVersions({ ...request, prompt: parts.join(' ') });
  const all = versions(sentences.length > 1 ? sentences.filter(sentence => !lastPlayed.test(sentence)) : sentences);
  if (all.length < 2) return all;
  const questions = sentences.filter(sentence => /\?\s*$/u.test(sentence));
  const asked = versions(questions.length ? questions : sentences.filter(sentence => !tells.test(sentence)));
  if (asked.length) return asked;
  // Nobody asks about another version than the one the player says they play.
  const own = versions(sentences.filter(sentence => new RegExp(opening + "(?:i|we)(?:(?:\\s+am|\\s+are|['’]m|['’]re)\\s+(?:(?:still|currently)\\s+)?(?:on|playing)|\\s+(?:(?:still|currently)\\s+)?(?:play|own|have|use|run))\\b", 'iu').test(sentence)));
  return own.length === 1 ? own : all;
}

/** A guide handoff does not establish which gameplay question the player wants answered. Where a reading sees the question, a
 * label that describes something ("Beating Margit without summons") is the player's own wording. A single name is not, and
 * neither is one that points to the page ("Ventures Guide", "guides.example.org", "click here"). */
function gamingGuideHandoffNeedsQuestion(question: string, game: string, read: boolean): boolean {
  const wording = gamingHybridCitationLinks(question).reverse().reduce((text, { start, end }) => {
    const markup = question.slice(start, end);
    const label = /^\[([^\r\n]+?)\]\(/u.exec(markup)?.[1];
    // Keep actual gameplay questions, even when the player places one in a link label.
    const asksQuestion = label && (/\?/u.test(label)
      || /^\s*(?:(?:please\s+)?(?:how|what|where|which|why|when|who|do|does|did|is|are|can|could|should|would|tell|explain|describe|show|list|find|complete|defeat|start|help)|i\s+(?:want|need)\s+to\s+know)\b/iu.test(label)
      || read && /\S\s+\S/u.test(label) && !/\b(?:guide|walkthrough|wiki|article|source|link|page|site|website|here|this)\b|[\p{L}\d]\.\p{L}/iu.test(label)
        && !gamingRequestTopicOpen({ prompt: label, game, mode: 'guide' }));
    return text.slice(0, start) + (label ? ` ${asksQuestion ? label : 'this guide'} ` : ' ') + text.slice(end);
  }, question).trim();
  return /^[\s.!?:()]*$/u.test(wording)
    || /^here(?:['’]s| is)[\s.!?:()]*$/iu.test(wording)
    || /^(?:(?:(?:what if i|can i|could i)\s+(?:present|provide|share|send|paste)|(?:please\s+)?(?:use|check|read|consult|review)|here(?:['’]s| is)|what about|how about)\s+(?:(?:a|the|this|that|my|another)\s+)?|(?:the|this|that|my)\s+)(?:guide|walkthrough|article|source|link)[\s.!?:()]*$/iu.test(wording);
}

function gamingGameDeclarationExcluded(prefix: string, read: boolean): boolean {
  // "The same way as in the game Elden Ring" compares with that game and does not ask about it.
  if (read && /\b(?:as|than|like|unlike)\s*$/iu.test(prefix)) return true;
  // Earlier exclusions cannot reach a new clause.
  const clause = prefix.split(/[!?;\n]|\.(?=\s|$)|\b(?:but|however)\b|\b(?:and|or|because|so)\s+(?=(?:i\s+(?:want|need|mean|am\s+asking)|how|what|where|when|why|which|who)\b)/iu)
    .at(-1)?.trim() ?? '';
  if (/\b(?:not|never|rather than|instead of|except|excluding)$/iu.test(clause)) return true;
  const denied = /^(?:(?:i(?:['’]m|\s+am)?|(?:this|that|my question|the question)\s+is)\s+)?(?:not|never|do\s+not|don['’]t)\s+(?:(?:actually|really)\s+)?(.+)$/iu.exec(clause)?.[1];
  if (!denied) return false;
  if (/^(?:ask(?:ing)?|mean(?:ing)?|refer(?:ring)?|talk(?:ing)?|interested|about)\b/iu.test(denied)) return true;
  // A denied request for information scopes the question. A denied action or
  // outcome ("want to die", "need to craft armor") still uses the stated game.
  return /^(?:want|need)(?:ing)?\s+(?:to\s+(?:discuss|talk\s+about|(?:ask|hear|know|learn|read)\s+(?:about|how|what|where|when|whether|which|who|why))|(?:(?:an?|any|more|some|the)\s+)?(?:advice|answers?|details?|explanations?|guidance|guides?|help|information|tips?))\b/iu.test(denied);
}

function gamingRequestNeedsSources(question: string): boolean {
  return gamingRequestFraming(question).research || gamingQuestionRequestsCitations(question)
    || /\b(?:according\s+to|based\s+on|using|check|read|consult|summari[sz]e|look\s+up)\s+(?:(?:this|that|the|a|an|official|online)\s+){0,4}(?:guide|walkthrough|wiki|article|source|documentation|patch\s+notes)\b/iu.test(question)
    || /\b(?:find|locate|link(?:\s+(?:me\s+)?to)?|point\s+me\s+to|search\s+for|recommend|is\s+there)\s+(?:(?:me|us|a|an|the|actual|reputable|written|official|online|good|video|gaming)\s+){0,6}(?:guides?|walkthroughs?|wiki|sources?|articles?|patch\s+notes)\b(?!\s+(?:of|npc|character)\b)/iu.test(question)
    || /(?:^|[.!?,;\n])\s*(?:please\s+)?(?:(?:can|could|would)\s+you\s+)?find\s+(?:(?:me|us)\s+)?an?\s+(?:[\p{L}\p{N}'’-]+\s+){1,7}(?:guide|walkthrough)\b(?=\s*(?:[.!?,;]|$)|\s+(?:for|to|on|about|explaining)\b)/iu.test(question)
    || /(?:^|[.!?;,\n]|\b(?:and|then)\s+(?=please\b|(?:can|could|would|will)\s+you\b))\s*(?:(?:and|then|also)\s+)?(?:please\s+)?(?:(?:can|could|would|will)\s+you\s+)?(?:please\s+)?search\s+(?:the\s+)?(?:web|internet)\b(?!\s+of\b)/iu.test(question)
    || /\b(?:can\s+you|please)\s+(?:look\s+(?:it|that|this)\s+up|verify\s+(?:this|that|it))\b/iu.test(question);
}

function queryBudgetKey(actor: string, input: GamingHybridQuery, conversation?: GamingPipelineInput['conversation'],
  contextSource?: string): string {
  const edition = input.contractVersion === GAMING_HYBRID_V2_CONTRACT_VERSION ? resolveGamingRequestEdition(input) : undefined;
  // Equivalent v2 request interpretations share acquisition limits. Keep the
  // actual query input untouched so operation idempotency remains payload-bound.
  const budgetInput = input.contractVersion === GAMING_HYBRID_V2_CONTRACT_VERSION ? { ...input,
    ...(edition ? { edition } : {}), ...(input.platform ? { platform: normalizeGamingPlatformIdentity(input.platform) } : {}) } : input;
  // Frontend wording must not renew a research acquisition allowance. The
  // interpretation only affects conversational answer reuse.
  return hash([actor, ...(conversation ? [conversation] : []), ...(contextSource ? [contextSource] : []), Object.entries(budgetInput).filter(([key]) => !['idempotencyKey', 'storagePolicy', 'version', 'semanticAssistance',
    'answerDepth', 'spoilerTolerance', 'mode'].includes(key))
    .sort(([left], [right]) => left.localeCompare(right)).map(([key, value]) => [key, normalizedBudgetValue(value)])]);
}

/** Dependency seams replace only external effects in deterministic integration tests. */
export interface GamingHybridDependencies {
  retrieve: typeof buildStoredGamingKnowledgeContext;
  evaluateCandidates: typeof evaluateGamingHybridCandidates;
  ingest: typeof createApprovedGamingHybridIngestion;
  generate: typeof runGameplayPipeline;
  /** In-process isolated validation only. This cannot approve or replace a rejected answer. */
  onCoverageRejected?: (decisions: GamingAnswerRequirementDecision[]) => void;
  discover: typeof discoverGamingSources;
  now: () => number;
}

export function createGamingHybridWorkflow(overrides: Partial<GamingHybridDependencies> = {}) {
  const deps: GamingHybridDependencies = { retrieve: buildStoredGamingKnowledgeContext, evaluateCandidates: evaluateGamingHybridCandidates,
    ingest: createApprovedGamingHybridIngestion,
    generate: async (input, evidence) => (await import('./gamingPipeline.js')).runGameplayPipeline(input, evidence),
    discover: discoverGamingSources, now: Date.now, ...overrides };
  // Transient request context only. Jobs/revisions remain in the existing durable pipeline.
  // A restart or another replica misses safely; it never grants additional artifact access.
  const workflows = new Map<string, Workflow>();
  // A later stored read can refresh the workflow's proof, but cannot renew
  // an older candidate response that lacks the ended-period qualification.
  const historicalNoticeDeadlines = new WeakMap<NonNullable<GamingHybridResponse['answer']>, number>();
  const queries = new Map<string, { workflowId: string; operation: Operation }>();
  const budgets = new Map<string, string>();
  const rates = new Map<string, { start: number; count: number }>();
  const expiredQueries = new Map<string, number>();
  function prune() {
    for (const [id, workflow] of workflows) {
      const freshnessClass = classifyGamingQuestionFreshness(workflow.pipeline);
      const ttl = Math.min(LIMITS.workflowTtlMs, GAMING_FRESHNESS_DEFAULTS[freshnessClass]);
      if (deps.now() - workflow.createdAt >= ttl) {
        if (workflow.input.contractVersion === GAMING_HYBRID_V2_CONTRACT_VERSION) {
          for (const [key, entry] of queries) if (entry.workflowId === id && expiredQueries.size < LIMITS.workflows)
            expiredQueries.set(key, deps.now() + LIMITS.workflowTtlMs);
        }
        workflows.delete(id);
      }
    }
    for (const [id, query] of queries) if (!workflows.has(query.workflowId)) queries.delete(id);
    for (const [key, id] of budgets) if (!workflows.has(id)) budgets.delete(key);
    for (const [key, expiresAt] of expiredQueries) if (deps.now() >= expiresAt) expiredQueries.delete(key);
    for (const [id, rate] of rates) if (deps.now() - rate.start >= LIMITS.rateWindowMs) rates.delete(id);
  }
  function base(context: GamingHybridCallContext, workflow?: Workflow, requestedContractVersion?: GamingHybridQuery['contractVersion']): GamingHybridResponse {
    const contractVersion = workflow?.input.contractVersion ?? requestedContractVersion ?? GAMING_HYBRID_CONTRACT_VERSION;
    const v2 = contractVersion === GAMING_HYBRID_V2_CONTRACT_VERSION;
    return { contractVersion,
      ...(v2 ? { revision: workflow?.revision ?? 0, selectedCandidateIds: [], selectedEvidenceIds: [],
        coverageSatisfied: false, missingCoverage: [], gapAssessmentStatus: 'not_assessed' as const, requirementSupport: [] } : {}), requestId: context.requestId ?? randomUUID(),
      ...(workflow ? { workflowId: workflow.id } : {}), state: 'temporarily_unavailable', nextAction: 'retry_later',
      reason: 'SERVICE_UNAVAILABLE', sourceKnown: false, evidenceSelected: false, freshnessStatus: 'unverified' };
  }
  function failure(context: GamingHybridCallContext, reason: string, status: number, workflow?: Workflow, requestedContractVersion?: GamingHybridQuery['contractVersion']): GamingHybridResult {
    const body: GamingHybridResponse = { ...base(context, workflow, requestedContractVersion), reason, nextAction: status >= 500 || status === 429 ? 'retry_later' : 'stop' };
    const correlations = createGamingSourceEvaluation({ submittedIndex: 0, requestId: body.requestId,
      traceId: context.traceId, workflowId: workflow?.id });
    logger.info('gaming.hybrid.validation_failure', { requestId: correlations.requestId, traceId: correlations.traceId,
      workflowId: correlations.workflowId, contractVersion: GAMING_SOURCE_EVALUATION_VERSION,
      ruleVersion: GAMING_SOURCE_EVALUATION_RULE_VERSION, registryVersion: GAMING_GAME_REGISTRY.version,
      registryRevision: GAMING_GAME_REGISTRY.revision, revision: workflow?.revision, state: body.state,
      nextAction: body.nextAction, reasonCode: /^[A-Z][A-Z0-9_]{0,79}$/u.test(reason) ? reason : 'SERVICE_UNAVAILABLE',
      terminal: body.nextAction === 'stop', generationReady: false, recoveryGranted: false });
    return { status, body: { ...body, ...projectGamingGuideOutcome(body) } };
  }
  function clarifyNewQuery(context: GamingHybridCallContext, contractVersion: GamingHybridQuery['contractVersion'],
    reason: string, clarification: string): GamingHybridResult {
    const body: GamingHybridResponse = { ...base(context, undefined, contractVersion),
      state: 'clarification_required', nextAction: 'clarify', reason, clarification };
    return { status: 200, body: { ...body, ...projectGamingGuideOutcome(body) } };
  }
  function storedIndexVerification(source: GamingStoredKnowledgeContext['sources'][number], workflow: Workflow): CurrentVerification | undefined {
    const verification = source.freshnessMetadata?.currentVerification as CurrentVerification | undefined;
    const input = workflow.input;
    const originContextHash = verification && hash([workflow.actor, verification.workflowId, input.game,
      input.edition, input.platform, input.region, input.requestedVersion, GAMING_HYBRID_CONTRACT_VERSION]);
    return verification && source.approvedContentHash === verification.artifactHash
      && typeof verification.workflowId === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u.test(verification.workflowId)
      && verification.actorScopeHash === workflow.actor && verification.contextHash === originContextHash
      && verification.policyVersion === GAMING_HYBRID_CONTRACT_VERSION
      && verification.bindingHash === gamingClearHash({ ...verification, bindingHash: undefined })
      && /^[a-f0-9]{64}$/u.test(verification.indexHash) && verification.snippet?.length <= 600
      && verification.evidence?.currentness === 'current_index'
      && (!verification.evidence.currentnessMetadata
        || verification.evidence.currentnessMetadata.adapterVersion === GAMING_CURRENTNESS_ADAPTER_VERSION)
      && assessGamingSourcePolicy(verification.evidence.url, input.game).ruleId === verification.evidence.ruleId ? verification : undefined;
  }
  /** Stored records that a model will read are retrieved whole, like the records of a submitted page. */
  const storedReading = (workflow: Workflow) => workflow.input.contractVersion === GAMING_HYBRID_V2_CONTRACT_VERSION
    && readsGamingEvidence(workflow.pipeline) ? { semanticEvidence: true } : {};
  async function loadStoredKnowledge(context: GamingHybridCallContext, workflow: Workflow) {
    const pipeline = workflow.pipeline;
    const knowledge = await deps.retrieve({ ...pipeline, game: workflow.input.game,
      failOnUnavailable: true, hybridRetrieval: true, signal: context.signal, ...storedReading(workflow) });
    workflow.storedSemanticTerms = pipeline.semanticTerms;
    workflow.knowledge = knowledge;
    return knowledge;
  }
  async function validateAuthority(context: GamingHybridCallContext, workflow: Workflow, knowledge?: GamingStoredKnowledgeContext): Promise<void> {
    const deadline = AbortSignal.timeout(1_000);
    const signal = context.signal ? AbortSignal.any([context.signal, deadline]) : deadline;
    let rejectAbort!: () => void;
    const aborted = new Promise<never>((_resolve, reject) => {
      rejectAbort = () => reject(signal.reason);
      if (signal.aborted) rejectAbort(); else signal.addEventListener('abort', rejectAbort, { once: true });
    });
    const check = async () => {
      const liveIds = new Set(knowledge?.sources.filter(source => source.origin === 'live').map(source => source.sourceId));
      await assertGamingHybridAuthorityCurrent((workflow.authorityBindings ?? []).filter(binding => liveIds.has(binding.candidateId)), signal);
      const storedIds = new Set(knowledge?.sources.filter(source => source.origin !== 'live').map(source => source.sourceId));
      if (storedIds.size) {
        // A clarification may rerank near-duplicates. Recheck the original
        // selection with fresh authority and the current applicability scope.
        const current = await deps.retrieve({ ...workflow.pipeline, semanticTerms: workflow.storedSemanticTerms, game: workflow.input.game,
          failOnUnavailable: true, hybridRetrieval: true, signal, ...storedReading(workflow) });
        const references = (knowledge?.evidence ?? []).filter(chunk => storedIds.has(chunk.sourceId));
        if (!references.length) throw new Error('Stored evidence has no record identity.');
        for (const chunk of references) {
          if ((current.evidence ?? []).some(record => record.sourceId === chunk.sourceId && record.revisionId === chunk.revisionId
            && record.recordId === chunk.recordId && record.publicUrl === chunk.publicUrl && record.text === chunk.text
            // The room of a later selection decides how much text around a record is shown with it. Any of its witnesses proves it.
            && (record.judgeSpan ? gamingJudgeSpanChoices(record.judgeSpan) : [record.judgeSpan]).some(span =>
              gamingClearHash([record.evidenceUnits, span]) === gamingClearHash([chunk.evidenceUnits, chunk.judgeSpan])))) continue;
          // An applicability-only index record is reconstructed from a still-bound
          // stored guide attestation. It is not an independently stored gameplay row.
          const verification = current.sources.map(source => storedIndexVerification(source, workflow))
            .find(proof => proof && proof.evidence.id === chunk.sourceId
              && proof.evidence.url === chunk.publicUrl && proof.indexHash === chunk.revisionId
              && chunk.recordId === `${chunk.sourceId}:verification` && proof.snippet === chunk.text);
          if (!verification?.canonicalUrl) throw new Error('Stored evidence no longer matches its source.');
          const gameKeys = gamingSourceAuthorityGameKeys(workflow.input.game, workflow.pipeline.edition);
          const authority = await readGamingSourceAuthoritySnapshot({ gameKey: gameKeys[0], gameKeys,
            canonicalUrl: verification.canonicalUrl }, { signal, queryTimeoutMs: 1_000 });
          // Historical index proof cannot clear any independently observed hold.
          if (authority.status === 'available' && authority.requiresReassessment) throw new Error('Stored index needs reacquisition.');
        }
      }
      signal.throwIfAborted();
    };
    try { await Promise.race([check(), aborted]); }
    catch (error) {
      context.signal?.throwIfAborted();
      throw Object.assign(new Error('Source authority must be revalidated.', { cause: error }), { code: 'EVIDENCE_REVALIDATION_REQUIRED' });
    } finally { signal.removeEventListener('abort', rejectAbort); }
  }
  async function currentResponse(context: GamingHybridCallContext, workflow: Workflow, result: GamingHybridResult): Promise<GamingHybridResult> {
    if (workflow.authorityInvalid) return failure(context, 'EVIDENCE_REVALIDATION_REQUIRED', 409, workflow);
    if (!workflow.pipeline.conversation && (result.body.answer || result.body.evidenceSelected)) {
      try { await validateAuthority(context, workflow, workflow.answerKnowledge ?? workflow.knowledge); }
      catch {
        workflow.authorityInvalid = true; workflow.answer = undefined; workflow.closed = true; workflow.pendingDiscovery = undefined;
        const invalid = failure(context, context.signal?.aborted ? 'REQUEST_CANCELLED' : 'EVIDENCE_REVALIDATION_REQUIRED', 409, workflow);
        workflow.last = invalid.body;
        return invalid;
      }
    }
    const noticeDeadline = result.body.answer && historicalNoticeDeadlines.get(result.body.answer);
    if (result.body.answer && deps.now() >= Math.min(workflow.evidenceExpiresAt ?? Infinity, noticeDeadline ?? Infinity)) {
      if (workflow.answer === result.body.answer) workflow.answer = undefined;
      const expired = failure(context, 'EVIDENCE_REVALIDATION_REQUIRED', 409, workflow);
      expired.body.sourceKnown = result.body.sourceKnown;
      return expired;
    }
    const outcome = projectGamingGuideOutcome(result.body);
    const correlations = createGamingSourceEvaluation({ submittedIndex: 0, requestId: context.requestId,
      traceId: context.traceId, workflowId: workflow.id });
    logger.info('gaming.hybrid.validation_outcome', { requestId: correlations.requestId, traceId: correlations.traceId,
      workflowId: correlations.workflowId, contractVersion: GAMING_SOURCE_EVALUATION_VERSION,
      ruleVersion: GAMING_SOURCE_EVALUATION_RULE_VERSION, registryVersion: GAMING_GAME_REGISTRY.version,
      registryRevision: GAMING_GAME_REGISTRY.revision, protocolVersion: workflow.input.contractVersion,
      revision: workflow.revision, state: result.body.state, nextAction: result.body.nextAction,
      reasonCode: /^[A-Z][A-Z0-9_]{0,79}$/u.test(result.body.reason ?? '') ? result.body.reason : undefined,
      terminal: ['answer', 'stop'].includes(result.body.nextAction), generationReady: result.body.state === 'answer_ready',
      selectedEvidenceCount: Math.min(2048, result.body.selectedEvidenceIds?.length ?? 0),
      recoveryGranted: result.body.nextAction === 'search' && result.body.discovery?.continuationRequired === true });
    return { ...result, body: { ...result.body, ...outcome, ...(outcome.frontendOutcome === 'need_new_source'
      && result.body.discovery?.searchQueries.length ? { searchHint: result.body.nextAction === 'verify_currentness'
        || workflow.input.edition || workflow.input.platform || workflow.input.requestedVersion
        ? result.body.discovery.searchQueries[0] : gamingGuideSearchHint({ ...workflow.input, game: redactString(workflow.input.game) }) } : {}) } };
  }
  function admit(context: GamingHybridCallContext, requestedContractVersion?: GamingHybridQuery['contractVersion']): GamingHybridResult | undefined {
    prune();
    if (!context.actorKey) return failure(context, 'AUTHENTICATION_REQUIRED', 401, undefined, requestedContractVersion);
    const actor = hash(context.actorKey);
    const rate = rates.get(actor);
    if (rate && rate.count >= LIMITS.operationsPerActor) return failure(context, 'SUBMISSION_LIMIT_REACHED', 429, undefined, requestedContractVersion);
    if (!rate && rates.size >= LIMITS.workflows) return failure(context, 'SERVICE_CAPACITY_REACHED', 503, undefined, requestedContractVersion);
    rates.set(actor, { start: rate?.start ?? deps.now(), count: (rate?.count ?? 0) + 1 });
  }
  function own(id: string, context: GamingHybridCallContext): Workflow | undefined {
    const workflow = workflows.get(id);
    return workflow?.actor === hash(context.actorKey) ? workflow : undefined;
  }
  async function protect(context: GamingHybridCallContext, workflow: Workflow, work: () => Promise<GamingHybridResult>): Promise<GamingHybridResult> {
    try {
      context.signal?.throwIfAborted();
      const outcome = await work();
      if (workflow.input.contractVersion === GAMING_HYBRID_V2_CONTRACT_VERSION) context.signal?.throwIfAborted();
      const freshnessClass = classifyGamingQuestionFreshness(workflow.pipeline);
      const expired = deps.now() - workflow.createdAt >= Math.min(LIMITS.workflowTtlMs, GAMING_FRESHNESS_DEFAULTS[freshnessClass]);
      const result = await currentResponse(context, workflow, expired && workflow.input.contractVersion === GAMING_HYBRID_V2_CONTRACT_VERSION
        ? failure(context, 'WORKFLOW_EXPIRED', 409, workflow) : outcome);
      if (workflow.input.contractVersion === GAMING_HYBRID_V2_CONTRACT_VERSION) {
        result.body.revision = workflow.revision;
        if (['answer', 'stop'].includes(result.body.nextAction)) workflow.closed = true;
      }
      workflow.last = result.body;
      if (result.body.answer) workflow.answer = result.body.answer;
      logger.info('gaming.hybrid.handoff', { requestId: result.body.requestId, workflowId: workflow.id,
        state: result.body.state, nextAction: result.body.nextAction, pendingDiscovery: workflow.pendingDiscovery,
        reason: result.body.reason, freshnessStatus: result.body.freshnessStatus,
        sourceKnown: result.body.sourceKnown, evidenceSelected: result.body.evidenceSelected, round: workflow.round,
        currentnessRound: workflow.currentnessRound, candidateCount: workflow.accepted.length,
        protocolVersion: workflow.input.contractVersion, revision: workflow.revision,
        selectedCandidateCount: result.body.selectedCandidateIds?.length, selectedEvidenceCount: result.body.selectedEvidenceIds?.length,
        coverageSatisfied: result.body.coverageSatisfied, recoveryRemaining: result.body.discovery?.recoveryRemaining,
        outcome: result.body.nextAction,
        acquisitionWorkMs: workflow.acquisitionWorkMs, submittedCandidateUrlCount: workflow.submittedUrls.size,
        elapsedMs: Math.max(0, deps.now() - workflow.createdAt) });
      return result;
    } catch (error) {
      if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'EVIDENCE_REVALIDATION_REQUIRED') {
        workflow.authorityInvalid = true; workflow.answer = undefined; workflow.closed = true; workflow.pendingDiscovery = undefined;
        const invalid = failure(context, 'EVIDENCE_REVALIDATION_REQUIRED', 409, workflow);
        workflow.last = invalid.body; return invalid;
      }
      if (workflow.input.contractVersion === GAMING_HYBRID_V2_CONTRACT_VERSION && context.signal?.aborted) {
        workflow.closed = true; workflow.pendingDiscovery = undefined;
        const cancelled = failure(context, 'REQUEST_CANCELLED', 409, workflow);
        workflow.last = cancelled.body;
        return cancelled;
      }
      if (workflow.input.contractVersion === GAMING_HYBRID_V2_CONTRACT_VERSION
        && typeof error === 'object' && error !== null && 'code' in error && error.code === 'EVIDENCE_MEMBERSHIP_INVALID') {
        workflow.closed = true; workflow.pendingDiscovery = undefined;
        const invalid = failure(context, 'EVIDENCE_MEMBERSHIP_INVALID', 409, workflow);
        workflow.last = invalid.body; return invalid;
      }
      // Deliberately no raw exception, question, URL, document, or model reasoning.
      const failed = failure(context, 'SERVICE_UNAVAILABLE', 503, workflow);
      if (workflow.answer) failed.body.answer = workflow.answer;
      return currentResponse(context, workflow, failed);
    }
  }
  function searchQueries(workflow: Workflow, type: DiscoveryType = 'gameplay_evidence',
    gaps: readonly string[] = [], gapAssessmentStatus?: GamingHybridResponse['gapAssessmentStatus']): string[] {
    const clean = (value: string) => redactString(value).replace(/https?:\/\/\S+|\S+@\S+|\b\d{7,}\b|\[[^\]]*REDACT[^\]]*\]/giu, ' ')
      .replace(/[^\p{L}\p{N} .:'-]/gu, ' ').replace(/\s+/gu, ' ').trim();
    const input = workflow.input;
    // Search only bounded gameplay intent; unrelated conversation/player fields stay local.
    const v2 = input.contractVersion === GAMING_HYBRID_V2_CONTRACT_VERSION;
    // Validate the original scope before redaction can remove identity qualifiers.
    // Public gap labels cannot replace the requested location or mechanic.
    const gapFocus = gapAssessmentStatus === 'assessed' ? gaps.filter(gap => !/^requested topic\b/iu.test(gap)).join(' ') : '';
    const gameplayQueries = buildGamingDiscoveryQueries({ game: input.game, prompt: redactString(`${input.question} ${gapFocus}`),
      semanticTerms: workflow.pipeline.semanticTerms,
      mode: workflow.pipeline.mode, edition: input.edition, platform: input.platform, requestedVersion: input.requestedVersion,
      currentArea: workflow.pipeline.currentArea, class: workflow.pipeline.class, constraints: workflow.pipeline.constraints });
    if (!gameplayQueries.length) return [];
    const scope = [input.game, input.edition, input.platform, ...(v2 ? [] : [input.region]), input.requestedVersion].filter(Boolean).map(value => clean(value!)).join(' ');
    if (type === 'currentness_verification') {
      const classification = classifyGamingQuestionFreshness(workflow.pipeline);
      return classification === 'live_status'
        ? [`${scope} official live server status`.slice(0, 350), `${scope} official current maintenance status`.slice(0, 350)]
        : classification === 'seasonal'
          ? [`${scope} official current season index`.slice(0, 350), `${scope} official season update patch build history`.slice(0, 350)]
          : [`${scope} official latest patch notes update index`.slice(0, 350), `${scope} official current patch build hotfix history`.slice(0, 350)];
    }
    return gameplayQueries;
  }
  /** What a workflow with this result would look for next, and whether it still may. Asking changes nothing. */
  function planDiscovery(workflow: Workflow, body: GamingHybridResponse, hasGameplayEvidence = false) {
    const classification = classifyGamingQuestionFreshness(workflow.pipeline);
    const v2 = workflow.input.contractVersion === GAMING_HYBRID_V2_CONTRACT_VERSION;
    // A reviewed release index can lead directly to the exact notes. No
    // third-party gameplay guide is needed to describe the release itself.
    const patchLookup = v2 && classification === 'patch_sensitive' && !workflow.pipeline.guideUrls?.length
      && ['QUESTION_COVERAGE_INSUFFICIENT', 'CURRENT_OFFICIAL_INDEX_REQUIRED'].includes(body.reason)
      && isGamingPatchChangeQuestion(workflow.input.question, workflow.pipeline[GAMING_QUESTION_READ])
      && getGamingCurrentnessDiscoverySources(workflow.input.game, undefined, 'current_index').some(source =>
        REVIEWED_GAMING_SOURCE_RULES.some(rule => rule.id === source.ruleId && rule.currentnessArticleRuleIds?.length));
    const currentness = patchLookup || Boolean(resolveGamingHybridCurrentnessReason({ classification, freshnessStatus: body.freshnessStatus,
      hasGameplayEvidence, reasons: [body.reason] }));
    const type: DiscoveryType = v2 && body.coverageSatisfied === false && !currentness ? 'gameplay_evidence'
      : currentness || workflow.currentnessRound > 0 ? 'currentness_verification' : 'gameplay_evidence';
    const round = type === 'currentness_verification' ? workflow.currentnessRound : workflow.round;
    const limits = gamingHybridLimitsForVersion(workflow.input.contractVersion);
    const maxRounds = type === 'currentness_verification' ? LIMITS.currentnessRounds : limits.discoveryRounds;
    const acquisitionRemaining = v2 ? Math.max(0, GAMING_HYBRID_V2_LIMITS.totalCandidateTimeoutMs - workflow.acquisitionWorkMs) : LIMITS.candidateTimeoutMs;
    const urlsRemaining = v2 ? Math.max(0, GAMING_HYBRID_V2_LIMITS.totalCandidateUrls - workflow.submittedUrls.size) : LIMITS.candidates;
    const blocked = v2 && (workflow.closed || body.coverageSatisfied === true && type === 'gameplay_evidence'
      || ['CONFLICTING_CURRENTNESS', 'CONTRADICTORY_EVIDENCE', 'APPLICABILITY_CONFLICT', 'SOURCE_USE_RESTRICTED',
        'STRUCTURAL_CONFLICT_ASSESSMENT_UNVERIFIED'].includes(body.reason));
    const queries = searchQueries(workflow, type, body.missingCoverage, body.gapAssessmentStatus);
    const permitted = queries.length > 0 && !blocked && (type === 'currentness_verification' || acquisitionRemaining > 0 && urlsRemaining > 0) && round < maxRounds && (type === 'currentness_verification' ? currentness : v2 || workflow.currentnessRound === 0);
    return { classification, v2, currentness, type, round, limits, maxRounds, acquisitionRemaining, urlsRemaining, blocked, queries, permitted };
  }
  function discovery(context: GamingHybridCallContext, workflow: Workflow, body: GamingHybridResponse,
    hasGameplayEvidence = false): GamingHybridResult {
    const { classification, v2, currentness, type, round, limits, maxRounds, acquisitionRemaining, urlsRemaining, blocked, queries,
      permitted } = planDiscovery(workflow, body, hasGameplayEvidence);
    workflow.pendingDiscovery = permitted ? type : undefined;
    if (permitted && currentness) logger.info('gaming.freshness.verification_requested', {
      requestId: context.requestId, workflowId: workflow.id, gameIdentityHash: hash(workflow.input.game),
      freshnessStatus: body.freshnessStatus, reasonCodes: [body.reason], policyVersion: GAMING_HYBRID_CONTRACT_VERSION,
      round, maxRounds, cacheStatus: body.reason === 'REVALIDATION_DUE' ? 'expired' : 'missing'
    });
    if (type === 'currentness_verification' && round >= maxRounds) logger.info('gaming.currentness.exhausted', {
      requestId: context.requestId, workflowId: workflow.id, round, maxRounds,
      freshnessStatus: body.freshnessStatus, reasonCodes: [body.reason]
    });
    const reviewedSources = queries.length > 0 && type === 'currentness_verification'
      ? getGamingCurrentnessDiscoverySources(workflow.input.game, undefined, classification === 'live_status' ? 'live_status' : 'current_index')
      : undefined;
    return { status: 200, body: { ...body, state: 'discovery_required',
      ...(!blocked && !queries.length ? { reason: 'INVALID_REQUEST',
        qualification: 'The requested source scope cannot be preserved in a safe search query. Provide an exact searchable game, edition, platform and version, or a readable guide URL for that scope.' } : {}),
      nextAction: permitted ? type === 'currentness_verification' ? 'verify_currentness' : 'search' : 'stop',
      ...(currentness ? { gameplayEvidenceStatus: permitted ? 'currentness_pending' as const : 'unverified' as const,
        currentnessRequirements: classification === 'live_status' ? ['official_source_required', 'official_live_status_required'] as const
          : ['official_source_required', 'current_patch_or_build_required', 'hotfix_check_required_if_supported'] as const
      } : {}),
      discovery: { type, round, maxRounds, maxCandidates: LIMITS.candidates, searchQueries: queries,
        continuationRequired: permitted,
        ...(v2 ? { replacementAllowed: permitted && type === 'gameplay_evidence' && round === 1,
          recoveryRemaining: permitted && type === 'gameplay_evidence' ? Math.max(0, limits.discoveryRounds - Math.max(1, round)) : 0,
          nextSubmissionCandidateLimit: permitted ? Math.min(LIMITS.candidates, type === 'currentness_verification' ? LIMITS.candidates : urlsRemaining) : 0,
          remainingTotalAcquisitionMs: acquisitionRemaining, remainingCandidateUrls: urlsRemaining } : {}), ...(reviewedSources?.length ? { reviewedSources } : {}) } } };
  }
  function candidateAcquisitionOutcome(result: GamingHybridResult, decisions: GamingHybridResponse['candidates']): GamingHybridResult {
    const acquisitionReasons = new Set(['INVALID_URL', 'URL_BLOCKED', 'REDIRECT_NOT_ALLOWED', 'SOURCE_FETCH_FAILED',
      'SOURCE_INACCESSIBLE', 'SOURCE_TIMEOUT', 'FETCH_BUDGET_EXHAUSTED', 'RESOLVED_SOURCE_IDENTITY_MISMATCH']);
    if (!result.body.answer && !result.body.evidenceSelected && decisions?.length
      && decisions.every(item => item.decision === 'rejected' && item.reasonCodes.every(reason => acquisitionReasons.has(reason)))) {
      result.body.reason = 'SOURCE_ACQUISITION_UNVERIFIED';
      result.body.qualification = 'The supplied sources could not be verified through backend acquisition. This does not establish that no public guide or location exists.';
    }
    if (!result.body.answer && !result.body.evidenceSelected && decisions?.length
      && decisions.every(item => item.decision === 'rejected')) {
      const reasons = [...new Set(decisions.flatMap(item => item.reasonCodes))];
      const labels: Record<string, string> = {
        SOURCE_TOO_LARGE: 'source too large', SOURCE_FETCH_FAILED: 'source acquisition failed', SOURCE_INACCESSIBLE: 'source inaccessible',
        SOURCE_TIMEOUT: 'source timed out', SOURCE_EXTRACTION_FAILED: 'source extraction failed', INSUFFICIENT_EXTRACTION: 'source extraction insufficient',
        INSUFFICIENT_GAMEPLAY_EVIDENCE: 'readable source contains no actionable gameplay evidence',
        UNSUPPORTED_SOURCE_FORMAT: 'unsupported source format', URL_BLOCKED: 'URL blocked', GAME_MISMATCH: 'wrong-game source',
        GAME_IDENTITY_UNVERIFIED: 'source game identity unverified', EDITION_REQUIRED: 'source edition scope unresolved',
        EDITION_CONFLICT: 'source edition conflicts with the request', EDITION_UNVERIFIED: 'source edition unverified',
        QUESTION_COVERAGE_INSUFFICIENT: 'source insufficiently relevant', SOURCE_INSTRUCTIONS_REJECTED: 'source instructions rejected'
      };
      if (reasons.length > 1 && !['CONTRADICTORY_EVIDENCE', 'CONFLICTING_CURRENTNESS', 'APPLICABILITY_CONFLICT'].includes(result.body.reason)) {
        const counts = new Map<string, number>();
        for (const decision of decisions) {
          const label = labels[decision.reasonCodes[0]] ?? 'source could not be validated';
          counts.set(label, (counts.get(label) ?? 0) + 1);
        }
        result.body.reason = 'CANDIDATE_SOURCES_REJECTED';
        result.body.qualification = `Submitted guide outcomes: ${[...counts].map(([label, count]) => `${count} ${label}`).join('; ')}. Another relevant public guide is needed. These outcomes do not establish that public evidence does not exist.`;
        return result;
      }
      if (reasons.length === 1 && ['SOURCE_TOO_LARGE', 'SOURCE_EXTRACTION_FAILED', 'UNSUPPORTED_SOURCE_FORMAT'].includes(reasons[0])) {
        result.body.reason = reasons[0];
        result.body.qualification = 'The submitted guide could not provide usable evidence. Submit a different readable public guide; this does not establish that public evidence does not exist.';
        return result;
      }
      if (decisions.every(item => item.reasonCodes.includes('INSUFFICIENT_GAMEPLAY_EVIDENCE'))) {
        result.body.reason = 'INSUFFICIENT_GAMEPLAY_EVIDENCE';
        result.body.qualification = 'The supplied sources were extracted but contain only reference or catalog material, without gameplay evidence for the request. Catalog links alone do not establish acquired article evidence.';
      } else if (decisions.every(item => item.reasonCodes.includes('INSUFFICIENT_EXTRACTION'))) {
        result.body.reason = 'SOURCE_EXTRACTION_INSUFFICIENT';
        result.body.qualification = 'Could not extract intact usable evidence from the supplied sources. This does not establish that no public guide or location exists.';
      } else if (decisions.some(item => item.reasonCodes.includes('QUESTION_COVERAGE_INSUFFICIENT'))) {
        result.body.reason = 'QUESTION_COVERAGE_INSUFFICIENT';
        result.body.qualification = 'Extracted source content, but no supported record establishes the requested facts and their relationships.';
      }
    }
    return result;
  }
  // When both reply fields are occupied, preserve every character of the
  // existing constraints and allow one delimited suffix in the roomiest slot.
  function compactReplySlot({ role, constraints }: GamingHybridQuery): number | undefined {
    if (role && constraints?.length === GAMING_CONTEXT_MAX_CONSTRAINTS)
      return constraints.reduce((best, value, index) => value.length <= constraints[best].length ? index : best, 0);
  }
  function conversationReplyOptions(question: string) {
    // A terminal “or not?” restates the yes/no choice. Any earlier “or”
    // still separates alternatives, including in a multi-option preference.
    const stem = question.replace(/(?:,\s*|\s+)or\s+not\s*\?$/iu, '?');
    const options = /^(?:do|would) you prefer ([^,?]+)\?$/iu.exec(stem)?.[1].split(/\s+or\s+/iu);
    const binary = /^(?:are|have|do) you\b(?!.*\bor\b)/iu.test(stem);
    return { choices: options && options.length > 1 ? options : undefined, binary };
  }
  function clarification(workflow: Workflow, body: GamingHybridResponse, question: string): GamingHybridResult {
    workflow.pendingDiscovery = undefined;
    if (redactString(question) !== question || /\b\d{7,}\b|\b(?:password|credential|private key|api key|access token)\b/iu.test(question))
      return { status: 400, body: { ...body, reason: 'INVALID_REQUEST', nextAction: 'stop' } };
    const pending: GamingHybridResponse = { ...body, evidenceSelected: (body.selectedEvidenceIds?.length ?? 0) > 0,
      state: 'clarification_required', nextAction: 'clarify', reason: 'REQUEST_CLARIFICATION_REQUIRED', clarification: question };
    if (workflow.pipeline.conversation) {
      const input = workflow.input;
      const slot = compactReplySlot(input);
      const { choices, binary } = conversationReplyOptions(question);
      // Initials save space only when they identify exactly one offered choice.
      const reserve = choices ? choices.flatMap(choice => {
        const label = choice.replace(/^(?:the|an?)\s+/iu, '');
        return [label, gamingLexicalTokens(label).map(word => word[0]).join('').toUpperCase()];
      }).filter(reply => gamingSelectedPreference(choices, [reply])).sort((a, b) => a.length - b.length)[0]
        : binary ? 'no' : 'x';
      // Reuse the public validator so the aggregate and per-field limits agree.
      const constraints = [...(input.constraints ?? [])];
      if (slot !== undefined) constraints[slot] += '; ' + reserve;
      else constraints.push(reserve);
      const probe = constraints.length <= GAMING_CONTEXT_MAX_CONSTRAINTS ? { ...input, constraints } : { ...input, role: reserve };
      if (!probe.requestedVersion) delete probe.requestedVersion;
      if (!reserve || validateGamingPlayerContextInput(probe))
        return { status: 409, body: { ...body, reason: 'CLARIFICATION_CONTEXT_FULL', nextAction: 'stop',
          qualification: 'The player context has no space for a clarification reply.' } };
      if (slot !== undefined) {
        const used = Object.entries(input).reduce((total, [field, value]) => {
          if (field !== 'requestedVersion' && !GAMING_CONTEXT_PUBLIC_FIELDS.includes(field)) return total;
          return total + (typeof value === 'string' ? value.length : Array.isArray(value) ? value.join('').length : 0);
        }, 0);
        const space = Math.min(GAMING_CONTEXT_MAX_CONSTRAINT_CHARACTERS - input.constraints![slot].length,
          GAMING_CONTEXT_MAX_CHARACTERS - used) - '; '.length;
        pending.qualification = `Append "; " and the reply to constraint ${slot + 1}. You have ${space} UTF-16 code units for the reply. Preserve the original text and all other fields.`;
      }
      return { status: 200, body: { ...pending, freshnessStatus: 'not_applicable' } };
    }
    return { status: 200, body: { ...pending,
      discovery: { type: 'gameplay_evidence', round: workflow.round, maxRounds: GAMING_HYBRID_V2_LIMITS.discoveryRounds,
        maxCandidates: LIMITS.candidates, searchQueries: [], continuationRequired: false, replacementAllowed: false,
        recoveryRemaining: Math.max(0, GAMING_HYBRID_V2_LIMITS.discoveryRounds - Math.max(1, workflow.round)),
        nextSubmissionCandidateLimit: 0,
        ...(workflow.last?.discovery?.acquisitionHints ? { acquisitionHints: workflow.last.discovery.acquisitionHints } : {}),
        remainingTotalAcquisitionMs: Math.max(0, GAMING_HYBRID_V2_LIMITS.totalCandidateTimeoutMs - workflow.acquisitionWorkMs),
        remainingCandidateUrls: Math.max(0, GAMING_HYBRID_V2_LIMITS.totalCandidateUrls - workflow.submittedUrls.size) } } };
  }
  /**
   * Every eligible request takes the semantic lane: its evidence is read whole,
   * a reading of that evidence decides what it states, and the answer is
   * delivered only with a current review. Word overlap between the question and
   * the evidence orders records there and decides nothing. A bound procedure
   * and a patch report try their closed renderer first, and a procedure that
   * has none continues here. `lexicalExit` is the response for a request whose
   * evidence the lane cannot read.
   */
  async function answer(context: GamingHybridCallContext, workflow: Workflow, knowledge: GamingStoredKnowledgeContext,
    candidateFreshness: GamingFreshnessEvidence[] = [], acceptedCandidates: readonly GamingHybridAcceptedCandidate[] = workflow.accepted,
    lexicalExit?: () => GamingHybridResult): Promise<GamingHybridResult> {
    const evaluationStartedAt = deps.now();
    const input = workflow.input;
    const semanticLane = lexicalExit !== undefined;
    workflow.answerKnowledge = knowledge;
    await validateAuthority(context, workflow, knowledge);
    const v2 = input.contractVersion === GAMING_HYBRID_V2_CONTRACT_VERSION;
    if (v2) context.signal?.throwIfAborted();
    if (v2 && deps.now() - workflow.createdAt >= Math.min(LIMITS.workflowTtlMs,
      GAMING_FRESHNESS_DEFAULTS[classifyGamingQuestionFreshness(workflow.pipeline)]))
      return failure(context, 'WORKFLOW_EXPIRED', 409, workflow);
    for (const source of knowledge.sources) {
      const acquiredMetadata = candidateFreshness.find(item => item.id === source.sourceId && item.url === source.url);
      if (acquiredMetadata) source.freshnessMetadata = { ...acquiredMetadata };
    }
    if (v2) assertGamingHybridEvidenceMembership(knowledge, acceptedCandidates,
      { actorKey: context.actorKey, workflowId: workflow.id, now: deps.now(), semanticEvidence: semanticLane,
        evidenceReading: readsGamingEvidence(workflow.pipeline) });
    const verificationContextHash = hash([workflow.actor, workflow.id, input.game, input.edition, input.platform, input.region,
      input.requestedVersion, GAMING_HYBRID_CONTRACT_VERSION]);
    const gameplayCandidates = acceptedCandidates.filter(item => !['current_index', 'live_status'].includes(item.freshness.currentness)
      && item.freshness.category !== 'official_updates' && item.freshness.category !== 'official_status');
    const sourceMetadata = (source: GamingStoredKnowledgeContext['sources'][number]) =>
      candidateFreshness.find(item => item.url === source.url) ?? source.freshnessMetadata;
    // A release index and a status page prove what is current. They say nothing about the game that could be read.
    const isReadableSource = (source: GamingStoredKnowledgeContext['sources'][number]) =>
      !['current_index', 'live_status'].includes(String(sourceMetadata(source)?.currentness)) && sourceMetadata(source)?.category !== 'official_status';
    const isGameplaySource = (source: GamingStoredKnowledgeContext['sources'][number]) =>
      isReadableSource(source) && sourceMetadata(source)?.category !== 'official_updates';
    const gameplayIds = new Set(knowledge.sources.filter(isGameplaySource).map(source => source.sourceId));
    const hasGameplayEvidence = (knowledge.evidence ?? []).some(chunk => gameplayIds.has(chunk.sourceId));
    let body: GamingHybridResponse = { ...base(context, workflow), sourceKnown: knowledge.sourceKnown === true || knowledge.sources.length > 0 };
    let pendingClarification: string | undefined;
    if (assessGamingProgressionRequest(workflow.pipeline).clarificationNeeded) return { status: 200, body: { ...body,
      state: 'clarification_required', nextAction: 'clarify', reason: 'PROGRESS_POINT_REQUIRED',
      clarification: buildGamingRecoveryResponse({ ...workflow.pipeline, evidenceSelected: false, sourceKnown: body.sourceKnown }).slice(0, 1_000) } };
    const requiredUrls = workflow.pipeline.guideUrls;
    const requiredSourceIds = acceptedCandidates.filter(candidate => requiredUrls.includes(candidate.document.requestedUrl))
      .map(candidate => candidate.candidateId);
    // Re-read the accepted sources whole for the semantic lane. Stored evidence
    // keeps the passages and witnesses it was retrieved with. Every admission
    // control runs again on the result; only the wording-based cover is skipped.
    // Closed codes only: which lane decided, never a question, passage or answer.
    const semanticLaneEvent = (event: 'entered' | 'unavailable' | 'returned', reason: string) => logger.info('gaming.semantic_lane.' + event,
      { requestId: context.requestId, workflowId: workflow.id, reason });
    const routeToSemanticLane = (exit: () => GamingHybridResult, lexicalReason: string): Promise<GamingHybridResult> | undefined => {
      if (semanticLane || !v2) return;
      if (gamingEvidenceValidationMode() === 'legacy') return void semanticLaneEvent('unavailable', 'LEGACY_MODE');
      if (!gamingSemanticLaneServes(workflow.pipeline)) return void semanticLaneEvent('unavailable', 'CLOSED_CONTRACT_REQUEST');
      const acceptedIds = new Set(acceptedCandidates.map(candidate => candidate.candidateId));
      const live = acceptedCandidates.length ? selectGamingHybridAcceptedEvidence(
        { ...workflow.pipeline, game: input.game, semanticEvidence: true }, acceptedCandidates,
        { actorKey: context.actorKey, workflowId: workflow.id, now: deps.now() }) : undefined;
      // Stored evidence without the time it was fetched is not citable in either lane.
      const evidence = [...(live?.evidence ?? []), ...(knowledge.evidence ?? []).filter(chunk => !acceptedIds.has(chunk.sourceId))]
        .filter(hasGamingFetchProvenance);
      const sources = [...(live?.sources ?? []), ...knowledge.sources.filter(source => !acceptedIds.has(source.sourceId))];
      // The wording-based pass may have selected nothing from a source this pass reads whole. An article of the publisher is
      // read like any page. Whether it can support the kind of answer that is asked for is decided inside the lane.
      const readable = new Set(sources.filter(isReadableSource).map(source => source.sourceId));
      if (!evidence.some(chunk => readable.has(chunk.sourceId) && !chunk.recordId.endsWith(':verification'))) {
        // Nothing was acquired yet on a first query: that is not a lane decision.
        return sources.length ? void semanticLaneEvent('unavailable', 'NO_WHOLE_EVIDENCE') : undefined;
      }
      semanticLaneEvent('entered', lexicalReason);
      return answer(context, workflow, { ...knowledge, ...live, sourceKnown: knowledge.sourceKnown, sources, evidence },
        candidateFreshness, acceptedCandidates, exit);
    };
    if (v2) {
      // What the question names is given, in whatever words. Where its words may just as well name a thing in the game, the
      // player is asked once a page turns up that is labelled for one platform or region.
      const scopeOpen = (field: 'platform' | 'region') => !workflow.pipeline[field] && gamingApplicabilityScopeRequired(workflow.pipeline, field)
        && (!workflow.pipeline[GAMING_QUESTION_READ] || !gamingQuestionNamesScope(workflow.pipeline, field) && (gamingRequestAsksForScope(workflow.pipeline.prompt, field)
          || workflow.candidateDecisions?.some(candidate => candidate.reasonCodes.includes(field === 'platform' ? 'PLATFORM_UNVERIFIED' : 'REGION_UNVERIFIED')) === true));
      if (scopeOpen('platform'))
        return { status: 200, body: { ...body, state: 'clarification_required', nextAction: 'clarify',
          reason: 'PLATFORM_REQUIRED', clarification: 'Which platform should the controls or platform-specific guidance cover?' } };
      if (scopeOpen('region'))
        return { status: 200, body: { ...body, state: 'clarification_required', nextAction: 'clarify',
          reason: 'REGION_REQUIRED', clarification: 'Which region should the regional guidance cover?' } };
      const editionChoices = gamingRegistryEditionChoices(input.game);
      const editionDecision = !workflow.pipeline.edition && editionChoices.length > 1
        && (workflow.candidateDecisions?.some(candidate => candidate.reasonCodes.includes('EDITION_REQUIRED'))
          || resolveGamingFreshnessDisposition(workflow.pipeline) === 'REQUIRED' && knowledge.sources.some(source =>
            source.clearSourceAssessment?.gates.identity === 'verified' && gamingRegistrySourceGameMatchesRequest(source.game ?? '', input.game)
            && normalizeGamingRegistryEdition(input.game, source.edition ?? source.freshnessMetadata?.edition as string | undefined)));
      if (editionDecision)
        return { status: 200, body: { ...body, state: 'clarification_required', nextAction: 'clarify',
          reason: 'EDITION_REQUIRED', clarification: `Should this ${input.game} guidance cover ${editionChoices.map(choice => /\bedition\b/iu.test(choice) ? choice : `${choice} Edition`).join(' or ')}?` } };
      // A requested expansion build is a scope decision; a factual question about
      // whether DLC is required does not create that same missing decision.
      const expansionEditions = resolveGamingRegistryGame(input.game)?.editions.filter(edition => ['expansion', 'dlc'].includes(edition.kind)) ?? [];
      const expansionPattern = expansionEditions.flatMap(edition => [edition.name, ...edition.aliases]).map(gamingRegistryLiteralPattern).join('|');
      const unspecifiedExpansionContent = (!workflow.pipeline.edition || !input.edition && isUnnamedGamingExpansion(workflow.pipeline.edition)) && expansionEditions.length > 0
        && new RegExp(`\\b(?:(?:dlc|expansion)[\\s-]+(?:builds?|guides?|content|weapons?|equipment|bosses?|quests?)|${expansionPattern})\\b`, 'iu').test(input.question);
      if (unspecifiedExpansionContent)
        return { status: 200, body: { ...body, state: 'clarification_required', nextAction: 'clarify',
          reason: 'EDITION_REQUIRED', clarification: `Should this request use ${expansionEditions.map(edition => edition.aliases[0] ?? edition.name).join(' or ')} content, or stay within the ${input.game} base game?` } };
      // The reply to this question can add a constraint and cannot change the question, so it is asked once.
      const readsEvidence = readsGamingEvidence(workflow.pipeline);
      if (readsEvidence && !semanticLane && gamingRequestNamesNothing(workflow.pipeline) && gamingRequestTopicOpen(workflow.pipeline))
        return clarification(workflow, body, 'Which gameplay topic or item should the guide cover?');
      // The closed renderers come first only for the requests they exist for.
      if (!semanticLane && gamingSemanticLaneEligible(workflow.pipeline)) {
        const direct = routeToSemanticLane(() => discovery(context, workflow, { ...body, reason: 'QUESTION_COVERAGE_INSUFFICIENT' }), 'ELIGIBLE_REQUEST');
        if (direct) return direct;
      }
      const genericBuildTerms = new Set(['give', 'make', 'recommend', 'suggest', 'provide', 'best', 'good', 'some', 'build', 'character']);
      if ((input.mode === 'build' || /\bbuild\b/iu.test(input.question)) && !input.class && !input.role && !input.constraints?.length
        && !buildGamingRetrievalTerms(workflow.pipeline).requestTerms.some(term => !genericBuildTerms.has(term)))
        return { status: 200, body: { ...body, state: 'clarification_required', nextAction: 'clarify',
          reason: 'BUILD_GOAL_REQUIRED', clarification: 'What playstyle or goal should this build support?' } };
      if (requiredUrls.some(url => !acceptedCandidates.some(candidate => candidate.document.requestedUrl === url
        && knowledge.sources.some(source => source.sourceId === candidate.candidateId && source.url === candidate.publicUrl
          && (knowledge.evidence ?? []).some(chunk => chunk.sourceId === source.sourceId && chunk.text.trim())))))
        return discovery(context, workflow, { ...body, missingCoverage: ['required_supplied_guide'],
          gapAssessmentStatus: 'assessed', reason: 'REQUIRED_SUPPLIED_GUIDE_UNAVAILABLE' });
      const selection = (semanticLane ? selectGamingHybridSemanticEvidence : selectGamingHybridEvidence)(
        { ...workflow.pipeline, game: input.game }, knowledge, { requiredSourceIds });
      body = { ...body, selectedCandidateIds: selection.selectedCandidateIds, selectedEvidenceIds: selection.selectedEvidenceIds,
        coverageSatisfied: selection.coverageSatisfied, missingCoverage: selection.missingCoverage,
        gapAssessmentStatus: selection.gapAssessmentStatus, requirementSupport: selection.requirementSupport };
      if (selection.inspectionUnavailable) return discovery(context, workflow, { ...body, evidenceSelected: false,
        coverageSatisfied: false, reason: 'STRUCTURAL_CONFLICT_ASSESSMENT_UNVERIFIED' });
      if (selection.materialConflict) return discovery(context, workflow, { ...body, evidenceSelected: false,
        coverageSatisfied: false, reason: 'CONTRADICTORY_EVIDENCE' });
      // Word rules that find no topic in a question ask the player for one. Where the evidence is read, the reading decides that.
      if (selection.clarification && (semanticLane || selection.coverageSatisfied || !readsEvidence)) {
        // The semantic lane reports no cover. Its question waits for the evidence gates below, as a covered request's does.
        if (!semanticLane && !selection.coverageSatisfied) return clarification(workflow, body, selection.clarification);
        pendingClarification = selection.clarification;
      }
      if (!semanticLane && !selection.coverageSatisfied) {
        const uncovered = body;
        const exit = () => discovery(context, workflow, { ...uncovered,
          evidenceSelected: selection.selectedEvidenceIds.length > 0, reason: 'QUESTION_COVERAGE_INSUFFICIENT' });
        return routeToSemanticLane(exit, 'QUESTION_COVERAGE_INSUFFICIENT') ?? exit();
      }
    }
    const evidence: GamingFreshnessEvidence[] = knowledge.sources.map(source => {
      const candidate = candidateFreshness.find(item => item.url === source.url);
      const metadata = candidate ?? source.freshnessMetadata as unknown as GamingFreshnessEvidence | undefined;
      return { ...assessGamingSourcePolicy(source.url, input.game), ...(metadata ?? {}), id: source.sourceId,
        url: source.url, game: metadata?.game ?? input.game, fetchedAt: metadata?.fetchedAt ?? source.fetchedAt,
        ...(!metadata && classifyGamingQuestionFreshness(workflow.pipeline) === 'stable'
          ? { verifiedAt: source.fetchedAt } : {}),
        metadataConfidence: metadata?.metadataConfidence ?? 'unknown' };
    });
    // Reuse only an internally persisted index attestation bound to this exact accepted artifact.
    // Its own checked time still expires under the ordinary freshness policy.
    for (const source of knowledge.sources) {
      const verification = storedIndexVerification(source, workflow);
      // Durable cache readers preserve the creating workflow as proof provenance;
      // they do not pretend a new request created or refreshed that attestation.
      if (verification) {
        if (!evidence.some(item => item.url === verification.evidence.url)) evidence.push(verification.evidence);
        if (!knowledge.sources.some(item => item.url === verification.evidence.url)) {
          const index = verification.evidence;
          knowledge.sources.push({ sourceId: index.id, url: index.url, sourceType: 'official_updates',
            fetchedAt: index.fetchedAt, snippet: verification.snippet, freshnessMetadata: { ...index } });
          knowledge.evidence ??= [];
          knowledge.evidence.push({ sourceId: index.id, revisionId: verification.indexHash, recordId: `${index.id}:verification`,
            recordType: 'guide', publicUrl: index.url, text: verification.snippet, lexicalScore: 1, combinedScore: 1,
            provenance: { fetchedAt: index.fetchedAt } });
        }
      }
    }
    // An official release index can corroborate applicability without matching the gameplay question.
    for (const item of candidateFreshness) if (!evidence.some(existing => existing.id === item.id && existing.url === item.url)) evidence.push(item);
    evidence.splice(0, evidence.length, ...combineGamingCurrentnessEvidence(evidence, new Date(deps.now())));
    const freshness = evaluateGamingFreshness({ question: input.question, game: input.game, mode: input.mode,
      requestedVersion: input.requestedVersion, edition: input.edition, platform: input.platform, region: input.region,
      freshnessRequirement: workflow.pipeline.freshnessRequirement, allowVersionScope: v2, evidence, now: new Date(deps.now()),
      ...(workflow.pipeline[GAMING_QUESTION_READ] ? { [GAMING_QUESTION_READ]: true as const } : {}) });
    const disposition = resolveGamingFreshnessDisposition(workflow.pipeline);
    const now = new Date(deps.now());
    const needsScopedEvidence = !freshness.usable
      || requiredSourceIds.some(id => !freshness.selectedEvidenceIds.includes(id));
    const canUseScopedEvidence = v2 && needsScopedEvidence && allowsGamingSourceScopedDelivery(workflow.pipeline)
      && (disposition !== 'ADVISORY' || evidence.some(item => item.sourcePreview || item.metadataUnverified
        && requiredSourceIds.includes(item.id)))
      && !workflow.currentnessSubmission?.currentnessFailureBlocksAdvisory && freshness.status !== 'conflicting'
      && !freshness.reasons.some(reason => ['CONTRADICTORY_SOURCE_METADATA', 'REQUESTED_PATCH_NOT_CURRENT',
        'EVIDENCE_LIMIT_EXCEEDED', 'INVALID_VERIFICATION_TIME', 'CURRENT_UPDATE_CHANGES_GUIDE_MECHANIC'].includes(reason))
      && !freshness.guideApplicability?.some(guide => guide.status === 'conflicting'
        || guide.reasons.includes('CURRENT_UPDATE_CHANGES_GUIDE_MECHANIC'));
    const sourceScopedEvidence = canUseScopedEvidence ? evidence.filter(item => {
      const source = knowledge.sources.find(entry => entry.sourceId === item.id && entry.url === item.url);
      const assessment = source?.clearSourceAssessment;
      return gamingSourceSupportSettled(source, semanticLane)
        && assessment?.gates.provenance === 'verified' && assessment.gates.security === 'verified'
        && (gameplayIds.has(item.id) || item.sourcePreview && item.category === 'official_updates')
        && gamingSourceScopedEvidenceEligible(item, workflow.pipeline, now);
    }) : [];
    const sourceScopedDelivery = sourceScopedEvidence.length > 0
      && requiredSourceIds.every(id => sourceScopedEvidence.some(item => item.id === id));
    const advisory = !sourceScopedDelivery && disposition === 'ADVISORY' && !freshness.usable
      ? selectGamingAdvisoryGameplayEvidence({ game: input.game, freshness, evidence, now: new Date(deps.now()) }) : undefined;
    // Ordinary v2 guides can qualify unknown compatibility immediately. An
    // attempted official check still cannot hide security or material conflicts;
    // explicit v1 retains its bounded currentness continuation.
    const advisoryAllowed = Boolean(advisory && !advisory.conflict
      && (v2 && workflow.currentnessRound === 0 && !workflow.currentnessSubmission
        || workflow.currentnessRound >= LIMITS.currentnessRounds
          && workflow.currentnessSubmission && !workflow.currentnessSubmission.currentnessFailureBlocksAdvisory
          && isGamingAdvisoryCurrentnessOperation({ decisions: workflow.currentnessSubmission.decisions ?? [] }))
      && !freshness.reasons.some(reason => ['REQUESTED_PATCH_NOT_CURRENT', 'HISTORICAL_AS_OF_UNSUPPORTED',
        'EVIDENCE_LIMIT_EXCEEDED', 'INVALID_VERIFICATION_TIME'].includes(reason)));
    const selected = new Set(sourceScopedDelivery ? sourceScopedEvidence.map(item => item.id) : freshness.selectedEvidenceIds);
    const patchReport = v2 && isGamingPatchChangeQuestion(input.question, workflow.pipeline[GAMING_QUESTION_READ]);
    const releaseIndex = patchReport && freshness.usable ? evidence.find(item => selected.has(item.id)
      && item.currentness === 'current_index' && item.currentnessMetadata?.status === 'verified') : undefined;
    const requiredArticle = releaseIndex?.currentnessMetadata?.requiredArticleUrl;
    if (patchReport && freshness.usable) {
      // Require the exact release and article digest joined by the publisher
      // adapter. An older copy at the same URL cannot supply patch claims.
      if (requiredArticle) for (const item of evidence) {
        if (item.currentness !== 'article') continue;
        const articleHash = item.currentnessMetadata?.evidenceRefs.find(ref => ref.url === requiredArticle)?.contentHash;
        if (item.url !== requiredArticle || !articleHash || !releaseIndex?.currentnessMetadata?.evidenceRefs
          .some(ref => ref.url === requiredArticle && ref.contentHash === articleHash)) selected.delete(item.id);
      }
    }
    if (advisory && !advisory.conflict) for (const id of advisory.selectedEvidenceIds) selected.add(id);
    const historical = freshness.reasons.includes('HISTORICAL_PATCH_APPLICABILITY_VERIFIED');
    if (!sourceScopedDelivery && freshness.usable) {
      const selectedProof = evidence.filter(item => selected.has(item.id));
      const timeProof = historical ? [] : selectedProof.filter(item => freshness.classification === 'stable'
        || freshness.classification === 'live_status' || item.currentness === 'current_index');
      const deadlines = timeProof.flatMap(item => [Date.parse(item.verifiedAt ?? '') + GAMING_FRESHNESS_DEFAULTS[freshness.classification],
        ...(freshness.classification === 'live_status' ? [Date.parse(item.sourceUpdatedAt ?? '') + GAMING_FRESHNESS_DEFAULTS.live_status] : [])]);
      if (!historical) deadlines.push(...selectedProof.flatMap(item => item.effectiveUntil ? [Date.parse(item.effectiveUntil)] : []));
      workflow.evidenceExpiresAt = Math.min(workflow.createdAt + LIMITS.workflowTtlMs, ...deadlines.filter(Number.isFinite));
    }
    if (!sourceScopedDelivery && freshness.usable) {
      const index = acceptedCandidates.find(item => item.freshness.currentness === 'current_index' && selected.has(item.candidateId));
      if (index) {
        const completedIndex = evidence.find(item => item.id === index.candidateId)!;
        const snippet = [
          'Backend-verified official release index; applicability verification only.',
          freshness.effectivePatch ? `Applicable patch: ${freshness.effectivePatch}.` : '',
          freshness.effectiveBuild ? `Applicable build: ${freshness.effectiveBuild}.` : '',
          freshness.season ? `Applicable season: ${freshness.season}.` : '',
          completedIndex.effectiveFrom ? `Effective from: ${completedIndex.effectiveFrom}.` : '',
          completedIndex.verifiedAt ? `Verified at: ${completedIndex.verifiedAt}.` : ''
        ].filter(Boolean).join(' ').slice(0, 600);
        for (const candidate of acceptedCandidates) if (selected.has(candidate.candidateId) && candidate !== index) {
          const verification: CurrentVerification = { artifactHash: candidate.contentHash, indexHash: index.contentHash,
            canonicalUrl: index.document.canonicalUrl,
            evidence: { ...completedIndex }, snippet, workflowId: workflow.id, actorScopeHash: workflow.actor,
            contextHash: verificationContextHash, policyVersion: GAMING_HYBRID_CONTRACT_VERSION };
          // JSONB may reorder every object's keys. Use the shared canonical hash
          // while preserving array order and every bound metadata value.
          verification.bindingHash = gamingClearHash(verification);
          Object.assign(candidate.freshness, { currentVerification: verification });
        }
        if (patchReport) {
          // Supply only the attestation to Trinity, never the surrounding news feed.
          knowledge.sources = knowledge.sources.filter(source => source.sourceId !== index.candidateId);
          knowledge.evidence = knowledge.evidence?.filter(chunk => chunk.sourceId !== index.candidateId);
        }
        if (!knowledge.sources.some(source => source.sourceId === index.candidateId)) {
          knowledge.sources.push({ sourceId: index.candidateId, url: index.publicUrl, sourceType: 'official_updates',
            fetchedAt: completedIndex.fetchedAt, snippet, origin: 'live', freshnessMetadata: { ...completedIndex } });
          knowledge.evidence ??= [];
          knowledge.evidence.push({ sourceId: index.candidateId, revisionId: index.contentHash, recordId: `${index.candidateId}:verification`,
            recordType: 'guide', publicUrl: index.publicUrl, text: snippet, lexicalScore: 1, combinedScore: 1,
            provenance: { fetchedAt: index.freshness.fetchedAt } });
        }
      }
    }
    if (workflow.currentnessRound > 0) logger.info(freshness.status === 'conflicting'
      ? 'gaming.currentness.conflicting' : freshness.usable ? 'gaming.currentness.verified' : 'gaming.currentness.candidate_evaluated', {
      requestId: context.requestId, workflowId: workflow.id, gameIdentityHash: hash(input.game),
      ruleIds: evidence.filter(item => item.authority === 'official').flatMap(item => item.ruleId ? [item.ruleId] : []).slice(0, 3),
      adapterVersion: GAMING_CURRENTNESS_ADAPTER_VERSION, sourceRole: freshness.classification === 'live_status' ? 'live_status' : 'currentness_index',
      freshnessStatus: freshness.status,
      effectivePatchHash: freshness.effectivePatch ? hash(freshness.effectivePatch) : undefined,
      effectiveBuildHash: freshness.effectiveBuild ? hash(freshness.effectiveBuild) : undefined,
      reasonCodes: freshness.reasons.slice(0, 8), policyVersion: freshness.policyVersion, cacheStatus: 'workflow',
      elapsedMs: Math.max(0, deps.now() - evaluationStartedAt)
    });
    const candidates = (knowledge.evidence ?? []).flatMap(chunk => {
      const source = knowledge.sources.find(entry => entry.sourceId === chunk.sourceId);
      return source && selected.has(source.sourceId) ? [{ evidence: chunk, source }] : [];
    });
    const structuredReport = candidates.some(candidate => candidate.evidence.evidenceUnits?.length);
    const applicabilityUnverified = structuredReport && freshness.classification === 'stable'
      && !freshness.effectivePatch;
    const sourceEditionQualifications = [...new Set(evidence.filter(item => selected.has(item.id))
      .map(item => buildGamingSourceEditionQualification(item.edition, workflow.pipeline)).filter(Boolean))];
    const patchPlatforms = !input.platform && freshness.usable && patchReport
      ? evidence.filter(item => selected.has(item.id)).map(item => gamingReviewedPatchPlatforms(item, input.question)).find(Boolean) : undefined;
    const documentedPatch = freshness.reasons.includes('DOCUMENTED_PATCH_APPLICABILITY_VERIFIED');
    const versionScoped = historical || documentedPatch;
    const supplied = requiredSourceIds.length > 0;
    const periodEnd = v2 && historical ? Math.min(...evidence.flatMap(item =>
      selected.has(item.id) && item.effectiveUntil ? [Date.parse(item.effectiveUntil)] : []).filter(Number.isFinite)) : Infinity;
    const expired = periodEnd <= deps.now();
    const suppliedStableGuide = !sourceScopedDelivery && v2 && freshness.usable && supplied && freshness.classification === 'stable';
    let scopedNotice = !sourceScopedDelivery && v2 && freshness.usable && (versionScoped || suppliedStableGuide)
      ? gamingGuideScopeNotice({ supplied, historical, expired, version: versionScoped ? freshness.effectivePatch : undefined }) : undefined;
    let qualification = [v2 && supplied && advisoryAllowed ? 'This answer uses your supplied guide.' : '',
      scopedNotice ?? (advisory ? advisory.qualification : freshness.qualification), ...sourceEditionQualifications,
      patchPlatforms ? `Official release scope only: ${patchPlatforms.join(', ')}. Do not imply other platforms.` : '',
      patchReport ? 'Cite the patch article for each change. Keep the affected items, limits and scope. Distinguish documented fixes from balance adjustments. Do not infer absence from an excerpt.' : '',
      ...evidence.filter(item => selected.has(item.id)).slice(0, 3).flatMap(item => [
        // A notice speaks for this service. It prints a value of the page only when the value is a name or a version, never page text.
        !input.platform && !patchPlatforms && item.platforms?.length && !item.platforms.some(value => value.toLowerCase() === 'all')
          ? `A cited guide reports ${reportedScope('platform', item.platforms)}; applicability to other platforms was not independently verified.` : '',
        !input.region && item.regions?.length && !item.regions.some(value => value.toLowerCase() === 'all')
          ? `A cited guide reports ${reportedScope('region', item.regions)}; applicability to other regions was not independently verified.` : '',
        item.metadataWarnings?.includes('PUBLICATION_DATE_UNVERIFIED')
          ? 'A cited guide reports an unusable publication or update date; that date was not used as freshness proof.' : ''
      ]),
      structuredReport ? 'Structured records are source reports. Preserve their qualifiers and attribution; they do not establish independent in-game observation.' : '',
      applicabilityUnverified ? 'Current in-game applicability is unverified. A recent source fetch verifies acquisition only.' : '',
      knowledge.sources.some(source => source.clearSourceAssessment?.findings.some(finding => finding.code === 'EXTRACTION_PARTIAL'))
        ? 'Some sources were only partially extracted. Use only the intact cited passages and state material coverage limits.' : '',
      !suppliedStableGuide && freshness.verifiedAsOf ? `Last backend verification: ${freshness.verifiedAsOf}.` : '',
      freshness.effectivePatch ? `${advisory ? 'Official index reports update' : 'Applicable update'}: ${freshness.effectivePatch}.` : '',
      freshness.effectiveBuild ? `${advisory ? 'Official index reports hotfix/build' : 'Applicable hotfix/build'}: ${freshness.effectiveBuild}.` : '',
      freshness.season ? `${advisory ? 'Official index reports season' : 'Applicable season'}: ${freshness.season}.` : '',
      ...(advisory ? evidence.filter(item => selected.has(item.id)).slice(0, 3).map(item => [
        item.publishedAt ? `Guide publication date: ${item.publishedAt}.` : '',
        reportedVersion(item.patch) ? `Guide-reported patch: ${reportedVersion(item.patch)}.` : '',
        reportedVersion(item.build) ? `Guide-reported build: ${reportedVersion(item.build)}.` : ''
      ].filter(Boolean).join(' ')) : []),
      'Official changes establish announced mechanics, not the best strategy. Keep community recommendations distinct from official facts.'
    ].filter(Boolean).join(' ').slice(0, 1_000);
    const sourceDateEvidence = (suppliedStableGuide ? evidence.filter(item => selected.has(item.id)) : sourceScopedEvidence)
      .map(item => ({ ...item, versions: [...new Set(knowledge.sources.find(source => source.sourceId === item.id)?.scopeLines?.flatMap(namedVersions))] }));
    const scopedNoticeBudget = sourceDateEvidence
      .map(item => gamingSourceScopedGuideNotice([item], input.requestedVersion, now, suppliedStableGuide).length + 16)
      .sort((a, b) => b - a).slice(0, 8).reduce((sum, length) => sum + length, 0);
    const qualificationBudget = sourceScopedDelivery ? scopedNoticeBudget : qualification.length + scopedNoticeBudget;
    const generationContextBudget = Math.max(0, (semanticLane ? getGamingReadingContextMaxChars() : getGamingWebContextMaxChars()) - qualificationBudget - 2);
    let usable = formatStoredGamingEvidence(candidates, { spoilerMode: workflow.pipeline.spoilerMode,
      maxContextChars: generationContextBudget });
    let finalCoverage: GamingRequestCoverageAssessment | undefined;
    if (v2 && candidates.length) {
      const requiredProofIds = evidence.filter(item => selected.has(item.id) && ['current_index', 'live_status'].includes(item.currentness)).map(item => item.id);
      const selection = (semanticLane ? selectGamingHybridSemanticEvidence : selectGamingHybridEvidence)({ ...workflow.pipeline,
        game: input.game, maxContextChars: generationContextBudget }, { ...knowledge, context: '',
        evidence: candidates.map(candidate => candidate.evidence), sources: knowledge.sources.filter(source => selected.has(source.sourceId)) },
        { requiredSourceIds: [...new Set([...requiredSourceIds, ...requiredProofIds])] });
      usable = selection.knowledge;
      // The semantic lane carries no wording-based cover into generation.
      finalCoverage = semanticLane ? undefined : selection;
      body = { ...body, selectedCandidateIds: selection.selectedCandidateIds, selectedEvidenceIds: selection.selectedEvidenceIds,
        coverageSatisfied: selection.coverageSatisfied, missingCoverage: selection.missingCoverage,
        gapAssessmentStatus: selection.gapAssessmentStatus, requirementSupport: selection.requirementSupport };
      if (selection.inspectionUnavailable) return discovery(context, workflow, { ...body, evidenceSelected: false,
        coverageSatisfied: false, reason: 'STRUCTURAL_CONFLICT_ASSESSMENT_UNVERIFIED' });
      if (selection.materialConflict) return discovery(context, workflow, { ...body, evidenceSelected: false,
        coverageSatisfied: false, reason: 'CONTRADICTORY_EVIDENCE' });
      // No admitted passage fits the reviewer's evidence limits whole.
      if (lexicalExit && !usable.evidence?.some(chunk => !chunk.recordId.endsWith(':verification'))) {
        semanticLaneEvent('returned', 'NO_REVIEWABLE_EVIDENCE');
        return lexicalExit();
      }
      if (!semanticLane && !selection.coverageSatisfied) {
        const uncovered = body;
        const exit = () => discovery(context, workflow, { ...uncovered,
          evidenceSelected: selection.selectedEvidenceIds.length > 0, reason: 'QUESTION_COVERAGE_INSUFFICIENT' });
        return routeToSemanticLane(exit, 'QUESTION_COVERAGE_INSUFFICIENT') ?? exit();
      }
      assertGamingHybridEvidenceMembership(usable, acceptedCandidates,
        { actorKey: context.actorKey, workflowId: workflow.id, now: deps.now(), semanticEvidence: semanticLane,
        evidenceReading: readsGamingEvidence(workflow.pipeline) });
    }
    // Keep the selected set's backend applicability facts beside its passages so
    // the final pipeline can independently bind and reassess the same evidence.
    for (const source of usable.sources) {
      const metadata = evidence.find(item => item.id === source.sourceId || item.url === source.url);
      if (metadata) {
        source.game = metadata.game;
        source.freshnessMetadata = { ...metadata };
        if (metadata.edition) source.edition = metadata.edition;
      }
    }
    if (sourceScopedDelivery || suppliedStableGuide) {
      // For stable supplied guides, include the full selected set so date
      // labels use the same numbering as the bound answer citations.
      const retained = usable.sources.flatMap(source => sourceDateEvidence.filter(item => item.id === source.sourceId));
      const sourceNotice = gamingSourceScopedGuideNotice(retained, input.requestedVersion, now, suppliedStableGuide);
      qualification = suppliedStableGuide && scopedNotice ? qualification.replace(scopedNotice, sourceNotice) : sourceNotice;
      scopedNotice = sourceNotice;
    }
    const gameplaySelected = usable.evidence?.some(chunk => !chunk.recordId.endsWith(':verification')) === true;
    if (semanticLane && advisoryAllowed) {
      // Notes that this workflow acquired from the publisher can show that the advice of an older guide no longer holds. They were no part
      // of what the answer is written from, so the reviews compare it with them. The notice names only what they were shown whole.
      usable.releaseNotes = acceptedCandidates.flatMap(({ candidateId, document }) => {
        const notes = evidence.find(item => item.id === candidateId && item.authority === 'official' && item.category === 'official_updates'
          && item.currentness === 'article' && !item.sourcePreview && !item.metadataConflict);
        const release = notes && !usable.sources.some(source => source.sourceId === candidateId) ? gamingReleaseName(notes, now) : undefined;
        return release ? [{ release, text: document.text }] : [];
      });
      qualification = qualification.replace(advisory!.qualification, [advisory!.qualification,
        gamingComparedNotesNotice(gamingComparedReleaseNotes(usable).map(item => item.release))].filter(Boolean).join(' ')).slice(0, 1_000);
    }
    const guideStatuses = (freshness.guideApplicability ?? []).filter(item => gameplayIds.has(item.evidenceId));
    for (const guide of guideStatuses.slice(0, 8)) logger.info('gaming.guide.applicability_evaluated', {
      requestId: context.requestId, workflowId: workflow.id, gameIdentityHash: hash(input.game),
      sourceRole: input.mode === 'build' ? 'build_analysis' : 'gameplay_guide', evidenceIdHash: hash(guide.evidenceId),
      applicabilityStatus: guide.status, freshnessStatus: freshness.status, reasonCodes: guide.reasons.slice(0, 8),
      effectivePatchHash: guide.effectivePatch ? hash(guide.effectivePatch) : undefined,
      effectiveBuildHash: guide.effectiveBuild ? hash(guide.effectiveBuild) : undefined,
      policyVersion: freshness.policyVersion, adapterVersion: GAMING_CURRENTNESS_ADAPTER_VERSION,
      cacheStatus: 'workflow', elapsedMs: Math.max(0, deps.now() - evaluationStartedAt)
    });
    const evaluatedApplicabilityStatus: GamingHybridResponse['applicabilityStatus'] = freshness.status === 'conflicting'
      || guideStatuses.some(item => item.status === 'conflicting') ? 'conflicting'
      : !guideStatuses.length && freshness.usable && patchReport && gameplaySelected ? 'verified_current'
      : guideStatuses.length && guideStatuses.every(item => item.status === 'verified_current') ? 'verified_current'
        : guideStatuses.some(item => item.status === 'verified_current' || item.status === 'partially_verified') ? 'partially_verified'
          : guideStatuses.some(item => item.status === 'stale') ? 'stale' : 'unverified';
    const sourceScopedStatus = freshness.status === 'stale' ? 'stale' as const : 'unverified' as const;
    const applicabilityStatus = sourceScopedDelivery ? sourceScopedStatus : expired ? 'stale'
      : v2 && versionScoped || advisoryAllowed && evaluatedApplicabilityStatus === 'verified_current' ? 'partially_verified'
        : advisoryAllowed && advisory?.status === 'stale' ? 'stale' : evaluatedApplicabilityStatus;
    body = { ...body, evidenceSelected: (freshness.usable || advisoryAllowed || sourceScopedDelivery) && gameplaySelected,
      freshnessStatus: sourceScopedDelivery ? sourceScopedStatus : expired ? 'stale' : scopedNotice ? 'unverified' : advisory?.conflict ? 'conflicting' : advisoryAllowed ? advisory!.status
        : applicabilityUnverified ? 'unverified' : freshness.status,
      acceptedGameplayCandidateCount: gameplayCandidates.length,
      ...(sourceScopedDelivery || freshness.classification !== 'stable' ? { applicabilityStatus,
        gameplayEvidenceStatus: !sourceScopedDelivery && freshness.usable && gameplaySelected && !scopedNotice ? 'freshness_verified' as const
          : applicabilityStatus === 'stale' ? 'stale' as const : hasGameplayEvidence ? 'accepted_transient' as const : 'unverified' as const } : {}),
      ...(!sourceScopedDelivery && !suppliedStableGuide && freshness.verifiedAsOf && !applicabilityUnverified ? { verifiedAsOf: freshness.verifiedAsOf } : {}),
      ...(!sourceScopedDelivery && freshness.effectivePatch ? { effectivePatch: freshness.effectivePatch } : {}),
      ...(!sourceScopedDelivery && freshness.effectiveBuild ? { effectiveBuild: freshness.effectiveBuild } : {}), qualification };
    const currentnessReason = resolveGamingHybridCurrentnessReason({ classification: freshness.classification,
      freshnessStatus: freshness.status, hasGameplayEvidence, reasons: freshness.reasons });
    if (advisory?.conflict) return discovery(context, workflow, { ...body,
      evidenceSelected: false, applicabilityStatus: 'conflicting', reason: 'CONFLICTING_CURRENTNESS' }, hasGameplayEvidence);
    // Only the current release will do for this request. An older guide is no answer to it, and the reader is told that there is one.
    const onlyHistorical = v2 && !freshness.usable && !sourceScopedDelivery && hasGameplayEvidence && freshness.status !== 'conflicting'
      && freshness.classification !== 'live_status' && requiresGamingLiveCurrentness(workflow.pipeline);
    if ((!freshness.usable && !advisory && !sourceScopedDelivery) || !gameplaySelected) return discovery(context, workflow,
      { ...body, ...(onlyHistorical ? { qualification: [gamingHistoricalGuideNotice(evidence.filter(item => gameplayIds.has(item.id)), now), body.qualification]
        .filter(Boolean).join(' ').slice(0, 1_000) } : {}), reason: !knowledge.evidence?.length ? 'COVERAGE_INSUFFICIENT'
        : currentnessReason ?? freshness.reasons[0] ?? 'CURRENT_APPLICABILITY_UNVERIFIED' }, hasGameplayEvidence);
    // Quality of individual documents is insufficient: judge the actual retained
    // set after freshness exclusions and the existing context/chunk budgets.
    const clearStartedAt = deps.now();
    usable.claimCorroboration = assessGamingClaimCorroboration({ game: input.game, edition: workflow.pipeline.edition,
      platform: input.platform, requestedVersion: input.requestedVersion, prompt: workflow.pipeline.prompt, mode: input.mode,
      sources: usable.sources.map(source => {
        const acquired = evidence.find(item => item.url === source.url);
        return { sourceId: source.sourceId, sourceUrl: source.url, game: acquired?.game ?? source.game,
          edition: acquired?.edition ?? source.edition, patch: acquired?.patch ?? source.patchVersion,
          platforms: acquired?.platforms, identityVerified: source.clearSourceAssessment?.gates.identity === 'verified',
          applicabilityVerified: !sourceScopedDelivery && source.clearSourceAssessment?.gates.compatibility === 'verified',
          evidenceUnits: usable.evidence?.filter(chunk => chunk.sourceId === source.sourceId).flatMap(chunk => chunk.evidenceUnits ?? []) };
      }) });
    const corroborationCorrelations = createGamingSourceEvaluation({ submittedIndex: 0, requestId: context.requestId,
      traceId: context.traceId, workflowId: workflow.id });
    logger.info('gaming.claim.corroboration', { requestId: corroborationCorrelations.requestId,
      traceId: corroborationCorrelations.traceId, workflowId: corroborationCorrelations.workflowId,
      policyVersion: usable.claimCorroboration.policyVersion, familyRegistryVersion: usable.claimCorroboration.familyRegistryVersion,
      familyRegistryHash: usable.claimCorroboration.familyRegistryHash, status: usable.claimCorroboration.status,
      reasonCodes: usable.claimCorroboration.reasonCodes, claimCount: usable.claimCorroboration.claims.length,
      counts: Object.fromEntries(['independently_corroborated', 'single_source', 'conflicting', 'unverified'].map(status =>
        [status, usable.claimCorroboration!.claims.filter(claim => claim.status === status).length])) });
    const clearEvidenceAssessment = assessGamingClearEvidence({ ...workflow.pipeline, game: input.game }, usable, {
      freshness, freshnessEvidence: evidence.filter(item => selected.has(item.id)),
      identityVerified: true, actorScopeHash: workflow.actor, now, allowAdvisoryFreshness: Boolean(advisory),
      allowSourceScopedDelivery: sourceScopedDelivery, ...(v2 ? { requireRequestCoverage: true } : {}),
      ...(semanticLane ? { evidenceReading: true } : {})
    });
    logger.info('gaming.clear.evidence.completed', {
      requestId: context.requestId, workflowId: workflow.id,
      rubricVersion: clearEvidenceAssessment.rubricVersion, profile: clearEvidenceAssessment.profile,
      policyProfile: clearEvidenceAssessment.policyProfile, subjectHash: clearEvidenceAssessment.subjectHash,
      assessmentMethod: clearEvidenceAssessment.assessmentMethod, assessmentStatus: clearEvidenceAssessment.assessmentStatus,
      dimensionScores: Object.fromEntries(Object.entries(clearEvidenceAssessment.dimensionScores).map(([key, value]) => [key, value.score])),
      overall: clearEvidenceAssessment.overall, decision: clearEvidenceAssessment.decision,
      reasonCodes: clearEvidenceAssessment.findings.map(finding => finding.code), blockingFindingCount: clearEvidenceAssessment.blockingFindings.length,
      elapsedMs: deps.now() - clearStartedAt, budgetOutcome: 'within_existing_selection_budget'
    });
    // Identity, security, provenance, applicability, freshness and contradiction
    // findings block both lanes. Claim support that only the word-overlap
    // measure left open is decided by the semantic verdict on the answer.
    const supportPending = gamingClaimSupportPending(clearEvidenceAssessment);
    if (clearEvidenceAssessment.decision !== 'accept' && !(semanticLane && supportPending)) {
      // Nothing admitted can support a gameplay claim. The wording-based lane had already reached that outcome.
      if (lexicalExit && gamingGameplayEvidenceMissing(clearEvidenceAssessment)
        && clearEvidenceAssessment.blockingFindings[0]?.code === 'QUESTION_COVERAGE_INSUFFICIENT') {
        semanticLaneEvent('returned', 'NO_GAMEPLAY_EVIDENCE');
        return lexicalExit();
      }
      const unaccepted = body;
      const exit = () => discovery(context, workflow, {
        ...unaccepted, evidenceSelected: false, reason: clearEvidenceAssessment.blockingFindings[0]?.code ?? 'COVERAGE_INSUFFICIENT'
      });
      return supportPending ? routeToSemanticLane(exit, 'CLAIM_SUPPORT_PENDING') ?? exit() : exit();
    }
    if (pendingClarification) return clarification(workflow, body, pendingClarification);
    if (!freshness.usable && !advisoryAllowed && !sourceScopedDelivery) return discovery(context, workflow,
      { ...body, evidenceSelected: false, reason: currentnessReason ?? freshness.reasons[0] ?? 'CURRENT_APPLICABILITY_UNVERIFIED' }, hasGameplayEvidence);
    if (v2 && requiredUrls.some(url => !acceptedCandidates.some(candidate =>
      candidate.document.requestedUrl === url
        && usable.sources.some(source => source.sourceId === candidate.candidateId && source.url === candidate.publicUrl)
        && usable.evidence?.some(chunk => chunk.sourceId === candidate.candidateId && chunk.text.trim()))))
      return discovery(context, workflow, { ...body, evidenceSelected: false, coverageSatisfied: false,
        missingCoverage: ['required_supplied_guide'], gapAssessmentStatus: 'assessed', reason: 'REQUIRED_SUPPLIED_GUIDE_NOT_SELECTED' });
    usable.clearEvidenceAssessment = clearEvidenceAssessment;
    const article = requiredArticle ? acceptedCandidates.find(item => item.publicUrl === requiredArticle
      && selected.has(item.candidateId) && usable.evidence?.some(chunk => chunk.sourceId === item.candidateId
        && chunk.revisionId === item.contentHash && chunk.publicUrl === requiredArticle)) : undefined;
    const index = releaseIndex && acceptedCandidates.find(item => item.candidateId === releaseIndex.id);
    const reviewGamingClaim = releaseIndex && index && article && finalCoverage && freshness.status === 'current'
      && workflow.evidenceExpiresAt !== undefined
      ? createGamingPatchClaimReview(workflow.pipeline, usable, finalCoverage, releaseIndex, article,
        Math.min(workflow.evidenceExpiresAt, article.expiresAt, index.expiresAt), deps.now) : undefined;
    const gamingPatchSelection = reviewGamingClaim && releaseIndex && article && finalCoverage
      ? createGamingPatchSelection(workflow.pipeline, usable, finalCoverage, releaseIndex, article, reviewGamingClaim) : undefined;
    // The closed report prints single changes. A question that it cannot serve is read and reviewed like any other.
    if (patchReport && !gamingPatchSelection) {
      const reviewed = routeToSemanticLane(() => discovery(context, workflow, { ...body, evidenceSelected: false, coverageSatisfied: false,
        reason: 'QUESTION_COVERAGE_INSUFFICIENT' }), 'CLOSED_SELECTION_UNAVAILABLE');
      if (reviewed) return reviewed;
    }
    const requireGameplay = v2 && !semanticLane && !patchReport && !sourceScopedDelivery && (requiresGamingBoundExecution(workflow.pipeline)
      || freshness.usable && input.semanticAssistance?.version === 'gaming-semantic-v2' && requiresGamingGameplaySelection(workflow.pipeline));
    const gamingGameplaySelection = requireGameplay && finalCoverage
      ? createGamingGameplaySelection(workflow.pipeline, usable, finalCoverage, scopedNotice, gamingEvidenceValidationMode() !== 'legacy') : undefined;
    if (requireGameplay && !gamingGameplaySelection) {
      const unselected = body;
      const exit = () => discovery(context, workflow, { ...unselected,
        evidenceSelected: false, coverageSatisfied: false, reason: 'QUESTION_COVERAGE_INSUFFICIENT' });
      return routeToSemanticLane(exit, 'CLOSED_SELECTION_UNAVAILABLE') ?? exit();
    }
    const ordinaryCoverage = v2 && !gamingGameplaySelection && !reviewGamingClaim && !gamingPatchSelection ? finalCoverage : undefined;
    const evidenceClaimCoverage = ordinaryCoverage && (sourceScopedDelivery || requiresGamingEvidenceClaims(workflow.pipeline, usable, ordinaryCoverage))
      ? ordinaryCoverage : undefined;
    const documentedOverviewCoverage = ordinaryCoverage && usable.sources.length === 1 && documentedPatch
      && isGamingBroadOverview(workflow.pipeline, ordinaryCoverage)
      ? ordinaryCoverage : undefined;
    const preparedKnowledge = { knowledge: { ...usable, sourceKnown: body.sourceKnown },
      ...(evidenceClaimCoverage ? { evidenceClaimCoverage } : {}),
      ...(documentedOverviewCoverage ? { documentedOverviewCoverage } : {}),
      ...(ordinaryCoverage ? { passageSelectionCoverage: ordinaryCoverage } : {}),
      ...(gamingGameplaySelection ? { gamingGameplaySelection } : {}),
      ...(gamingPatchSelection ? { gamingPatchSelection } : {}),
      ...(reviewGamingClaim ? { reviewGamingClaim } : {}),
      interpretation: workflow.researchInterpretation,
      current: freshness.usable && !scopedNotice, allowSourceScopedDelivery: sourceScopedDelivery, qualification, scopedNotice, actorScopeHash: workflow.actor, advisoryFreshnessAllowed: advisoryAllowed,
      ...(ordinaryCoverage && { verifyTypedCoverageAtDelivery: true }),
      ...(semanticLane ? { semanticLane: true } : {}),
      // A part that these pages leave open may stand on another one. An answer without it waits until no search is left.
      ...(v2 ? { searchRemaining: planDiscovery(workflow, { ...body, coverageSatisfied: false, missingCoverage: [], gapAssessmentStatus: 'assessed',
        reason: 'QUESTION_COVERAGE_INSUFFICIENT' }).permitted } : {}),
      ...(v2 ? { requireRequestCoverage: true, suppliedGuides: projectGamingHybridSuppliedGuides({ requiredUrls: workflow.pipeline.guideUrls ?? [],
        accepted: acceptedCandidates, knowledge: usable, actorScopeHash: createHash('sha256').update(context.actorKey, 'utf8').digest('hex'),
        workflowId: workflow.id, now: deps.now() }) } : {}) };
    if (v2) context.signal?.throwIfAborted();
    if (v2 && deps.now() - workflow.createdAt >= Math.min(LIMITS.workflowTtlMs,
      GAMING_FRESHNESS_DEFAULTS[classifyGamingQuestionFreshness(workflow.pipeline)]))
      return failure(context, 'WORKFLOW_EXPIRED', 409, workflow);
    workflow.pendingDiscovery = undefined;
    workflow.answerKnowledge = usable;
    await validateAuthority(context, workflow, usable);
    const generated = await deps.generate(workflow.pipeline, preparedKnowledge);
    await validateAuthority(context, workflow, usable);
    const unstated = v2 ? (generated.data as typeof generated.data & GamingUnstatedPartsCarrier)[GAMING_UNSTATED_PARTS] : undefined;
    const response = !v2 && advisoryAllowed && !generated.data.response.includes(advisory!.qualification)
      ? `${advisory!.qualification}\n\n${generated.data.response}` : generated.data.response;
    if (generated.data.fallbackReason || generated.data.grounding?.groundingStatus !== 'grounded'
      || !generated.data.response.trim() || response.length > 18_000
      || (advisoryAllowed || scopedNotice) && (v2 && gamingEvidenceValidationMode() !== 'legacy'
        ? gamingClaimsBeyondEvidence(generated.data.response, usable, gamingAnswerClaimsVerifiedCurrentness)
        : gamingAnswerClaimsVerifiedCurrentness(generated.data.response))) {
      // The final selection read the selected passages and reported the
      // question unanswered in them. That is a coverage gap like any other.
      if (unstated?.conflict) return discovery(context, workflow, { ...body, evidenceSelected: false, coverageSatisfied: false,
        reason: 'CONTRADICTORY_EVIDENCE' });
      // The reading found the player's own guide to be about something else, as admission does for a guide it rejects.
      if (unstated?.suppliedGuideOutOfScope) return discovery(context, workflow, { ...body, evidenceSelected: false, coverageSatisfied: false,
        missingCoverage: ['required_supplied_guide'], gapAssessmentStatus: 'assessed', reason: 'REQUIRED_SUPPLIED_GUIDE_NOT_SELECTED' });
      if (unstated && !unstated.notice && generated.data.fallbackReason === 'GAMING_ANSWER_REJECTED')
        return discovery(context, workflow, { ...body, ...(unstated.outOfScope ? { evidenceSelected: false } : {}), coverageSatisfied: false,
          missingCoverage: gamingUnansweredPartLabels(unstated.parts, input.question), gapAssessmentStatus: 'assessed', reason: 'QUESTION_COVERAGE_INSUFFICIENT' });
      // A withheld answer is reported as such. Only a provider failure is an outage.
      const reason = v2 && generated.data.fallbackReason === 'GAMING_ANSWER_REJECTED' ? 'INVALID_GENERATED_ANSWER'
        : generated.data.fallbackReason || !v2 ? resolveGamingGenerationFailureReason({
          fallbackReason: generated.data.fallbackReason, evidenceSelected: body.evidenceSelected
        }) : 'INVALID_GENERATED_ANSWER';
      return { status: 503, body: { ...body, ...(v2 ? { nextAction: 'stop' as const } : {}), reason } };
    }
    const binding = (generated.data as typeof generated.data & GamingPresentedAnswerCarrier)[GAMING_PRESENTED_ANSWER];
    const judged = binding?.factualIntegrity === 'semantic_evidence_v1';
    // Only a patch report printed from the publisher's release is delivered
    // without the two reviews. A printed procedure needs them like any other
    // answer. The legacy mode alone delivers it as printed.
    const readingRequired = gamingEvidenceValidationMode() !== 'legacy';
    const reviewRequired = readingRequired && !gamingPatchSelection;
    const printedProcedure = binding?.factualIntegrity === 'gameplay_selection_v1';
    if (reviewRequired && !judged || judged && response !== generated.data.response) {
      return { status: 503, body: { ...body, nextAction: 'stop', reason: 'INVALID_GENERATED_ANSWER' } };
    }
    if (v2 || judged) {
      const finalPipelineEvidenceAssessment = assessGamingClearEvidence({ ...workflow.pipeline, game: input.game }, usable,
        { actorScopeHash: workflow.actor, allowAdvisoryFreshness: advisoryAllowed, allowVersionScope: Boolean(scopedNotice) && !sourceScopedDelivery,
          allowSourceScopedDelivery: sourceScopedDelivery, requireRequestCoverage: v2, ...(semanticLane ? { evidenceReading: true } : {}) });
      // Pending claim support is admissible only beside the current verdict checked below.
      const admitted = finalPipelineEvidenceAssessment.decision === 'accept'
        || semanticLane && judged && gamingClaimSupportPending(finalPipelineEvidenceAssessment);
      if (!admitted || !hasBoundGamingPresentedAnswer(generated.data)
        || binding?.contextFingerprint !== finalPipelineEvidenceAssessment.contextFingerprint
        || binding.evidenceSubjectHash !== finalPipelineEvidenceAssessment.subjectHash)
        return { status: 503, body: { ...body, nextAction: 'stop', reason: 'INVALID_GENERATED_ANSWER' } };
      if (v2) assertGamingHybridEvidenceMembership(usable, acceptedCandidates,
        { actorKey: context.actorKey, workflowId: workflow.id, now: deps.now(), semanticEvidence: semanticLane,
        evidenceReading: readsGamingEvidence(workflow.pipeline) });
      // A failed presentation binding must never get another chance under
      // the looser paraphrase comparison used for unbound guide prose.
      const evidenceClaimsUsed = binding.factualIntegrity === 'evidence_claims_v1';
      const claimsBound = evidenceClaimsUsed
        && (binding.claimDelivery === 'VERIFIED' || binding.claimDelivery === 'PARTIAL');
      const requiresClaimBinding = evidenceClaimCoverage || evidenceClaimsUsed;
      // A current semantic approval has already evaluated every cited span. Do
      // not regrade its wording. Missing or drifted proof cannot fall back.
      const decisions = !judged && !printedProcedure && !gamingGameplaySelection && !requiresClaimBinding && finalCoverage
        ? assessGamingAnswerCoverage(response, workflow.pipeline, usable, finalCoverage, releaseIndex, article,
          gamingAnswerQualifications(workflow.pipeline, usable, advisoryAllowed ? qualification : undefined, scopedNotice),
          undefined, binding.typedCoverageDeferred === true) : undefined;
      if (readingRequired && !hasCurrentGamingReading(binding.evidenceReading, { input: workflow.pipeline, knowledge: usable,
        assessment: finalPipelineEvidenceAssessment, sources: generated.data.sources }))
        return { status: 503, body: { ...body, nextAction: 'stop', reason: 'INVALID_GENERATED_ANSWER' } };
      if (judged ? !hasCurrentGamingJudgment(binding.judgeProof, {
        input: workflow.pipeline, answer: response, knowledge: usable, assessment: finalPipelineEvidenceAssessment,
        sources: generated.data.sources
      }) || Boolean(gamingGameplaySelection && !gamingGameplaySelection.matchesDelivery(response))
        : gamingGameplaySelection ? !gamingGameplaySelection.matchesDelivery(response)
        : requiresClaimBinding ? !claimsBound
        : !printedProcedure && !hasGamingAnswerClaimCoverage(decisions ?? [])) {
        if (decisions) deps.onCoverageRejected?.(decisions);
        return { status: 503, body: { ...body, coverageSatisfied: false, nextAction: 'stop', reason: 'INVALID_GENERATED_ANSWER' } };
      }
      if (gamingHybridCitationTargets(response).some(url => !usable.sources.some(source => source.url === url))
        || generated.data.sources.some(source => !usable.sources.some(selectedSource => source.url === selectedSource.url
        && (source.sourceId === undefined || source.sourceId === selectedSource.sourceId))))
        return { status: 503, body: { ...body, nextAction: 'stop', reason: 'INVALID_GENERATED_CITATIONS' } };
      if (scopedNotice && !response.split(/\r?\n\r?\n/u).includes(scopedNotice)
        || qualification && !response.includes(qualification) && advisoryAllowed && !response.includes(advisory!.qualification))
        return { status: 503, body: { ...body, nextAction: 'stop', reason: 'REQUIRED_QUALIFICATION_MISSING' } };
      if (sourceEditionQualifications.some(warning => !response.includes(warning)))
        return { status: 503, body: { ...body, nextAction: 'stop', reason: 'REQUIRED_QUALIFICATION_MISSING' } };
    }
    workflow.pendingDiscovery = undefined;
    const presentation: NonNullable<GamingHybridResponse['answer']> = { response, sources: generated.data.sources.slice(0, 8).map(source => ({
      url: source.url, title: source.title, sourceId: source.sourceId, patchVersion: source.patchVersion, fetchedAt: source.fetchedAt })),
      provenance: 'arcanos-trinity', requestId: body.requestId };
    if (!expired && Number.isFinite(periodEnd)) historicalNoticeDeadlines.set(presentation, periodEnd);
    const reason = v2 && binding?.claimDelivery === 'PARTIAL' ? 'ACCEPTED_PARTIAL_EVIDENCE' : 'ACCEPTED_EVIDENCE';
    // A part that the evidence leaves open is named in the answer and beside it. Without a name nobody knows which part that is, or whether there is one.
    const reported = reason === 'ACCEPTED_PARTIAL_EVIDENCE' && unstated?.notice && response.includes(unstated.notice) ? unstated : undefined;
    // The reviews found every other part of the request answered by the selected evidence.
    const answered = semanticLane ? { coverageSatisfied: true, missingCoverage: [], gapAssessmentStatus: 'assessed' as const,
      requirementSupport: [{ requirement: 'requested answer', candidateIds: body.selectedCandidateIds ?? [],
        evidenceIds: body.selectedEvidenceIds ?? [] }] } : {};
    return { status: 200, body: { ...body, ...answered, ...(reported ? { coverageSatisfied: false, missingCoverage: reported.parts.slice(0, 12),
      gapAssessmentStatus: reported.parts.length ? 'assessed' as const : 'unknown' as const, qualification: [reported.notice, body.qualification].filter(Boolean).join(' ').slice(0, 1_000) } : {}),
      state: 'answer_ready', nextAction: 'answer', reason, answer: presentation } };
  }
  function conversationDecision(input: GamingPipelineInput, prompt = gamingUnquotedText(input.prompt)): string | undefined {
    return resolveGamingUserDecisionGap({ ...input, prompt,
      constraints: input.constraints?.flatMap(value => value.split('; ')) }).clarification;
  }

  // Only a direct instruction to ask first warrants skipping generation. Use
  // the player's words for the missing detail. Trinity handles indirect wording.
  function askFirstQuestion(prompt: string): string | undefined {
    const ask = /(?:^|[.!?;\n])\s*(?:(first|before [^,.!?;\n]{1,80})[,:]?\s+)?(?:please\s+)?ask me (?:about )?(?:my |which |what )([\p{L}\p{N} ’'-]{1,60}?)(?: I (prefer|use|want|like))?(?:( before\b| first(?=[.!?,;]|$))|[.!?]|$)/iu.exec(prompt);
    if (!ask || !(ask[1] || ask[4]) || /\bafter\b/iu.test(ask[2])) return;
    const subject = ask[2].trim();
    return ask[3] ? 'Which ' + subject + ' do you ' + ask[3].toLowerCase() + '?' : 'What is your ' + subject + '?';
  }

  /** A reply that holds no doubt, no denial, no question and no wish about the form of the answer. */
  function answersInOtherWords(reply: string): boolean {
    const origins = resolveGamingPlayerContext({}, reply).contextOrigins;
    return /[\p{L}\p{N}]/u.test(reply) && !/\?|n['’]t\b|\b(?:yes|no|not|never|or|undecided|unsure|maybe|unknown|dunno|idk|h+m+|whichever|whatever|either|neither|both|any(?:thing)?|nothing|but|except|hate|dislike|boring|bad|worse|worst|avoid|you\s+(?:choose|pick|decide))\b/iu.test(reply)
      && origins?.spoilerTolerance !== 'question' && origins?.answerDepth !== 'question';
  }

  function answersConversationQuestion(question: string, reply: string, explicitRole: boolean, interpretation?: string): boolean {
    const value = gamingUnquotedText(reply).trim();
    const { choices, binary } = conversationReplyOptions(question);
    if (/^(?:yes|no)[.!]?$/iu.test(value)) return binary;
    if (!value || /\?|\b(?:undecided|unsure|maybe|unknown|not sure|don['’]t know|or)\b/iu.test(value)) return false;
    if (choices) return gamingSelectedPreference(choices, [value]);
    // The reply must itself contribute player context. A new interpretation
    // alone cannot answer a question. Leave unfamiliar labels and mixed
    // preferences intact for the existing Trinity turn.
    return value.split(/[,;]|\bbut\b/iu).some(part => {
      const fragment = part.trim();
      if (!/[\p{L}\p{N}]/u.test(fragment) || /^(?:no|not|never|yes|ok|please)\b/iu.test(fragment)) return false;
      const context = resolveGamingPlayerContext({}, fragment);
      if (context.contextOrigins?.spoilerTolerance === 'question' || context.contextOrigins?.answerDepth === 'question'
        || /\b(?:spoilers?|format|bullets?|paragraphs?)\b/iu.test(fragment)) return false;
      if (/\b(?:what|which) level\b/iu.test(question)) return /\d/u.test(fragment);
      if (/^I (?:don['’]t |do not )?(?:prefer|like|want|enjoy|use|play|avoid|dislike)\s+\S/iu.test(fragment)) return true;
      if (/\b(?:is|am|are|was|were|you|your)\b|['’]s\b/iu.test(fragment)) return false;
      // An unfamiliar short label can be echoed in the new frontend reading
      // or the question. Require the actual reply, never an invented value.
      const words = gamingLexicalTokens(fragment);
      const offered = question.split(':')[1] ?? '';
      const contextWords = new Set(gamingLexicalTokens(offered + ' ' + (interpretation ?? '')));
      if (words.length && words.every(word => contextWords.has(word))) return true;
      return !/^I\b/iu.test(fragment) && (explicitRole || !interpretation || words.length > 1);
    });
  }

  async function answerConversation(context: GamingHybridCallContext, workflow: Workflow): Promise<GamingHybridResult> {
    const body = base(context, workflow);
    const prompt = gamingUnquotedText(workflow.input.question);
    const askFirst = workflow.revision === 0 && askFirstQuestion(prompt);
    if (askFirst) return clarification(workflow, body, askFirst);
    const decision = conversationDecision(workflow.pipeline, prompt);
    if (decision) return clarification(workflow, body, decision);
    const generated = await deps.generate(workflow.pipeline);
    const { response, sources, fallbackReason } = generated.data;
    if (fallbackReason || sources.length || checkGamingConversationalAnswerIntegrity(response)) {
      const reason = fallbackReason && fallbackReason !== 'GAMING_ANSWER_REJECTED'
        ? resolveGamingGenerationFailureReason({ fallbackReason, evidenceSelected: false }) : 'INVALID_GENERATED_ANSWER';
      return { status: 503, body: { ...body, reason, nextAction: 'stop' } };
    }
    // A single request for missing player context can be the entire Trinity
    // result. Guidance with a follow-up or a rhetorical question stays intact.
    const question = response.trim();
    const playerQuestion = /^(?=[^.!?\r\n]*\byou(?:r)?\b)(?:what|which|where|how|when|would you prefer|(?:do|are|have) you)\b[^.!?\r\n]+\?$/iu;
    if (question.length <= 1_000 && playerQuestion.test(question)
      && !/\b(?:what|which|example|(?:write|suggest|give me) (?:a|one))\s+question\b/iu.test(prompt))
      return clarification(workflow, body, question);
    return { status: 200, body: { ...body, state: 'answer_ready', nextAction: 'answer', reason: 'CONVERSATIONAL_ANSWER',
      freshnessStatus: 'not_applicable', answer: {
        response, sources: [], provenance: 'arcanos-trinity', requestId: body.requestId, grounding: 'model_knowledge'
      } } };
  }

  function runOnce(workflow: Workflow, key: string, payload: unknown, context: GamingHybridCallContext,
    work: () => Promise<GamingHybridResult>): Promise<GamingHybridResult> {
    const digest = hash(payload);
    const existing = workflow.operations.get(key);
    if (existing?.hash !== undefined && existing.hash !== digest) return Promise.resolve(failure(context, 'IDEMPOTENCY_CONFLICT', 409, workflow));
    if (existing && !existing.retryable) return existing.promise.then(result => currentResponse(context, workflow, result));
    const v2 = workflow.input.contractVersion === GAMING_HYBRID_V2_CONTRACT_VERSION;
    const clarificationOperations = v2
      ? [...workflow.operations.keys()].filter(operationKey => operationKey.startsWith('clarify:')).length : 0;
    const clarificationOperation = v2 && key.startsWith('clarify:');
    // Five material context decisions and three supported preferences have their
    // own bounded allowance, preserving the existing acquisition/storage ceiling.
    if (clarificationOperation ? clarificationOperations >= 8 : workflow.operations.size - clarificationOperations >= 6)
      return Promise.resolve(failure(context, 'SUBMISSION_LIMIT_REACHED', 429, workflow));
    const promise = Promise.resolve().then(() => protect(context, workflow, work)).then(result => {
      if (workflow.input.contractVersion !== GAMING_HYBRID_V2_CONTRACT_VERSION && (result.status >= 500 || result.status === 429)) {
        const operation = workflow.operations.get(key);
        if (operation) operation.retryable = true;
      }
      return result;
    });
    workflow.operations.set(key, { hash: digest, promise });
    return promise;
  }
  async function discoverForQuery(context: GamingHybridCallContext, workflow: Workflow, initial: GamingHybridResult): Promise<GamingHybridResult> {
    if (workflow.pipeline.conversation || workflow.input.contractVersion !== GAMING_HYBRID_V2_CONTRACT_VERSION
      || !getEnvBoolean('ARCANOS_GAMING_HYBRID_BACKEND_DISCOVERY_ENABLED', false)
      || workflow.pipeline.guideUrls?.length) return initial;
    const generationReserveMs = backendGenerationReserveMs(workflow.pipeline.mode);
    if (generationReserveMs === undefined) return initial;
    return protect(context, workflow, async () => {
      let result = initial;
      // Each iteration uses a grant already issued by answer(), and submits through
      // the same actor/revision/idempotency/accounting gate as host URL hints.
      for (let round = 0; round < GAMING_HYBRID_V2_LIMITS.discoveryRounds; round += 1) {
        if (workflow.closed || result.body.nextAction !== 'search'
          || result.body.discovery?.type !== 'gameplay_evidence' || !result.body.discovery.continuationRequired
          || workflow.round > 0 && !result.body.discovery.replacementAllowed) break;
        const remainingMs = getRequestRemainingMs();
        const automaticWorkMs = remainingMs === null ? null : Math.max(0, remainingMs - generationReserveMs);
        // Return the already-issued host grant rather than close this workflow
        // through an HTTP timeout after spending its acquisition allowance.
        if (automaticWorkMs !== null && automaticWorkMs <= 0) break;
        const revision = workflow.revision;
        const key = `backend-search:${revision}`;
        if (workflow.activeOperationKey) return failure(context, 'SUBMISSION_IN_PROGRESS', 409, workflow);
        workflow.activeOperationKey = key;
        const searchAbort = automaticWorkMs === null ? undefined : createLinkedAbortController({
          timeoutMs: automaticWorkMs, parentSignal: context.signal });
        let discovered: Awaited<ReturnType<typeof deps.discover>>;
        try {
          discovered = await deps.discover({ game: workflow.input.game, prompt: redactString(workflow.input.question),
            mode: workflow.pipeline.mode, edition: workflow.pipeline.edition, platform: workflow.pipeline.platform,
            semanticTerms: workflow.pipeline.semanticTerms,
            currentArea: workflow.pipeline.currentArea, class: workflow.pipeline.class, constraints: workflow.pipeline.constraints,
            requestedVersion: workflow.input.requestedVersion,
            patchSensitive: classifyGamingQuestionFreshness(workflow.pipeline) !== 'stable'
              && !(workflow.input.requestedVersion && GAMING_HISTORICAL_SCOPE.test(workflow.input.question, workflow.pipeline[GAMING_QUESTION_READ])),
            queryVariants: true, refreshSearch: workflow.round > 0, signal: searchAbort?.signal ?? context.signal,
            excludedUrls: [...new Set([...workflow.submittedUrls, ...workflow.attemptedAcquisitionUrls])] });
        } finally {
          searchAbort?.cleanup();
          if (workflow.activeOperationKey === key) workflow.activeOperationKey = undefined;
        }
        context.signal?.throwIfAborted();
        if (deps.now() - workflow.createdAt >= Math.min(LIMITS.workflowTtlMs,
          GAMING_FRESHNESS_DEFAULTS[classifyGamingQuestionFreshness(workflow.pipeline)]))
          return failure(context, 'WORKFLOW_EXPIRED', 409, workflow);
        if (discovered.discoveryFailureReason) {
          // Host search remains available. A provider failure grants no acquisition
          // attempt and is never reported as a completed discovery or missing fact.
          return discovered.discoveryFailureReason === 'DISCOVERY_DISABLED' ? result
            : { ...result, body: { ...result.body, reason: discovered.discoveryFailureReason } };
        }
        const seen = new Set([...workflow.submittedUrls, ...workflow.attemptedAcquisitionUrls].map(candidateSubmissionUrl));
        const candidates = discovered.candidates.flatMap(candidate => {
          const admission = sanitizeGamingDiscoveryCandidateUrl(candidate.url);
          if (admission.rejected || !admission.url) return [];
          const url = candidateSubmissionUrl(admission.url);
          if (seen.has(url)) return [];
          seen.add(url);
          return [{ url: admission.url }];
        }).slice(0, result.body.discovery.nextSubmissionCandidateLimit ?? 0);
        if (!candidates.length) break;
        const afterSearchMs = getRequestRemainingMs();
        const acquisitionMs = afterSearchMs === null ? LIMITS.candidateTimeoutMs
          : Math.min(LIMITS.candidateTimeoutMs, Math.max(0, afterSearchMs - generationReserveMs));
        if (acquisitionMs <= 0) break;
        workflow.backendAcquisitionAllowanceMs = acquisitionMs;
        try {
          result = await api.candidates({ contractVersion: GAMING_HYBRID_V2_CONTRACT_VERSION,
            workflowId: workflow.id, expectedRevision: revision, idempotencyKey: key,
            discoveryType: 'gameplay_evidence', candidates }, context);
        } finally { workflow.backendAcquisitionAllowanceMs = undefined; }
      }
      return result;
    });
  }
  const api = {
    async query(payload: unknown, context: GamingHybridCallContext): Promise<GamingHybridResult> {
      const parsed = gamingHybridQuerySchema.safeParse(payload);
      const denied = admit(context, parsed.success ? parsed.data.contractVersion : gamingHybridRequestedContractVersion(payload)); if (denied) return denied;
      if (!parsed.success) return failure(context, 'INVALID_REQUEST', 400, undefined, gamingHybridRequestedContractVersion(payload));
      if (validateGamingPlayerContextInput(parsed.data)) return failure(context, 'INVALID_REQUEST', 400, undefined, parsed.data.contractVersion);
      // Where a reading of the evidence sees the question word for word, its words decide less before a page is read.
      const readsQuestion = gamingEvidenceValidationMode() !== 'legacy';
      const questionScope = parsed.data.contractVersion === GAMING_HYBRID_V2_CONTRACT_VERSION ? resolveGamingQuestionScope(parsed.data.question,
        readsQuestion && gamingApplicabilityScopeRequired(parsed.data, 'platform')) : {};
      // Canonicalize the effective request before idempotency and budget identity;
      // equivalent explicit fields and unambiguous question scope share the fences.
      const input = parsed.data.contractVersion === GAMING_HYBRID_V2_CONTRACT_VERSION
        ? gamingHybridQuerySchema.parse({ ...parsed.data,
          ...(!parsed.data.platform && questionScope.platform ? { platform: questionScope.platform } : {}),
          ...(!parsed.data.region && questionScope.region ? { region: questionScope.region } : {}) }) : parsed.data;
      if (validateGamingPlayerContextInput(input)) return failure(context, 'INVALID_REQUEST', 400, undefined, input.contractVersion);
      input.requestedVersion ??= input.version;
      const assistance = input.contractVersion === GAMING_HYBRID_V2_CONTRACT_VERSION ? input.semanticAssistance : undefined;
      if (assistance?.version === 'gaming-semantic-v2' && input.requestedVersion)
        input.requestedVersion = normalizeGamingVersionContext(input.requestedVersion);
      if (input.version && input.requestedVersion !== (assistance?.version === 'gaming-semantic-v2'
        ? normalizeGamingVersionContext(input.version) : input.version))
        return failure(context, 'VERSION_CONTEXT_CONFLICT', 400, undefined, input.contractVersion);
      const originalGuideUrls = input.contractVersion === GAMING_HYBRID_V2_CONTRACT_VERSION ? gamingHybridRequiredGuideUrls(input.question) : [];
      const suppliedUrls = !originalGuideUrls.length && assistance?.requiredSourceUrl
        ? [assistance.requiredSourceUrl] : originalGuideUrls;
      const admittedUrls = suppliedUrls.map(gamingHybridAdmittedSourceIdentity);
      if (admittedUrls.some(url => url === undefined))
        return failure(context, 'REQUIRED_SUPPLIED_GUIDE_UNAVAILABLE', 400, undefined, input.contractVersion);
      const guideUrls = [...new Set(admittedUrls.filter((url): url is string => url !== undefined))];
      if (guideUrls.length > 7)
        return failure(context, 'REQUIRED_SUPPLIED_GUIDE_LIMIT_EXCEEDED', 400, undefined, input.contractVersion);
      const contextSource = originalGuideUrls.length ? undefined : guideUrls[0];
      // Ignore negated lookup directives without altering the question or its supplied links.
      const sourceRequest = input.question.replace(
        /\b(?:do\s+not|don['’]t)\s+(?:(?:want|need)\s+(?:you\s+)?to\s+)?(?:use|check|read|consult|summari[sz]e|review|explain|analy[sz]e|look\s+up|find|locate|link)\s+/giu, ' ');
      if (input.contractVersion === GAMING_HYBRID_V2_CONTRACT_VERSION && !guideUrls.length
        && (assistance?.evidenceNeed === 'specific_source' || gamingRequestRefersToSpecificSource(sourceRequest, Boolean(assistance), readsQuestion))) {
        const missing = failure(context, 'SOURCE_LINK_REQUIRED', 400, undefined, input.contractVersion);
        missing.body.clarification = 'Which guide should I use? Please provide the link.';
        return missing;
      }
      const request = { game: input.game, prompt: input.question, mode: input.mode, ...(readsQuestion && input.contractVersion === GAMING_HYBRID_V2_CONTRACT_VERSION ? { [GAMING_QUESTION_READ]: true as const } : {}) };
      const versions = !assistance ? [] : readsQuestion ? gamingAskedVersions(request) : extractExplicitGamingVersions(request);
      if (versions.length > 1 && !readsQuestion) return failure(context, 'MULTI_VERSION_SCOPE_UNSUPPORTED', 400, undefined, input.contractVersion);
      if (versions.length && input.requestedVersion && !versions.includes(normalizeGamingVersionContext(input.requestedVersion)))
        return failure(context, 'VERSION_CONTEXT_CONFLICT', 400, undefined, input.contractVersion);
      if (versions.length === 1) input.requestedVersion ??= versions[0];
      const hint = assistance?.evidenceNeed;
      const explicitFreshness = resolveGamingFreshnessDisposition({ ...request, requestedVersion: input.requestedVersion }) === 'REQUIRED';
      // A version alone can accompany a current-patch request. Explicit historical
      // and live questions take precedence over conflicting frontend hints.
      const historical = GAMING_HISTORICAL_SCOPE.test(input.question.replace(/https?:\/\/\S+/giu, ' '), request[GAMING_QUESTION_READ]);
      const freshnessRequirement = !historical && !requiresGamingLiveCurrentness(request)
        && (hint === 'live_status' || hint === 'current_patch') ? hint : undefined;
      const research = !assistance || hint !== undefined || guideUrls.length > 0 || explicitFreshness || versions.length > 1
        || gamingRequestNeedsSources(sourceRequest);
      const interpretation = assistance?.interpretation;
      const conversation = research ? undefined : interpretation ? { interpretation: redactString(interpretation) } : {};
      // Retrieval and generation use the same screened reading. The original
      // payload remains the authority for the question and operation identity.
      const researchInterpretation = research ? gamingResearchInterpretation(assistance) : undefined;
      const structuredIntent = typeof researchInterpretation === 'object' ? researchInterpretation : undefined;
      const hints = structuredIntent
        ? [structuredIntent.topic, ...(structuredIntent.evidenceRequirements ?? []), structuredIntent.interpretation]
        : [typeof researchInterpretation === 'string' ? researchInterpretation : undefined];
      const semanticTerms = researchInterpretation ? gamingSemanticTerms(hints.filter((value): value is string => Boolean(value))) : undefined;
      // Only the player's own completion request can establish a procedure.
      // The goals may describe it in any language. Matching a topic alone is insufficient.
      let procedureFocus: string | undefined;
      const proposedTopic = assistance?.version === 'gaming-semantic-v2' ? assistance.topic : undefined;
      const topicKey = proposedTopic && gamingLexicalTokens(proposedTopic).join(' ');
      if (topicKey && structuredIntent?.topic && structuredIntent.evidenceRequirements?.length
        && gamingLexicalTokens(structuredIntent.topic).join(' ') === topicKey) {
        const requirements = buildGamingRequestRequirements({ ...request, procedureFocus: structuredIntent.topic });
        const title = requirements.length === 1 && requirements[0].completionTitle;
        if (title && gamingLexicalTokens(title).join(' ') === topicKey) procedureFocus = title;
      }
      const coverageIntent = resolveGamingCoverageIntent({ ...request, requestedVersion: input.requestedVersion, procedureFocus },
        structuredIntent?.topic, structuredIntent?.evidenceRequirements,
        { interpretation: structuredIntent?.interpretation, suppliedGuide: guideUrls.length > 0 });
      const key = hash([context.actorKey, input.idempotencyKey]);
      if (input.contractVersion === GAMING_HYBRID_V2_CONTRACT_VERSION && expiredQueries.has(key))
        return failure(context, 'WORKFLOW_EXPIRED', 409, undefined, input.contractVersion);
      const prior = queries.get(key);
      if (input.contractVersion === GAMING_HYBRID_V2_CONTRACT_VERSION && input.workflowId) {
        const workflow = own(input.workflowId, context);
        if (!workflow) return failure(context, 'WORKFLOW_UNAVAILABLE', 404, undefined, input.contractVersion);
        if (workflow.input.contractVersion !== input.contractVersion) return failure(context, 'PROTOCOL_VERSION_MISMATCH', 409, workflow);
        if (prior) {
          if (prior.workflowId !== workflow.id || prior.operation.hash !== hash(input)) return failure(context, 'IDEMPOTENCY_CONFLICT', 409, workflow);
          return prior.operation.promise.then(result => currentResponse(context, workflow, result));
        }
        if (workflow.closed) return failure(context, 'WORKFLOW_CLOSED', 409, workflow);
        if (workflow.activeOperationKey) return failure(context, 'SUBMISSION_IN_PROGRESS', 409, workflow);
        if (input.expectedRevision !== workflow.revision) return failure(context, 'STALE_WORKFLOW_REVISION', 409, workflow);
        if (workflow.last?.nextAction !== 'clarify') return failure(context, 'CLARIFICATION_NOT_PENDING', 409, workflow);
        const fields: Record<string, string[]> = {
          PLATFORM_REQUIRED: ['platform'], REGION_REQUIRED: ['region'], EDITION_REQUIRED: ['edition'],
          PROGRESS_POINT_REQUIRED: ['progressPoint', 'currentArea', 'lastCompletedObjective'],
          BUILD_GOAL_REQUIRED: ['class', 'role', 'constraints'], REQUEST_CLARIFICATION_REQUIRED: ['role', 'constraints']
        };
        const allowed = fields[workflow.last.reason] ?? [];
        // Only the tentative reading may change. Keep opt-in, source binding,
        // evidence need and the full idempotency payload immutable.
        const immutable = (value: GamingHybridQuery) => Object.entries(
          value.contractVersion === GAMING_HYBRID_V2_CONTRACT_VERSION && value.semanticAssistance
            ? { ...value, semanticAssistance: { ...value.semanticAssistance, interpretation: undefined } } : value)
          .filter(([field]) => !['idempotencyKey', 'workflowId', 'expectedRevision', ...allowed].includes(field))
          .sort(([left], [right]) => left.localeCompare(right));
        const slot = conversation ? compactReplySlot(workflow.input) : undefined;
        const prefix = slot === undefined ? undefined : workflow.input.constraints![slot] + '; ';
        const amended = slot === undefined ? undefined : input.constraints?.[slot];
        const suffix = prefix && amended?.startsWith(prefix) ? amended.slice(prefix.length) : undefined;
        if (hash(immutable(input)) !== hash(immutable(workflow.input))
          || allowed.some(field => field !== 'constraints' && workflow.input[field as keyof GamingHybridQuery] !== undefined
            && input[field as keyof GamingHybridQuery] !== workflow.input[field as keyof GamingHybridQuery])
          || workflow.input.constraints?.some((constraint, index) => input.constraints?.[index] !== constraint && !(index === slot && suffix)))
          return failure(context, 'QUERY_CONTEXT_CONFLICT', 409, workflow);
        const playerContext = resolveGamingPlayerContext(input, input.question);
        const pipeline: GamingPipelineInput = { ...workflow.pipeline, ...playerContext, semanticTerms, edition: resolveGamingRequestEdition({ ...workflow.pipeline, ...input, prompt: input.question }),
          ...(conversation ? { conversation: { ...conversation, clarified: true } } : {}),
          region: input.region, requestedVersion: input.requestedVersion };
        const decision = (request: GamingPipelineInput) => conversation
          ? conversationDecision(request) : resolveGamingUserDecisionGap(request).clarification;
        const pending = decision(workflow.pipeline);
        if (pending && workflow.last.reason === 'REQUEST_CLARIFICATION_REQUIRED' && workflow.last.clarification === pending) {
          if (pending === decision(pipeline)) {
            // Where a reading sees the reply, one in the player's own words answers the question as well as an option does.
            const replies = [...(pipeline.constraints?.slice(workflow.pipeline.constraints?.length ?? 0) ?? []), ...(pipeline.role !== workflow.pipeline.role && pipeline.role ? [pipeline.role] : [])];
            if (!pipeline[GAMING_QUESTION_READ] || replies.length !== 1 || !answersInOtherWords(replies[0]))
              return failure(context, 'CLARIFICATION_UNRESOLVED', 409, workflow);
            pipeline[GAMING_ANSWERED_CHOICES] = [...(pipeline[GAMING_ANSWERED_CHOICES] ?? []), pending];
          }
        } else if (conversation) {
          const replies = suffix ? [suffix] : pipeline.constraints?.slice(workflow.pipeline.constraints?.length ?? 0) ?? [];
          const roleReply = pipeline.role !== workflow.pipeline.role ? pipeline.role : undefined;
          if (roleReply) replies.push(roleReply);
          const updated = conversation.interpretation !== workflow.pipeline.conversation?.interpretation
            ? conversation.interpretation : undefined;
          if (replies.length !== 1 || !answersConversationQuestion(workflow.last.clarification ?? '', replies[0], !!roleReply, updated))
            return failure(context, 'CLARIFICATION_UNRESOLVED', 409, workflow);
        }
        const operationKey = `clarify:${input.idempotencyKey}`;
        workflow.activeOperationKey = operationKey;
        const promise = runOnce(workflow, operationKey, input, context, async () => {
          workflow.revision += 1;
          workflow.input = input;
          workflow.pipeline = pipeline;
          workflow.researchInterpretation = researchInterpretation;
          if (pipeline.conversation) return answerConversation(context, workflow);
          const retained = workflow.currentnessSubmission ?? workflow.candidateSubmission;
          let knowledge = retained?.knowledge ?? workflow.knowledge;
          if (!knowledge) return failure(context, 'EVIDENCE_REVALIDATION_REQUIRED', 409, workflow);
          if (workflow.accepted.length) {
            const selected = selectGamingHybridAcceptedEvidence({ ...workflow.pipeline, game: workflow.input.game }, workflow.accepted,
              { actorKey: context.actorKey, workflowId: workflow.id, now: deps.now(), evidenceReading: readsGamingEvidence(workflow.pipeline) });
            const acceptedIds = new Set(workflow.accepted.map(candidate => candidate.candidateId));
            knowledge = { ...knowledge, ...selected, sourceKnown: knowledge.sourceKnown,
              sources: [...selected.sources, ...knowledge.sources.filter(source => !acceptedIds.has(source.sourceId))],
              evidence: [...(selected.evidence ?? []), ...(knowledge.evidence ?? []).filter(chunk => !acceptedIds.has(chunk.sourceId))] };
          }
          const result = await answer(context, workflow, knowledge, retained?.freshness);
          result.body.candidates ??= workflow.candidateDecisions ?? workflow.last?.candidates;
          return result;
        }).finally(() => { if (workflow.activeOperationKey === operationKey) workflow.activeOperationKey = undefined; });
        queries.set(key, { workflowId: workflow.id, operation: { hash: hash(input), promise } });
        return promise;
      }
      if (prior) {
        if (prior.operation.hash !== hash(input)) return failure(context, 'IDEMPOTENCY_CONFLICT', 409, undefined, input.contractVersion);
        if (input.contractVersion === GAMING_HYBRID_V2_CONTRACT_VERSION || !prior.operation.retryable) return prior.operation.promise.then(result => {
          const workflow = workflows.get(prior.workflowId);
          return workflow ? currentResponse(context, workflow, { ...result, body: workflow.last ?? result.body }) : failure(context, 'WORKFLOW_UNAVAILABLE', 404, undefined, input.contractVersion);
        });
        const retained = workflows.get(prior.workflowId);
        if (retained?.knowledge && prior.operation.generationTimedOutWithEvidence) {
          // A client retry resumes this payload-bound generation operation. Reassess
          // the retained evidence under its original age/TTL before another attempt.
          const knowledge = retained.knowledge;
          const operation: Operation = { hash: prior.operation.hash, promise: Promise.resolve().then(() =>
            protect(context, retained, () => answer(context, retained, knowledge))).then(result => {
            if (result.status >= 500 || result.status === 429) {
              operation.retryable = true;
              operation.generationTimedOutWithEvidence = result.body.reason === 'PROVIDER_TIMEOUT_WITH_EVIDENCE';
            }
            return result;
          }) };
          prior.operation = operation;
          return operation.promise;
        }
        workflows.delete(prior.workflowId);
      }
      if (assistance?.version === 'gaming-semantic-v2' &&
        /\b(?:in|for)\s+the\s+game\s|https?:\/\//iu.test(input.question)) {
        const authoredText = gamingUnquotedText(input.question);
        if (/\b(?:do\s+not|don['’]t|must\s+not|never)\s+(?:use|read|check|consult|cite|follow)\s+(?:(?:this|that|the)\s+)?(?:(?:guide|article|source|link)\s*:?\s*)?(?:<|\[[^\]\n]{1,120}\]\()?https?:\/\//iu.test(authoredText))
          return clarifyNewQuery(context, input.contractVersion, 'GUIDE_SOURCE_CONTEXT_CONFLICT',
            'Which guide should I use? Please send the gameplay question with the sources you want me to use.');
        // Honor a literal game declaration. Incidental references and player
        // locations cannot select another game.
        const questionText = authoredText.replace(/https?:\/\/\S+/giu, ' ');
        const scope = /\b(?:in|for)\s+the\s+game\s+([^.!?;,\n]{1,120})[.!?]?\s*$/iu.exec(questionText);
        const statedGame = scope && !gamingGameDeclarationExcluded(questionText.slice(0, scope.index), readsQuestion)
          ? resolveGamingRegistryGame(scope[1]) : undefined;
        if (statedGame && !gamingRegistrySourceGameMatchesRequest(statedGame.name, input.game))
          return clarifyNewQuery(context, input.contractVersion, 'GAME_CONTEXT_CONFLICT', 'Which game should the gameplay question cover?');
      }
      if (assistance?.version === 'gaming-semantic-v2' && guideUrls.length && gamingGuideHandoffNeedsQuestion(input.question, input.game, readsQuestion))
        return clarifyNewQuery(context, input.contractVersion, 'GUIDE_GAMEPLAY_QUESTION_REQUIRED',
          'What gameplay question should I answer from the guide? Include the link with your question.');
      const actor = hash(context.actorKey);
      const budgetKey = queryBudgetKey(actor, input, conversation, contextSource);
      const retainedId = budgets.get(budgetKey);
      const retained = retainedId ? workflows.get(retainedId) : undefined;
      if (retained) {
        const incomingContext = resolveGamingPlayerContext(input, input.question);
        // Shared acquisition budgets do not make answers interchangeable across
        // freshness modes or spoiler/depth preferences. Keep the original workflow
        // intact and withhold its answer when the effective request has changed.
        if (input.mode !== retained.pipeline.mode || incomingContext.spoilerMode !== retained.pipeline.spoilerMode
          || incomingContext.answerDepth !== retained.pipeline.answerDepth
          || freshnessRequirement !== retained.pipeline.freshnessRequirement)
          return failure(context, 'QUERY_CONTEXT_CONFLICT', 409, retained);
        // A new key or a changed storage policy cannot create more search operations.
        // The original storage policy remains authoritative for this retained workflow.
        const operation = [...queries.values()].find(entry => entry.workflowId === retained.id)?.operation;
        if (operation) {
          const promise = retained.last?.ingestion ? protect(context, retained, async () => {
            return answer(context, retained, await loadStoredKnowledge(context, retained));
          }) : operation.promise.then(result => currentResponse(context, retained,
            { ...result, body: retained.last ?? result.body }));
          queries.set(key, { workflowId: retained.id, operation: { hash: hash(input), promise } });
          return promise;
        }
      }
      if (workflows.size >= LIMITS.workflows || [...workflows.values()].filter(item => item.actor === actor).length >= LIMITS.workflowsPerActor)
        return failure(context, 'WORKFLOW_CAPACITY_REACHED', 429, undefined, input.contractVersion);
      const playerContext = resolveGamingPlayerContext(input, input.question);
      if (!parsed.data.platform && questionScope.platform)
        playerContext.contextOrigins = { ...playerContext.contextOrigins, platform: 'question' };
      // The changes of a patch are first reported from the publisher's own list, without a reading. That report needs the old questions.
      const read = input.contractVersion === GAMING_HYBRID_V2_CONTRACT_VERSION && research && readsGamingEvidence({ ...request, guideUrls, auditEnabled: false })
        && gamingSemanticLaneEligible(request) ? { [GAMING_QUESTION_READ]: true as const } : {};
      const workflow: Workflow = { id: randomUUID(), actor, budgetKey, createdAt: deps.now(), input, researchInterpretation,
        revision: 0, acquisitionWorkMs: 0, submittedUrls: new Set(), attemptedAcquisitionUrls: new Set(),
        round: 0, currentnessRound: 0, accepted: [], operations: new Map(),
        pipeline: { ...playerContext, game: input.game, prompt: input.question, ...(semanticTerms?.length ? { semanticTerms } : {}),
          ...(procedureFocus ? { procedureFocus } : {}),
          ...(coverageIntent ? { coverageIntent } : {}),
          mode: input.mode, requestedVersion: input.requestedVersion, region: input.region, edition: resolveGamingRequestEdition({ ...input, ...read }),
          ...read, guideUrls, auditEnabled: false, ...(freshnessRequirement ? { freshnessRequirement } : {}),
          ...(conversation ? { conversation } : {}) } };
      workflows.set(workflow.id, workflow);
      budgets.set(budgetKey, workflow.id);
      const promise = protect(context, workflow, async () => {
        if (conversation) return answerConversation(context, workflow);
        return answer(context, workflow, await loadStoredKnowledge(context, workflow));
      }).then(result => discoverForQuery(context, workflow, result)).then(result => {
        if (input.contractVersion !== GAMING_HYBRID_V2_CONTRACT_VERSION && (result.status >= 500 || result.status === 429)) {
          const entry = queries.get(key);
          if (entry) {
            entry.operation.retryable = true;
            entry.operation.generationTimedOutWithEvidence = result.body.reason === 'PROVIDER_TIMEOUT_WITH_EVIDENCE';
          }
        }
        return result;
      });
      queries.set(key, { workflowId: workflow.id, operation: { hash: hash(input), promise } });
      return promise;
    },
    async candidates(payload: unknown, context: GamingHybridCallContext): Promise<GamingHybridResult> {
      const parsed = gamingHybridCandidatesSchema.safeParse(payload);
      const denied = admit(context, parsed.success ? parsed.data.contractVersion : gamingHybridRequestedContractVersion(payload)); if (denied) return denied;
      if (!parsed.success) return failure(context, 'INVALID_REQUEST', 400, undefined, gamingHybridRequestedContractVersion(payload));
      const input = parsed.data;
      const workflow = own(input.workflowId, context);
      if (!workflow) return failure(context, 'WORKFLOW_UNAVAILABLE', 404, undefined, input.contractVersion);
      if (input.contractVersion !== workflow.input.contractVersion) return failure(context, 'PROTOCOL_VERSION_MISMATCH', 409, workflow);
      const v2 = input.contractVersion === GAMING_HYBRID_V2_CONTRACT_VERSION;
      const operationKey = `candidates:${input.idempotencyKey}`;
      const existing = workflow.operations.get(operationKey);
      if (v2 && !existing) {
        if (workflow.closed) return failure(context, 'WORKFLOW_CLOSED', 409, workflow);
        if (workflow.activeOperationKey) return failure(context, 'SUBMISSION_IN_PROGRESS', 409, workflow);
        if (input.expectedRevision !== workflow.revision) return failure(context, 'STALE_WORKFLOW_REVISION', 409, workflow);
        // A candidate without a grant cannot consume or close a pending clarification.
        if (workflow.last?.nextAction === 'clarify')
          return failure(context, input.discoveryType === 'currentness_verification' ? 'CURRENTNESS_LIMIT_REACHED' : 'DISCOVERY_LIMIT_REACHED', 409, workflow);
      }
      const anticipatedDiscovery = input.discoveryType ?? workflow.pendingDiscovery;
      if (v2 && !existing && anticipatedDiscovery === 'gameplay_evidence') {
        const urls = input.candidates.map(candidate => candidateSubmissionUrl(candidate.url));
        if (urls.some(url => workflow.submittedUrls.has(url))) return failure(context, 'CANDIDATE_URL_ALREADY_SUBMITTED', 409, workflow);
        if (workflow.submittedUrls.size + new Set(urls).size > GAMING_HYBRID_V2_LIMITS.totalCandidateUrls
          || workflow.acquisitionWorkMs >= GAMING_HYBRID_V2_LIMITS.totalCandidateTimeoutMs)
          return failure(context, 'ACQUISITION_BUDGET_EXHAUSTED', 409, workflow);
      }
      const discoveryType: DiscoveryType = input.discoveryType
        ?? (workflow.currentnessOperationKey === input.idempotencyKey ? 'currentness_verification'
          : workflow.candidateOperationKey === input.idempotencyKey ? 'gameplay_evidence'
            : workflow.pendingDiscovery ?? 'gameplay_evidence');
      const reservedOperation = v2 && !existing;
      if (reservedOperation) workflow.activeOperationKey = operationKey;
      return runOnce(workflow, operationKey, input, context, async () => {
        const currentness = discoveryType === 'currentness_verification';
        const submission = currentness ? workflow.currentnessSubmission : workflow.candidateSubmission;
        if (submission?.key === input.idempotencyKey) {
          const result = await answer(context, workflow, submission.knowledge, submission.freshness);
          result.body.candidates = submission.decisions;
          return candidateAcquisitionOutcome(result, result.body.candidates);
        }
        const attempt = resolveGamingHybridCandidateAttempt({ operationKey: currentness ? workflow.currentnessOperationKey : workflow.candidateOperationKey,
          requestedKey: input.idempotencyKey, round: currentness ? workflow.currentnessRound : workflow.round,
          nextAction: workflow.pendingDiscovery === 'currentness_verification' ? 'verify_currentness'
            : workflow.pendingDiscovery === 'gameplay_evidence' ? 'search' : undefined,
          expectedAction: currentness ? 'verify_currentness' : 'search',
          maxRounds: currentness ? LIMITS.currentnessRounds : gamingHybridLimitsForVersion(workflow.input.contractVersion).discoveryRounds });
        if (attempt === 'deny') return failure(context, currentness ? 'CURRENTNESS_LIMIT_REACHED' : 'DISCOVERY_LIMIT_REACHED', 409, workflow);
        if (currentness && workflow.accepted.some(item => item.expiresAt <= deps.now()
          || item.workflowId !== undefined && item.workflowId !== workflow.id
          || item.actorScopeHash !== undefined && item.actorScopeHash !== createHash('sha256').update(context.actorKey, 'utf8').digest('hex')))
          return failure(context, 'EVIDENCE_REVALIDATION_REQUIRED', 409, workflow);
        if (v2 && attempt === 'begin') {
          if (!currentness) {
            const urls = input.candidates.map(candidate => candidateSubmissionUrl(candidate.url));
            if (urls.some(url => workflow.submittedUrls.has(url))) return failure(context, 'CANDIDATE_URL_ALREADY_SUBMITTED', 409, workflow);
            if (workflow.submittedUrls.size + new Set(urls).size > GAMING_HYBRID_V2_LIMITS.totalCandidateUrls
              || workflow.acquisitionWorkMs >= GAMING_HYBRID_V2_LIMITS.totalCandidateTimeoutMs)
              return failure(context, 'ACQUISITION_BUDGET_EXHAUSTED', 409, workflow);
            for (const url of urls) workflow.submittedUrls.add(url);
          }
          workflow.revision += 1;
          workflow.pendingDiscovery = undefined;
        }
        if (attempt === 'begin') {
          // Charge before yielding. A failed acquisition can resume only this payload-bound
          // operation; alternative submissions cannot spend another discovery round.
          if (currentness) {
            workflow.currentnessRound += 1; workflow.currentnessOperationKey = input.idempotencyKey;
            logger.info('gaming.currentness.operation_started', { requestId: context.requestId, workflowId: workflow.id,
              round: workflow.currentnessRound, maxRounds: LIMITS.currentnessRounds, candidateCount: input.candidates.length });
          }
          else { workflow.round += 1; workflow.candidateOperationKey = input.idempotencyKey; }
        }
        const acquisitionStartedAt = deps.now();
        const acquisitionAllowanceMs = v2 && !currentness ? Math.min(LIMITS.candidateTimeoutMs,
          workflow.backendAcquisitionAllowanceMs ?? LIMITS.candidateTimeoutMs,
          Math.max(0, GAMING_HYBRID_V2_LIMITS.totalCandidateTimeoutMs - workflow.acquisitionWorkMs)) : LIMITS.candidateTimeoutMs;
        let evaluated: Awaited<ReturnType<typeof deps.evaluateCandidates>>;
        let chargedAcquisitionMs = 0;
        // The protected reader can notify twice for one hop. Only previous
        // submissions are excluded; currentness revalidation remains permitted.
        const previousAcquisitionUrls = v2 && !currentness ? new Set(workflow.attemptedAcquisitionUrls) : undefined;
        try {
          evaluated = await deps.evaluateCandidates({ ...workflow.pipeline, game: workflow.input.game,
            region: workflow.input.region, candidates: input.candidates, discoveryType,
            ...(v2 ? { protocolVersion: GAMING_HYBRID_V2_CONTRACT_VERSION } : {}) },
          { ...context, workflowId: workflow.id, storagePolicy: workflow.input.storagePolicy,
            retainUnverified: workflow.input.storagePolicy === 'ask_before_store',
            ...(readsGamingEvidence(workflow.pipeline) ? { evidenceReading: true } : {}),
            ...(v2 ? { onRequestUrl: (url: string) => {
              const admission = sanitizeGamingDiscoveryCandidateUrl(url);
              if (admission.url && !admission.rejected) {
                const identity = candidateSubmissionUrl(admission.url);
                if (previousAcquisitionUrls?.has(identity)) throw new Error('Source acquisition was already attempted.');
                workflow.attemptedAcquisitionUrls.add(identity);
              }
            } } : {}),
            ...(v2 ? { maxElapsedMs: acquisitionAllowanceMs } : {}) });
          chargedAcquisitionMs = Math.max(0, evaluated.acquisitionWorkMs ?? deps.now() - acquisitionStartedAt);
        } finally {
          if (v2 && !currentness) workflow.acquisitionWorkMs += Math.max(chargedAcquisitionMs, deps.now() - acquisitionStartedAt);
        }
        if (v2) context.signal?.throwIfAborted();
        workflow.authorityBindings = [...(workflow.authorityBindings ?? []), ...gamingHybridAuthorityBindings(evaluated.accepted)];
        evaluated.knowledge.sources.forEach(source => { source.origin = 'live'; });
        const retainedChars = [...workflows.values()].flatMap(item => [...item.accepted, ...(item.retained ?? [])])
          .reduce((total, item) => total + item.document.text.length, 0);
        const { retainArtifacts, decisions } = projectGamingHybridCandidateRetention({ retainedChars,
          candidateChars: [...evaluated.accepted, ...(evaluated.retained ?? [])].reduce((total, item) => total + item.document.text.length, 0), decisions: evaluated.decisions });
        if (retainArtifacts) {
          workflow.accepted = [...workflow.accepted, ...evaluated.accepted];
          workflow.retained = [...(workflow.retained ?? []), ...(evaluated.retained ?? [])];
        }
        const artifacts = retainArtifacts ? workflow.accepted : [...workflow.accepted, ...evaluated.accepted];
        const prior = v2 ? workflow.currentnessSubmission?.knowledge ?? workflow.candidateSubmission?.knowledge ?? workflow.knowledge
          : currentness ? workflow.candidateSubmission?.knowledge ?? workflow.knowledge : workflow.knowledge;
        // Retain only bounded evidence/freshness for answer retries when full artifacts
        // do not fit. Their candidate IDs must never advertise a storage handle.
        const { knowledge: combined, freshness: candidateFreshness } = projectGamingHybridCandidateEvidence({
          prior, knowledge: evaluated.knowledge, acceptedFreshness: evaluated.accepted.map(item => item.freshness),
          priorFreshness: v2 ? workflow.currentnessSubmission?.freshness ?? workflow.candidateSubmission?.freshness
            : currentness ? workflow.candidateSubmission?.freshness : undefined,
          currentnessEvidence: evaluated.currentnessEvidence
        });
        if (v2) {
          const retained = selectGamingHybridAcceptedEvidence({ ...workflow.pipeline, game: workflow.input.game }, artifacts,
            { actorKey: context.actorKey, workflowId: workflow.id, now: deps.now(), evidenceReading: readsGamingEvidence(workflow.pipeline) });
          // Re-select complete backend artifacts so incomplete accepted documents
          // remain available to complement recovery. Retention capacity never
          // bypasses full-pool conflict inspection for transient artifacts.
          combined.materialConflict ||= retained.materialConflict;
          combined.structuralConflictAssessmentUnavailable ||= retained.structuralConflictAssessmentUnavailable;
          const retainedSourceIds = new Set(retained.sources.map(source => source.sourceId));
          combined.sources = [...retained.sources, ...combined.sources.filter(source => !retainedSourceIds.has(source.sourceId))];
          combined.evidence = [...(retained.evidence ?? []), ...(combined.evidence ?? []).filter(chunk => !retainedSourceIds.has(chunk.sourceId))];
        }
        if (v2 && !currentness) workflow.candidateDecisions = [...(workflow.candidateDecisions ?? []), ...decisions].slice(0, GAMING_HYBRID_V2_LIMITS.totalCandidateUrls);
        const publicDecisions = v2 && !currentness ? workflow.candidateDecisions! : decisions;
        const nextSubmission = { key: input.idempotencyKey, knowledge: combined, decisions: publicDecisions, freshness: candidateFreshness,
          ...(evaluated.currentnessFailureBlocksAdvisory ? { currentnessFailureBlocksAdvisory: true } : {}) };
        if (currentness) workflow.currentnessSubmission = nextSubmission;
        else workflow.candidateSubmission = nextSubmission;
        const result = await answer(context, workflow, combined, candidateFreshness, artifacts);
        result.body.candidates = publicDecisions;
        if (v2 && !retainArtifacts && result.body.discovery && result.body.nextAction !== 'stop') {
          workflow.pendingDiscovery = undefined;
          result.body.nextAction = 'stop'; result.body.reason = 'ARTIFACT_CAPACITY_REACHED';
          result.body.discovery.continuationRequired = false; result.body.discovery.replacementAllowed = false;
          result.body.discovery.recoveryRemaining = 0; result.body.discovery.nextSubmissionCandidateLimit = 0;
        }
        if (v2 && result.body.discovery) {
          const failures = decisions.filter(decision => decision.url && decision.decision === 'rejected'
            && decision.reasonCodes.some(reason => ['SOURCE_INACCESSIBLE', 'SOURCE_FETCH_FAILED', 'SOURCE_TIMEOUT'].includes(reason)));
          result.body.discovery.acquisitionHints = failures.slice(0, 6).map(decision => ({ scope: 'url' as const,
            target: decision.url!, reasonCode: decision.reasonCodes[0], observedAt: new Date(deps.now()).toISOString(),
            expiresAt: new Date(workflow.createdAt + Math.min(LIMITS.workflowTtlMs,
              GAMING_FRESHNESS_DEFAULTS[classifyGamingQuestionFreshness(workflow.pipeline)])).toISOString() }));
        }
        return candidateAcquisitionOutcome(result, publicDecisions);
      }).finally(() => { if (reservedOperation && workflow.activeOperationKey === operationKey) workflow.activeOperationKey = undefined; });
    },
    async ingest(payload: unknown, context: GamingHybridCallContext): Promise<GamingHybridResult> {
      const parsed = gamingHybridIngestionSchema.safeParse(payload);
      const denied = admit(context, parsed.success ? parsed.data.contractVersion : gamingHybridRequestedContractVersion(payload)); if (denied) return denied;
      if (!parsed.success) return failure(context, 'INVALID_REQUEST', 400, undefined, gamingHybridRequestedContractVersion(payload));
      const input = parsed.data;
      const workflow = own(input.workflowId, context);
      if (!workflow) return failure(context, 'WORKFLOW_UNAVAILABLE', 404, undefined, input.contractVersion);
      if (input.contractVersion !== workflow.input.contractVersion) return failure(context, 'PROTOCOL_VERSION_MISMATCH', 409, workflow);
      return runOnce(workflow, `ingest:${input.idempotencyKey}`, input, context, async () => {
        if (workflow.input.storagePolicy === 'transient_only' || input.storagePolicy === 'transient_only') return failure(context, 'STORAGE_POLICY_DENIED', 403, workflow);
        if (input.storagePolicy !== workflow.input.storagePolicy) return failure(context, 'STORAGE_POLICY_MISMATCH', 403, workflow);
        const candidates = [...workflow.accepted, ...(workflow.retained ?? [])].filter(item => input.candidateIds.includes(item.candidateId));
        if (candidates.length !== new Set(input.candidateIds).size) return failure(context, 'CANDIDATE_UNAVAILABLE', 404, workflow);
        const result = await deps.ingest({ candidates, storagePolicy: input.storagePolicy, confirmed: input.confirmStore,
          idempotencyKey: input.idempotencyKey }, { ...context, canStore: context.canStore === true,
          canAutoStore: context.canAutoStore ?? getEnvBoolean('ARCANOS_GAMING_HYBRID_AUTO_STORE_APPROVED', false) });
        if (!result.payload.ok || !('ingestionId' in result.payload)) {
          const failed = failure(context, result.payload.error?.code ?? 'INGESTION_UNAVAILABLE', result.statusCode, workflow);
          failed.body = { ...(workflow.last ?? failed.body), ...failed.body, ...(workflow.answer ? { answer: workflow.answer, evidenceSelected: true } : {}) };
          return failed;
        }
        const ingestion = result.payload;
        const terminalFailure = ['failed', 'cancelled', 'expired'].includes(ingestion.status);
        const resultRequired = ['completed', 'completed_with_errors'].includes(ingestion.status);
        // A deduplicated submission can return an already terminal job. Only the
        // status result's per-source extraction outcomes establish saved knowledge.
        const state = terminalFailure || resultRequired
          ? workflow.answer ? 'answer_ready' : terminalFailure ? 'temporarily_unavailable' : 'ingestion_pending'
          : 'ingestion_pending';
        const nextAction = terminalFailure ? workflow.answer ? 'answer' : 'stop' : 'poll_ingestion';
        const reason = terminalFailure ? `INGESTION_${ingestion.status.toUpperCase()}`
          : resultRequired ? 'INGESTION_RESULT_REQUIRED'
            : ingestion.status === 'running' ? 'INGESTION_PROCESSING' : 'INGESTION_QUEUED';
        return { status: result.statusCode, body: { ...(workflow.last ?? base(context, workflow)), requestId: context.requestId ?? randomUUID(),
          ...(workflow.answer ? { answer: workflow.answer, evidenceSelected: true } : {}),
          state, nextAction, reason,
          ingestion: { ingestionId: ingestion.ingestionId, status: ingestion.status,
            statusUrl: `/gpt-access/gaming/sources/ingestions/${ingestion.ingestionId}`, maxPolls: LIMITS.polls } } };
      });
    }
  };
  return api;
}

export const gamingHybridWorkflow = createGamingHybridWorkflow();
