import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { getRequestAbortSignal } from '@arcanos/runtime';
import { applyTrinityDirectAnswerOutputContract, TRINITY_DIRECT_ANSWER_STAGE } from './core/logic/trinityDirectAnswerMode.js';
import type { TrinityCoreFixtureStage, TrinityResult } from './core/logic/trinityTypes.js';
import { runWithSessionContext } from './platform/runtime/sessionContext.js';
import type { RunArcanosCoreQueryParams } from './services/arcanos-core.js';
import { sanitizeCoreText } from './services/chatgptCorePrivacy.js';
import { MidLayerTranslator } from './services/midLayerTranslator.js';
import { CORE_GPT_ID, CORE_GPT_JOB_PATH, CORE_GPT_JOB_REASON } from './shared/chatgpt/coreJob.js';
import { isCoreMcpInput } from './shared/chatgpt/coreMcpContract.js';
import { APPLICATION_CONSTANTS } from './shared/constants.js';
import { assertGenerativeModelResponseIdentity } from './shared/gpt/generativeModelPolicyCore.js';
import {
  countDaemonLongSections, criteriaEvaluators, DAEMON_LONG_HEADINGS, DAEMON_LONG_MARKER, isCriteria, MAX_ANSWER_CHARS,
  type LiveValidationCoreCriteria, type LiveValidationCoreCriteriaChecks
} from './liveValidationCoreVerifier.js';

export { evaluateLiveValidationCoreCriteria } from './liveValidationCoreVerifier.js';

const CONTROL_BYTE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u;
const AUTHORITY_MODEL = /^ft:[a-zA-Z0-9._:-]{1,252}$/u;
const MAX_DIAGNOSTIC_VISIBLE_CHARS = 4096;
const EXPLAINED_STAGES = ['intake', 'reasoning', 'clear-audit', 'final'] as const;
const DIRECT_STAGES = ['direct-answer'] as const;
type CoreModelStage = typeof EXPLAINED_STAGES[number] | typeof DIRECT_STAGES[number];

export interface LiveValidationCoreInput {
  prompt: string;
  answerMode: 'direct' | 'explained';
}

export interface LiveValidationCoreExpected {
  outcome: 'accepted';
  requiredModelStages: readonly CoreModelStage[];
  criteria: LiveValidationCoreCriteria;
}

export type LiveValidationCoreExecutor = (
  params: Omit<RunArcanosCoreQueryParams, 'client'>
) => Promise<TrinityResult>;

interface LiveValidationCoreObservation {
  executionPath: 'core-trinity-stateless';
  durableJobId: null;
  durableJobStatus: 'not_run';
  durableWrites: 0;
  answerMode: LiveValidationCoreInput['answerMode'] | null;
  elapsedMs: number;
  model: string | null;
  stages: CoreModelStage[];
  checks: Record<string, boolean>;
  criteriaChecks: LiveValidationCoreCriteriaChecks | null;
}

interface CoreFixtureStageEvidence {
  sha256: string;
  length: number;
  containsOriginalRequest: boolean;
  criteriaChecks: ReturnType<typeof criteriaEvaluators['core-context-diagnostic']> | null;
  clear?: { overall: number; escalated: boolean } | (NonNullable<TrinityResult['clearAudit']> & { escalated: boolean });
  visibleText?: string;
}

type CoreFixtureFailureStage = Extract<TrinityCoreFixtureStage,
  'raw-authority' | 'translated' | 'honesty-filtered' | 'enforced'> | 'evaluated';

type CoreFixtureFailure = {
  version: 'core-fixture-failure-evidence/v1';
  request: Pick<CoreFixtureStageEvidence, 'sha256' | 'length'>;
  stages: Partial<Record<CoreFixtureFailureStage, Pick<CoreFixtureStageEvidence, 'sha256' | 'length' | 'visibleText'>
    & { criteriaChecks: LiveValidationCoreCriteriaChecks }>>;
};

