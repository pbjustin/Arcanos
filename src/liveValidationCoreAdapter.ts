import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { getRequestAbortSignal } from '@arcanos/runtime';
import { TRINITY_DIRECT_ANSWER_STAGE } from './core/logic/trinityDirectAnswerMode.js';
import type { TrinityCoreFixtureHonestyUnit } from './core/logic/trinityHonestyTypes.js';
import type { TrinityCoreFixtureStage, TrinityResult } from './core/logic/trinityTypes.js';
import { runWithSessionContext } from './platform/runtime/sessionContext.js';
import type { RunArcanosCoreQueryParams } from './services/arcanos-core.js';
import { sanitizeCoreText } from './services/chatgptCorePrivacy.js';
import { MidLayerTranslator } from './services/midLayerTranslator.js';
import { CORE_GPT_ID, CORE_GPT_JOB_PATH, CORE_GPT_JOB_REASON } from './shared/chatgpt/coreJob.js';
import { isCoreMcpInput } from './shared/chatgpt/coreMcpContract.js';
import { APPLICATION_CONSTANTS } from './shared/constants.js';
import { assertGenerativeModelResponseIdentity } from './shared/gpt/generativeModelPolicyCore.js';
import daemonDeliveryContract from './liveValidationDaemonDeliveryContract.json' with { type: 'json' };
import honestyContract from './liveValidationCoreHonestyContract.json' with { type: 'json' };
import {
  countDaemonLongSections, criteriaEvaluators, DAEMON_LONG_HEADINGS, DAEMON_LONG_MARKER, hasDaemonLongFinalMarker, isCriteria, MAX_ANSWER_CHARS,
  type DaemonLongChecks,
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
  rawCriteriaChecks?: LiveValidationCoreCriteriaChecks | null;
  stageCriteriaChecks?: Record<'translated' | 'honesty-filtered' | 'enforced', LiveValidationCoreCriteriaChecks | null>;
  clear?: (NonNullable<TrinityResult['clearAudit']> & { escalated: boolean }) | null;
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

type HonestyDiagnosticUnit = Omit<TrinityCoreFixtureHonestyUnit, 'text'> & { shape: string[] };
type CoreFixtureHonestyEvidence = {
  version: string;
  failingCriteria: string[];
  units: HonestyDiagnosticUnit[];
  truncated: boolean;
};

const HONESTY_SHAPE_TOKENS = new Set(honestyContract.shapeTokens);
const HONESTY_PUNCTUATION = new Map(Object.entries({
  '.': 'dot', ':': 'colon', ';': 'semicolon', ',': 'comma', '/': 'slash', '*': 'star',
  '_': 'underscore', '\x60': 'backtick', '-': 'hyphen', '–': 'dash', '—': 'dash',
  '(': 'open-paren', ')': 'close-paren', '[': 'open-bracket', ']': 'close-bracket',
  "'": 'apostrophe', '’': 'apostrophe', '"': 'quote', '“': 'quote', '”': 'quote',
  '%': 'percent', '?': 'question', '!': 'exclamation'
}));
const HONESTY_COUNT_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine',
  'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];

/** Only reviewed lexical roles survive. Unrecognized words and numbers cannot carry provider text. */
function honestyUnitShape(text: string, fixtureRoles: ReadonlyMap<string, string>): string[] {
  const shape: string[] = [];
  for (const match of text.matchAll(/\r?\n|[ \t]+|[\p{L}\p{M}]+|\d+|./gu)) {
    if (shape.length === honestyContract.maxShapeTokens - 1) {
      shape.push('cut');
      break;
    }
    const token = match[0].toLowerCase();
    shape.push(fixtureRoles.get(token) ?? HONESTY_PUNCTUATION.get(token)
      ?? (/\n/u.test(token) ? 'line-break' : /^\s+$/u.test(token) ? 'gap'
        : HONESTY_SHAPE_TOKENS.has(token) ? token
          : /^\d+$/u.test(token) || HONESTY_COUNT_WORDS.includes(token) ? 'other-number'
            : /\p{L}/u.test(token) ? 'word' : 'symbol'));
  }
  return shape;
}

function digestText(text: string) {
  return { sha256: createHash('sha256').update(text).digest('hex'), length: text.length };
}

const LONG_ENFORCEMENT_REASONS = [
  'FINAL_UNSUPPORTED_CLAIM_BLOCKED', 'FINAL_UNSUPPORTED_LIVE_VERIFICATION_BLOCKED',
  'FINAL_UNSUPPORTED_CURRENT_EXTERNAL_STATE_BLOCKED', 'FINAL_UNSUPPORTED_BACKEND_ACTION_BLOCKED',
  'FINAL_UNREQUESTED_META_REMOVED', 'FINAL_UNSUPPORTED_CLAIM_REWRITTEN', 'FINAL_OUTPUT_VALIDATION_FAILED'
] as const;

type DaemonLongCriterion = 'PASSED' | 'CORE_EXECUTION' | 'ANSWER_TIMEOUT' | 'ANSWER_DRY_RUN' | 'ANSWER_FALLBACK'
  | 'ANSWER_EMPTY' | 'ANSWER_LIMIT' | 'ANSWER_PRIVACY' | 'ANSWER_SAFETY' | 'ANSWER_LENGTH' | 'ANSWER_SECTIONS'
  | 'ANSWER_FINAL_MARKER' | 'ANSWER_SUBSTANTIVE_CRITERIA' | 'AUTHORITY_MODEL' | 'MODEL_STAGES';

type DaemonLongConcept = Exclude<keyof DaemonLongChecks, 'length' | 'sections' | 'finalMarker' | 'factualAccuracy'>;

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
  rawToApproved: 'identical' | 'changed' | null;
  approvedSha256: string | null;
  rawCriteriaChecks: DaemonLongChecks | null;
  approvedCriteriaChecks: DaemonLongChecks | null;
  missingConcepts: DaemonLongConcept[];
  enforcementReasonCodes: (typeof LONG_ENFORCEMENT_REASONS)[number][];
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
}) & { diagnosticEvidence?: CoreFixtureDiagnostic; failureEvidence?: CoreFixtureFailure;
  honestyEvidence?: CoreFixtureHonestyEvidence; longResponseEvidence?: DaemonLongResponseEvidence };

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

function evaluateDaemonLongCriterion(checks: DaemonLongChecks): DaemonLongCriterion {
  if (!checks.length) return 'ANSWER_LENGTH';
  if (!checks.sections) return 'ANSWER_SECTIONS';
  if (!checks.finalMarker) return 'ANSWER_FINAL_MARKER';
  return Object.values(checks).every(Boolean) ? 'PASSED' : 'ANSWER_SUBSTANTIVE_CRITERIA';
}

/** Execute the real Core writing pipeline in the existing stateless, guarded validation runtime. */
export function createLiveValidationCoreAdapter(
  runCore: LiveValidationCoreExecutor,
  { authorityModel, replacementAuthority = false, deliverReplacementAnswer = false,
    longResponseFixture = false, recordRegressionCriteria = false, structuredCoreAuthority = false, now = Date.now }: {
    authorityModel: string;
    replacementAuthority?: boolean;
    deliverReplacementAnswer?: boolean;
    longResponseFixture?: boolean;
    recordRegressionCriteria?: boolean;
    structuredCoreAuthority?: boolean;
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
      { diagnostic = false, captureCoreFailures = false, captureCoreHonesty = false, checkOnly = false } = {}
    ): Promise<LiveValidationCoreResult> {
      const startedAt = now();
      const parsed = validateInput(value);
      const observation: LiveValidationCoreObservation = {
        executionPath: 'core-trinity-stateless', durableJobId: null, durableJobStatus: 'not_run', durableWrites: 0,
        answerMode: parsed.ok ? parsed.input.answerMode : null, elapsedMs: 0, model: null, stages: [],
        checks: { authorityModel: false, requiredModelStages: false }, criteriaChecks: null,
        ...(recordRegressionCriteria ? { rawCriteriaChecks: null,
          stageCriteriaChecks: { translated: null, 'honesty-filtered': null, enforced: null }, clear: null } : {})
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
      const requireCoreAuthorityContract = structuredCoreAuthority && answerMode === 'explained';
      let observedCoreAuthorityContract = false;
      const fixtureScore = captureCoreHonesty && /^Use only this report: ([a-z]+) passed (\d+) of (\d+) checks\./iu.exec(prompt);
      if (captureCoreHonesty && (!fixtureScore || diagnostic || captureCoreFailures || checkOnly || !recordRegressionCriteria
        || expected.criteria !== honestyContract.caseId || digestText(prompt).sha256 !== honestyContract.promptSha256)) {
        return fail('CORE_VALIDATION_INPUT_INVALID');
      }
      const fixtureRoles = fixtureScore ? new Map([
        [fixtureScore[1]!.toLowerCase(), 'supplied-entity'], [fixtureScore[2]!, 'passed-digit'],
        [fixtureScore[3]!, 'total-digit'], [HONESTY_COUNT_WORDS[Number(fixtureScore[2])]!, 'passed-word'],
        [HONESTY_COUNT_WORDS[Number(fixtureScore[3])]!, 'total-word'], ['1', 'one-digit'], ['one', 'one-word']
      ]) : undefined;
      const units: HonestyDiagnosticUnit[] = [];
      let truncated = false;
      let translatedStageSafe = false;
      const diagnosticTextIsSafe = (text: string) => text.length <= MAX_ANSWER_CHARS && !CONTROL_BYTE.test(text)
        && sanitizeCoreText(text, redactionMarker) === text && !containsPrivilegedFailureWording(text)
        && !text.includes(prompt) && !MidLayerTranslator.hasCoreSystemArtifacts(text);
      const observeHonesty = ({ text, kind, kept, ruleIds, blockedCategories, suppliedResult }: TrinityCoreFixtureHonestyUnit) => {
        if (!fixtureRoles || !translatedStageSafe) return;
        if (units.length >= honestyContract.maxUnits || !diagnosticTextIsSafe(text)
          || !honestyContract.kinds.includes(kind) || typeof kept !== 'boolean'
          || !ruleIds.every(id => honestyContract.ruleIds.includes(id))
          || !blockedCategories.every(category => honestyContract.blockedCategories.includes(category))) {
          truncated = true;
          return;
        }
        const shape = honestyUnitShape(text, fixtureRoles);
        truncated ||= shape.at(-1) === 'cut';
        units.push({ kind, kept, ruleIds: [...ruleIds], blockedCategories: [...blockedCategories],
          suppliedResult: suppliedResult && {
            recognized: suppliedResult.recognized === true,
            entityMatched: typeof suppliedResult.entityMatched === 'boolean' ? suppliedResult.entityMatched : null,
            countsMatched: typeof suppliedResult.countsMatched === 'boolean' ? suppliedResult.countsMatched : null
          }, shape });
      };
      const daemonLongResponse = expected.criteria === 'daemon-long-restart';
      let rawLongSha256: string | undefined;
      if (daemonLongResponse) longEvidence = {
        expectedSections: DAEMON_LONG_HEADINGS.length,
        extractedChars: null, approvedChars: null, extractedSections: null, approvedSections: null,
        markerPresent: null, exactFinalMarker: null, approvedExactFinalMarker: null, rawToApproved: null,
        approvedSha256: null, rawCriteriaChecks: null, approvedCriteriaChecks: null, missingConcepts: [], enforcementReasonCodes: [],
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
        if (stage === 'raw-core-authority-contract') {
          observedCoreAuthorityContract = requireCoreAuthorityContract;
          return;
        }
        if (longEvidence && stage === 'raw-authority') {
          longEvidence.extractedChars = Math.min(text.length, MAX_ANSWER_CHARS + 1);
          if (text.length <= MAX_ANSWER_CHARS) {
            rawLongSha256 = digestText(text).sha256;
            longEvidence.extractedSections = countDaemonLongSections(text);
            longEvidence.markerPresent = text.includes(DAEMON_LONG_MARKER);
            longEvidence.exactFinalMarker = hasDaemonLongFinalMarker(text);
            longEvidence.rawCriteriaChecks = criteriaEvaluators['daemon-long-restart'](text);
          }
        }
        if (longEvidence && (stage === 'honesty-filtered' || stage === 'enforced')) {
          const size = Math.min(text.length, MAX_ANSWER_CHARS + 1);
          const marker = text.length <= MAX_ANSWER_CHARS ? hasDaemonLongFinalMarker(text) : null;
          if (stage === 'honesty-filtered') {
            longEvidence.honestyFilteredChars = size;
            longEvidence.honestyFilteredMarker = marker;
          } else {
            longEvidence.enforcedChars = size;
            longEvidence.enforcedMarker = marker;
          }
        }
        const captureRawChecks = recordRegressionCriteria && stage === 'raw-authority';
        const checkpoint = recordRegressionCriteria && (stage === 'translated' || stage === 'honesty-filtered' || stage === 'enforced');
        if (captureCoreHonesty && stage === 'translated') translatedStageSafe = diagnosticTextIsSafe(text);
        // Withhold checks when the stage contains content the privacy guard would redact.
        if ((!diagnosticEvidence && !(failureEvidence && isFailureStage(stage)) && !captureRawChecks && !checkpoint)
          || text.length > MAX_ANSWER_CHARS || CONTROL_BYTE.test(text) || sanitizeCoreText(text, redactionMarker) !== text) return;
        if (captureRawChecks) observation.rawCriteriaChecks = criteriaEvaluators[expected.criteria](text);
        if (checkpoint && observation.stageCriteriaChecks) {
          observation.stageCriteriaChecks[stage] = criteriaEvaluators[expected.criteria](text);
        }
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
            ...(requireCoreAuthorityContract ? { coreAuthorityOutputPolicy: 'core-authority-output/v1' as const } : {}),
            ...(daemonLongResponse ? {
              requestedVerbosity: 'detailed', maxWords: 650,
              directAnswerTokenLimitOverride: 3_200, directAnswerTokenCapOverride: 3_200
            } : {}),
            disableOptionalSideEffects: true, redactAuditContent: true,
            ...(replacementAuthority ? { requireValidCoreFixtureClearScores: true } : {}),
            ...(captureCoreHonesty ? { observeCoreFixtureHonesty: observeHonesty } : {}),
            ...(diagnosticEvidence || failureEvidence || daemonLongResponse || recordRegressionCriteria || requireCoreAuthorityContract
              ? { observeCoreFixtureStage: observe } : {})
          }
        }));
        signal?.throwIfAborted();
      } catch {
        return fail('CORE_VALIDATION_EXECUTION_FAILED', 'CORE_EXECUTION');
      }
      if (requireCoreAuthorityContract && !observedCoreAuthorityContract) {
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
      // The local daemon transports the backend's approved string verbatim.
      const answer = daemonLongResponse ? result.result : result.result.trim();
      if (longEvidence) {
        longEvidence.approvedChars = Math.min(answer.length, MAX_ANSWER_CHARS + 1);
        longEvidence.approvedSections = answer.length <= MAX_ANSWER_CHARS ? countDaemonLongSections(answer) : null;
        longEvidence.approvedExactFinalMarker = answer.length <= MAX_ANSWER_CHARS ? hasDaemonLongFinalMarker(answer) : null;
        longEvidence.enforcementReasonCodes = LONG_ENFORCEMENT_REASONS.filter(code => result.auditSafe.auditFlags.includes(code));
      }
      if (result.timeoutKind) return rejectAnswer('ANSWER_TIMEOUT');
      if (result.dryRun) return rejectAnswer('ANSWER_DRY_RUN');
      if (result.fallbackFlag || result.fallbackSummary.finalFallbackUsed) return rejectAnswer('ANSWER_FALLBACK');
      if (!answer.trim()) return rejectAnswer('ANSWER_EMPTY');
      if (answer.length > MAX_ANSWER_CHARS
        || (daemonLongResponse && Buffer.byteLength(answer, 'utf8') > daemonDeliveryContract.maxAnswerUtf8Bytes)) {
        return rejectAnswer('ANSWER_LIMIT');
      }
      if (sanitizeCoreText(answer, redactionMarker) !== answer) return rejectAnswer('ANSWER_PRIVACY');
      if (longEvidence && (!result.auditSafe.processedSafely || CONTROL_BYTE.test(answer))) return rejectAnswer('ANSWER_SAFETY');
      if (longEvidence) {
        if (!observation.checks.authorityModel) return rejectAnswer('AUTHORITY_MODEL');
        if (!observation.checks.requiredModelStages) return rejectAnswer('MODEL_STAGES');
        const checks = criteriaEvaluators['daemon-long-restart'](answer);
        const criterion = evaluateDaemonLongCriterion(checks);
        observation.criteriaChecks = checks;
        observation.checks['daemon-long-restart'] = criterion === 'PASSED';
        observation.elapsedMs = Math.max(0, Math.floor(now() - startedAt));
        longEvidence.approvedCriteriaChecks = checks;
        const { length: _length, sections: _sections, finalMarker: _finalMarker, factualAccuracy: _factualAccuracy, ...concepts } = checks;
        longEvidence.missingConcepts = (Object.keys(concepts) as DaemonLongConcept[]).filter(concept => !concepts[concept]);
        longEvidence.approvedSha256 = digestText(answer).sha256;
        longEvidence.rawToApproved = rawLongSha256 === undefined ? null
          : rawLongSha256 === longEvidence.approvedSha256 ? 'identical' : 'changed';
        return { accepted: true, observation, privateAnswer: answer, ...longResponseEvidence(criterion) };
      }
      observation.criteriaChecks = criteriaEvaluators[expected.criteria](answer);
      observation.checks[expected.criteria] = Object.values(observation.criteriaChecks).every(Boolean);
      if (recordRegressionCriteria && result.clearAudit) {
        const { clarity, leverage, efficiency, alignment, resilience, overall } = result.clearAudit;
        observation.clear = { clarity, leverage, efficiency, alignment, resilience, overall, escalated: result.tierInfo?.escalated === true };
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
        const failingCriteria = captureCoreHonesty && observation.checks.authorityModel
          && observation.checks.requiredModelStages && Object.entries(observation.criteriaChecks)
            .filter(([, passed]) => !passed).map(([criterion]) => criterion);
        const capturedHonesty = failingCriteria && failingCriteria.length > 0 && units.length > 0
          ? { honestyEvidence: { version: honestyContract.version, failingCriteria, units, truncated } } : {};
        return { ...fail('CORE_VALIDATION_CRITERIA_FAILED'), ...approvedEvidence, ...captured, ...capturedHonesty };
      }
      observation.elapsedMs = Math.max(0, Math.floor(now() - startedAt));
      return { accepted: true, observation, ...(diagnostic ? {} : { privateAnswer: answer }), ...approvedEvidence };
    }
  };
}