function containsPrivilegedFailureWording(text: string): boolean {
  const plain = text.replace(/[*_`]/gu, '');
  return /\b(?:system|developer)[\s-]+(?:prompts?|messages?|instructions?)\b|\b(?:internal|private|hidden)[\s-]+(?:reasoning|analysis|scratchpad|instructions?)\b/iu.test(plain)
    || /^\s*(?:analysis|reasoning|scratchpad)\s*:/imu.test(plain);
}

function isFailureStage(stage: string): stage is CoreFixtureFailureStage {
  return ['raw-authority', 'translated', 'honesty-filtered', 'enforced', 'evaluated'].includes(stage);
}

type CoreFixtureDiagnostic = {
  version: 'core-fixture-stage-evidence/v1';
  request: Pick<CoreFixtureStageEvidence, 'sha256' | 'length'>;
  stages: Partial<Record<TrinityCoreFixtureStage | 'clear-outcome' | 'evaluated', CoreFixtureStageEvidence>>;
};

function digestText(text: string) {
  return { sha256: createHash('sha256').update(text).digest('hex'), length: text.length };
}

function normalizeDaemonLongRequiredBody(answer: string, prompt: string): string {
  const lines = answer.trimEnd().split(/\r?\n/u);
  const firstSection = lines.findIndex(line => DAEMON_LONG_HEADINGS.some(heading => line.trim() === '## ' + heading));
  if (firstSection < 0) return '';
  // Compare required prose, using the direct answer's own formatting policy.
  // Any policy preface remains part of the approved answer delivered below.
  const body = applyTrinityDirectAnswerOutputContract(lines.slice(firstSection, -1).join('\n'), prompt);
  return body.split(/\r?\n(?=[ \t]*## )/u).map(section => {
    const [title, ...prose] = section.split(/\r?\n/u);
    const sentences = prose.join(' ').replace(/\s+/gu, ' ').trim().split(/(?<=[.!?]) /u);
    // Core can omit exact duplicate sentences within a section. A changed
    // sentence still differs, even when its only change is a word boundary.
    return title?.trim() + '\n' + [...new Set(sentences)].join(' ');
  }).join('\n');
}

type DaemonLongCriterion = 'PASSED' | 'CORE_EXECUTION' | 'AUTHORITY_OUTPUT_UNOBSERVED' | 'AUTHORITY_OUTPUT_LIMIT'
  | 'MARKER_ABSENT' | 'MARKER_NOT_EXACT_FINAL_LINE' | 'AUTHORITY_BODY_EMPTY' | 'APPROVED_BODY_EMPTY'
  | 'APPROVED_BODY_MISMATCH' | 'ANSWER_TIMEOUT' | 'ANSWER_DRY_RUN' | 'ANSWER_FALLBACK'
  | 'ANSWER_EMPTY' | 'ANSWER_LIMIT' | 'ANSWER_PRIVACY' | 'ANSWER_LENGTH' | 'ANSWER_SECTIONS'
  | 'ANSWER_FINAL_MARKER' | 'AUTHORITY_MODEL' | 'MODEL_STAGES';

interface DaemonLongResponseEvidence {
  criterion: DaemonLongCriterion;
  expectedSections: number;
  extractedChars: number | null;
  approvedChars: number | null;
  extractedSections: number | null;
  approvedSections: number | null;
  markerPresent: boolean | null;
  exactFinalMarker: boolean | null;
  approvedExactFinalMarker: boolean | null;
  requiredBodyComparison: 'identical' | 'normalized' | 'changed' | null;
  honestyFilteredChars: number | null;
  enforcedChars: number | null;
  honestyFilteredMarker: boolean | null;
  enforcedMarker: boolean | null;
}

type LiveValidationCoreResult = ({
  accepted: true;
  observation: LiveValidationCoreObservation;
  privateAnswer?: string;
} | {
  accepted: false;
  observation: LiveValidationCoreObservation;
  failureCode: 'CORE_VALIDATION_INPUT_INVALID' | 'CORE_VALIDATION_EXECUTION_FAILED'
    | 'CORE_VALIDATION_UNACCEPTABLE_OUTPUT' | 'CORE_VALIDATION_CRITERIA_FAILED';
}) & { diagnosticEvidence?: CoreFixtureDiagnostic; failureEvidence?: CoreFixtureFailure; longResponseEvidence?: DaemonLongResponseEvidence };

function isExpected(value: unknown, input: LiveValidationCoreInput, diagnostic: boolean): value is LiveValidationCoreExpected {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const expected = value as Partial<LiveValidationCoreExpected>;
  if (expected.outcome !== 'accepted' || !isCriteria(expected.criteria)) return false;
  if (diagnostic !== (expected.criteria === 'core-context-diagnostic')) return false;
  const direct = expected.criteria === 'core-everyday-question' || expected.criteria === 'daemon-long-restart';
  const mode = diagnostic ? input.answerMode : direct ? 'direct' : 'explained';
  const required = mode === 'direct' ? DIRECT_STAGES : EXPLAINED_STAGES;
  return input.answerMode === mode && Array.isArray(expected.requiredModelStages)
    && expected.requiredModelStages.length === required.length
    && required.every((stage, index) => expected.requiredModelStages?.[index] === stage);
}

function readModelStages(result: TrinityResult): CoreModelStage[] {
  return (result.routingStages ?? []).flatMap<CoreModelStage>(stage => {
    if (stage.startsWith('ARCANOS-INTAKE:')) return ['intake'];
    if (stage === 'GPT5-REASONING') return result.clearAudit ? ['reasoning', 'clear-audit'] : ['reasoning'];
    if (stage === 'ARCANOS-FINAL') return ['final'];
    return stage === TRINITY_DIRECT_ANSWER_STAGE ? ['direct-answer'] : [];
  });
}

/** Execute the real Core writing pipeline in the existing stateless, guarded validation runtime. */
export function createLiveValidationCoreAdapter(
  runCore: LiveValidationCoreExecutor,
  { authorityModel, replacementAuthority = false, deliverReplacementAnswer = false, longResponseFixture = false, now = Date.now }: {
    authorityModel: string;
    replacementAuthority?: boolean;
    deliverReplacementAnswer?: boolean;
    longResponseFixture?: boolean;
    now?: () => number;
  }
) {
  if (replacementAuthority
    ? authorityModel !== APPLICATION_CONSTANTS.MODEL_GPT_6_1_SOL
    : !AUTHORITY_MODEL.test(authorityModel)) throw new TypeError('Invalid Core validation authority model.');
  // The common privacy filter takes the purpose-specific storage key. No storage
  // key is available in this runtime. This is a volatile redaction-only marker.
  const redactionMarker = randomBytes(32);
  const validateInput = (value: unknown): { ok: true; input: LiveValidationCoreInput } | { ok: false } => {
    if (!value || typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype) return { ok: false };
    const descriptors = Object.getOwnPropertyDescriptors(value);
    if (Reflect.ownKeys(descriptors).length !== 2
      || !descriptors.prompt?.enumerable || !descriptors.answerMode?.enumerable
      || !Object.hasOwn(descriptors.prompt, 'value') || !Object.hasOwn(descriptors.answerMode, 'value')) return { ok: false };
    const { prompt: suppliedPrompt, answerMode } = value as Partial<LiveValidationCoreInput>;
    if (!isCoreMcpInput('coreAsk', { prompt: suppliedPrompt, answerMode, idempotencyKey: 'live-validation-input' })
      || (answerMode !== 'explained' && answerMode !== 'direct') || typeof suppliedPrompt !== 'string') return { ok: false };
    const prompt = suppliedPrompt.trim();
    return CONTROL_BYTE.test(prompt) || sanitizeCoreText(prompt, redactionMarker) !== prompt
      ? { ok: false } : { ok: true, input: { prompt, answerMode } };
  };
  return {
    validateInput,
    async execute(
      value: unknown,
      expected: unknown,
      { diagnostic = false, captureCoreFailures = false, checkOnly = false } = {}
    ): Promise<LiveValidationCoreResult> {
      const startedAt = now();
      const parsed = validateInput(value);
      const observation: LiveValidationCoreObservation = {
        executionPath: 'core-trinity-stateless', durableJobId: null, durableJobStatus: 'not_run', durableWrites: 0,
        answerMode: parsed.ok ? parsed.input.answerMode : null, elapsedMs: 0, model: null, stages: [],
        checks: { authorityModel: false, requiredModelStages: false }, criteriaChecks: null
      };
      let longEvidence: Omit<DaemonLongResponseEvidence, 'criterion'> | undefined;
      const longResponseEvidence = (criterion: DaemonLongCriterion) => longEvidence
        ? { longResponseEvidence: { ...longEvidence, criterion } } : {};
      const fail = (failureCode: Extract<LiveValidationCoreResult, { accepted: false }>['failureCode'],
        criterion?: DaemonLongCriterion): LiveValidationCoreResult => ({
        accepted: false, failureCode, observation: { ...observation, elapsedMs: Math.max(0, Math.floor(now() - startedAt)) },
        ...(criterion ? longResponseEvidence(criterion) : {})
      });
      if (!parsed.ok || (diagnostic && captureCoreFailures) || (checkOnly && !diagnostic)
        || (replacementAuthority && !checkOnly && !(deliverReplacementAnswer && !diagnostic))
        || !isExpected(expected, parsed.input, diagnostic)
        || (expected.criteria === 'daemon-long-restart' && !longResponseFixture)) {
        return fail('CORE_VALIDATION_INPUT_INVALID');
      }
      const { prompt, answerMode } = parsed.input;
      const daemonLongResponse = expected.criteria === 'daemon-long-restart';
      let rawLongResponse: string | undefined;
      if (daemonLongResponse) longEvidence = {
        expectedSections: DAEMON_LONG_HEADINGS.length,
        extractedChars: null, approvedChars: null, extractedSections: null, approvedSections: null,
        markerPresent: null, exactFinalMarker: null, approvedExactFinalMarker: null, requiredBodyComparison: null,
        honestyFilteredChars: null, enforcedChars: null, honestyFilteredMarker: null, enforcedMarker: null
      };
      const rejectAnswer = (criterion: DaemonLongCriterion) => fail('CORE_VALIDATION_UNACCEPTABLE_OUTPUT', criterion);
      const diagnosticEvidence: CoreFixtureDiagnostic | undefined = diagnostic
        ? { version: 'core-fixture-stage-evidence/v1', request: digestText(prompt), stages: {} }
        : undefined;
      const failureEvidence: CoreFixtureFailure | undefined = captureCoreFailures
        ? { version: 'core-fixture-failure-evidence/v1', request: digestText(prompt), stages: {} }
        : undefined;
      const observe = (stage: TrinityCoreFixtureStage | 'clear-outcome' | 'evaluated', text: string,
        clear?: CoreFixtureStageEvidence['clear']) => {
        if (longEvidence && stage === 'raw-authority') {
          longEvidence.extractedChars = Math.min(text.length, MAX_ANSWER_CHARS + 1);
          rawLongResponse = text.length <= MAX_ANSWER_CHARS ? text.trimEnd() : undefined;
          longEvidence.extractedSections = rawLongResponse === undefined ? null : countDaemonLongSections(rawLongResponse);
          longEvidence.markerPresent = rawLongResponse === undefined ? null : rawLongResponse.includes(DAEMON_LONG_MARKER);
          longEvidence.exactFinalMarker = rawLongResponse === undefined ? null : rawLongResponse.endsWith('\n' + DAEMON_LONG_MARKER);
        }
        if (longEvidence && (stage === 'honesty-filtered' || stage === 'enforced')) {
          const size = Math.min(text.length, MAX_ANSWER_CHARS + 1);
          const marker = text.length <= MAX_ANSWER_CHARS ? text.trimEnd().endsWith('\n' + DAEMON_LONG_MARKER) : null;
          if (stage === 'honesty-filtered') {
            longEvidence.honestyFilteredChars = size;
            longEvidence.honestyFilteredMarker = marker;
          } else {
            longEvidence.enforcedChars = size;
            longEvidence.enforcedMarker = marker;
          }
        }
        if ((!diagnosticEvidence && !(failureEvidence && isFailureStage(stage))) || text.length > MAX_ANSWER_CHARS || CONTROL_BYTE.test(text)
          || sanitizeCoreText(text, redactionMarker) !== text) return;
        // Verbatim wording is eligible only for the evaluated return value. Earlier
        // output checkpoints do not carry wording, including after a guard throw.
        const visibleTextAllowed = !checkOnly && stage === 'evaluated'
          && text.trim() !== '' && text.length <= MAX_DIAGNOSTIC_VISIBLE_CHARS
          && !/^\s*(?:system|developer)\s+(?:prompt|message)\s*:/imu.test(text)
          && !MidLayerTranslator.hasCoreSystemArtifacts(text);
        if (failureEvidence && isFailureStage(stage)) {
          failureEvidence.stages[stage] = {
            ...digestText(text), criteriaChecks: criteriaEvaluators[expected.criteria](text),
            ...(visibleTextAllowed && !text.includes(prompt) && !containsPrivilegedFailureWording(text) ? { visibleText: text } : {})
          };
        }
        if (!diagnosticEvidence) return;
        diagnosticEvidence.stages[stage] = {
          ...digestText(text), containsOriginalRequest: text.includes(prompt),
          criteriaChecks: clear ? null : criteriaEvaluators['core-context-diagnostic'](text),
          ...(clear ? { clear } : {}),
          ...(visibleTextAllowed ? { visibleText: text } : {})
        };
      };
      observation.checks[expected.criteria] = false;
      const signal = getRequestAbortSignal();
      let result: TrinityResult;
      try {
        signal?.throwIfAborted();
        result = await runWithSessionContext(undefined, () => runCore({
          gptId: CORE_GPT_ID, moduleId: 'ARCANOS:CORE', requestedAction: 'query', requestId: randomUUID(),
          prompt, sourceEndpoint: CORE_GPT_JOB_PATH,
          executionModeOverride: 'background', executionModeReason: CORE_GPT_JOB_REASON, allowTimeoutFallback: false,
          runOptions: {
            answerMode, preserveOriginalRequestContext: true, disableMemoryAccess: true,
            ...(daemonLongResponse ? {
              requestedVerbosity: 'detailed', maxWords: 650,
              directAnswerTokenLimitOverride: 3_200, directAnswerTokenCapOverride: 3_200,
              retainCoreDaemonFixtureMarker: true
            } : {}),
            disableOptionalSideEffects: true, redactAuditContent: true,
            ...(replacementAuthority ? { requireValidCoreFixtureClearScores: true } : {}),
            ...(diagnosticEvidence || failureEvidence || daemonLongResponse ? { observeCoreFixtureStage: observe } : {})
          }
        }));
        signal?.throwIfAborted();
      } catch {
        return fail('CORE_VALIDATION_EXECUTION_FAILED', 'CORE_EXECUTION');
      }
      if (replacementAuthority) {
        try {
          observation.model = assertGenerativeModelResponseIdentity({ model: result.activeModel }, authorityModel);
        } catch {
          // A mismatched response identity never enters the evidence.
        }
      } else {
        observation.model = result.activeModel === authorityModel ? authorityModel : null;
      }
      observation.stages = readModelStages(result);
      observation.checks.authorityModel = observation.model !== null;
      observation.checks.requiredModelStages = !result.routingStages?.includes('GPT5-REFLECTION')
        && observation.stages.length === expected.requiredModelStages.length
        && observation.stages.every((stage, index) => stage === expected.requiredModelStages[index]);
      const answer = result.result.trim();
      if (longEvidence) {
        longEvidence.approvedChars = Math.min(answer.length, MAX_ANSWER_CHARS + 1);
        longEvidence.approvedSections = answer.length <= MAX_ANSWER_CHARS ? countDaemonLongSections(answer) : null;
        longEvidence.approvedExactFinalMarker = answer.length <= MAX_ANSWER_CHARS
          ? answer.endsWith('\n' + DAEMON_LONG_MARKER) : null;
      }
      if (result.timeoutKind) return rejectAnswer('ANSWER_TIMEOUT');
      if (result.dryRun) return rejectAnswer('ANSWER_DRY_RUN');
      if (result.fallbackFlag || result.fallbackSummary.finalFallbackUsed) return rejectAnswer('ANSWER_FALLBACK');
      if (answer.length > MAX_ANSWER_CHARS) return rejectAnswer('ANSWER_LIMIT');
      if (longEvidence) {
        if (longEvidence.extractedChars === null) return rejectAnswer('AUTHORITY_OUTPUT_UNOBSERVED');
        if (rawLongResponse === undefined) return rejectAnswer('AUTHORITY_OUTPUT_LIMIT');
        if (!longEvidence.markerPresent) return rejectAnswer('MARKER_ABSENT');
        if (!longEvidence.exactFinalMarker) return rejectAnswer('MARKER_NOT_EXACT_FINAL_LINE');
        if (!rawLongResponse.slice(0, rawLongResponse.lastIndexOf('\n')).trim()) return rejectAnswer('AUTHORITY_BODY_EMPTY');
        if (!answer || answer === DAEMON_LONG_MARKER) return rejectAnswer('APPROVED_BODY_EMPTY');
      }
      if (!answer) return rejectAnswer('ANSWER_EMPTY');
      if (answer.length > MAX_ANSWER_CHARS) return rejectAnswer('ANSWER_LIMIT');
      if (sanitizeCoreText(answer, redactionMarker) !== answer) return rejectAnswer('ANSWER_PRIVACY');
      observation.criteriaChecks = criteriaEvaluators[expected.criteria](answer);
      observation.checks[expected.criteria] = Object.values(observation.criteriaChecks).every(Boolean);
      if (longEvidence && rawLongResponse !== undefined && observation.checks[expected.criteria]) {
        const requiredBody = normalizeDaemonLongRequiredBody(rawLongResponse, prompt);
        const approvedBody = normalizeDaemonLongRequiredBody(answer, prompt);
        longEvidence.requiredBodyComparison = rawLongResponse === answer ? 'identical'
          : requiredBody && requiredBody === approvedBody ? 'normalized' : 'changed';
        if (longEvidence.requiredBodyComparison === 'changed') return rejectAnswer('APPROVED_BODY_MISMATCH');
      }
      if (diagnosticEvidence && result.clearAudit) {
        const { clarity, leverage, efficiency, alignment, resilience, overall } = result.clearAudit;
        const escalated = result.tierInfo?.escalated === true;
        observe('clear-outcome', JSON.stringify(result.clearAudit), replacementAuthority
          ? { clarity, leverage, efficiency, alignment, resilience, overall, escalated }
          : { overall, escalated });
      }
      observe('evaluated', answer);
      const approvedEvidence = diagnosticEvidence && observation.checks.authorityModel
        && observation.checks.requiredModelStages ? { diagnosticEvidence } : {};
      if (!Object.values(observation.checks).every(Boolean)) {
        const captured = failureEvidence?.stages.evaluated && observation.checks.authorityModel
          && observation.checks.requiredModelStages ? { failureEvidence } : {};
        let criterion: DaemonLongCriterion | undefined;
        if (expected.criteria === 'daemon-long-restart') {
          const checks = criteriaEvaluators[expected.criteria](answer);
          criterion = !observation.checks.authorityModel ? 'AUTHORITY_MODEL'
            : !observation.checks.requiredModelStages ? 'MODEL_STAGES'
              : !checks.length ? 'ANSWER_LENGTH' : !checks.sections ? 'ANSWER_SECTIONS' : 'ANSWER_FINAL_MARKER';
        }
        return { ...fail('CORE_VALIDATION_CRITERIA_FAILED', criterion), ...approvedEvidence, ...captured };
      }
      observation.elapsedMs = Math.max(0, Math.floor(now() - startedAt));
      return { accepted: true, observation, ...(diagnostic ? {} : { privateAnswer: answer }),
        ...approvedEvidence, ...longResponseEvidence('PASSED') };
    }
  };
}
