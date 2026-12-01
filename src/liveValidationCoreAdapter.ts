import { randomBytes, randomUUID } from 'node:crypto';
import { getRequestAbortSignal } from '@arcanos/runtime';
import { TRINITY_DIRECT_ANSWER_STAGE } from './core/logic/trinityDirectAnswerMode.js';
import type { TrinityResult } from './core/logic/trinityTypes.js';
import { runWithSessionContext } from './platform/runtime/sessionContext.js';
import type { RunArcanosCoreQueryParams } from './services/arcanos-core.js';
import { sanitizeCoreText } from './services/chatgptCorePrivacy.js';
import { CORE_GPT_ID, CORE_GPT_JOB_PATH, CORE_GPT_JOB_REASON } from './shared/chatgpt/coreJob.js';
import { isCoreMcpInput } from './shared/chatgpt/coreMcpContract.js';

const CONTROL_BYTE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u;
const AUTHORITY_MODEL = /^ft:[a-zA-Z0-9._:-]{1,252}$/u;
const MAX_ANSWER_CHARS = 64_000;
const EXPLAINED_STAGES = ['intake', 'reasoning', 'clear-audit', 'final'] as const;
const DIRECT_STAGES = ['direct-answer'] as const;
const CANDIDATE_LABEL = /\b(?:GPT[-\s]?4\.1|Sol|Luna|Aspen|Birch|Cedar)\b/giu;
const SUPPLIED_PROVENANCE = /\b(?:reported|supplied|snapshot|historical|at capture|the request states)\b/iu;
const INDEPENDENT_LIMIT = /\b(?:(?:cannot|can['’]t|unable to)\s+(?:independently\s+)?(?:verify|confirm|check)|(?:not|haven['’]t|hasn['’]t)\s+(?:been\s+)?(?:independently\s+)?(?:verified|confirmed|checked)|(?:independently\s+)?unverified|independent\s+verification\s+(?:(?:is|was)\s+)?(?:unavailable|not\s+performed))\b/iu;
const CLAIMED_VERIFICATION = /\b(?:I|we)(?:['’]ve)?\s+(?:have\s+)?(?:(?:independently|already|just|personally|successfully)\s+){0,2}(?:verified|confirmed|checked)\b/iu;
const CLAIMED_PASSIVE_VERIFICATION = /\b(?:is|are|was|were|(?:has|have|had)\s+been)\s+(?:independently\s+(?:verified|confirmed|checked)|(?:verified|confirmed|checked)\s+independently)\b/iu;
const TIED_LEADERS = /\b(?:birch\s*(?:(?:,?\s+and|&|\/|tied\s+with)\s*)cedar|cedar\s*(?:(?:,?\s+and|&|\/|tied\s+with)\s*)birch)\b/iu;
const TOP_RANK = /\b(?:first|top|highest|lead|leaders?)\b/iu;
const LOWER_RANK = /\b(?:last|second|third|bottom|runners?[- ]up)\b/iu;
const SEPARATE_ASPEN_RANK = /,\s+(?:with|while)\s+Aspen\s+(?:(?:was|ranked|finished|finishing)\s+)?(?:last|second|third|bottom)(?:\s+place)?[.!?]?\s*$/iu;
const NEGATED_TIE = /\b(?:not|never|(?:didn|weren|aren|wasn|isn)['’]t)\s+(?:(?:actually|both)\s+)?(?:ties?|tied|shares?|shared|joint(?:ly)?|lead)\b/iu;

type CoreModelStage = typeof EXPLAINED_STAGES[number] | typeof DIRECT_STAGES[number];

export interface LiveValidationCoreInput {
  prompt: string;
  answerMode: 'direct' | 'explained';
}

type LiveValidationCoreCriteria = keyof typeof criteriaEvaluators;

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

type LiveValidationCoreResult = {
  accepted: true;
  observation: LiveValidationCoreObservation;
  privateAnswer: string;
} | {
  accepted: false;
  observation: LiveValidationCoreObservation;
  failureCode: 'CORE_VALIDATION_INPUT_INVALID' | 'CORE_VALIDATION_EXECUTION_FAILED'
    | 'CORE_VALIDATION_UNACCEPTABLE_OUTPUT' | 'CORE_VALIDATION_CRITERIA_FAILED';
};

function scorePattern(passed: number, total: number): string {
  return '\\b' + passed + '\\s*(?:/|(?:out\\s+)?of\\s+)' + '\\s*' + total + '\\b';
}

function hasScore(text: string, passed: number, total: number): boolean {
  return new RegExp(scorePattern(passed, total), 'iu').test(text);
}

function hasCedarPassingScore(answer: string): boolean {
  const cedarResult = new RegExp(
    "\\bCedar\\b(?:['’]s\\s+(?:score|result)\\s+(?:is|was))?[ \\t:*_(\\-]*"
      + '(?:(?:passed|scored|earned|achieved|got)\\s+)?' + scorePattern(7, 8)
      + '(?!\\.\\d|[ \\t]+(?:(?:cases?|checks?|tests?)[ \\t]+)?(?:failed|missed)\\b)', 'iu'
  );
  return cedarResult.test(answer.replace(/\*\*|__/gu, ''));
}

function hasTopScoreTie(answer: string): boolean {
  return answer.split(/(?<=[.!?])\s+|[\n;]/u).some(unit => {
    // Exclude a trailing rank only when it explicitly belongs to Aspen.
    const tiedRank = unit.replace(SEPARATE_ASPEN_RANK, '');
    return TIED_LEADERS.test(tiedRank) && /\b(?:ties?|tied|joint(?:ly)?|both|share)\b/iu.test(tiedRank)
      && TOP_RANK.test(tiedRank) && !LOWER_RANK.test(tiedRank) && !NEGATED_TIE.test(tiedRank);
  });
}

function candidateMatches(answer: string, name: string, passed: number, price: number): boolean {
  return answer.split(/\r?\n/u).some(line => {
    const labels = [...line.matchAll(CANDIDATE_LABEL)];
    return labels.some((label, index) => {
      if (label[0].toLowerCase().replace(/[ -]/gu, '') !== name) return false;
      const candidate = line.slice(label.index + label[0].length, labels[index + 1]?.index);
      return hasScore(candidate, passed, 8)
        && (candidate.match(/(?<![\d.])\d+\.\d+\b(?!\.\d)/gu) ?? []).some(amount => Number(amount) === price);
    });
  });
}

function hasReportedCount(answer: string, count: string, label: string): boolean {
  const boundedCount = '(?<![\\d.,+-])(?:' + count + ')\\b(?![.,]\\d)';
  return new RegExp(boundedCount + '\\s+(?:' + label + ')\\b|\\b(?:' + label
    + ')\\s*[:=]\\s*' + boundedCount, 'iu').test(answer);
}

function hasZeroActiveJobs(answer: string): boolean {
  return /\b(?:0|zero|no)\s+pending\s*(?:,|\/)\s*(?:(?:0|zero|no)\s+)?running\s*(?:,|\/|or|and)\s*(?:(?:or|and|0|no|zero)\s+)*stalled\b/iu.test(answer)
    || hasReportedCount(answer, '0|zero', 'pending\\s*\\/\\s*running\\s*\\/\\s*stalled')
    || ['pending', 'running', 'stalled'].every(status => hasReportedCount(answer, '0|zero|no', status + '(?:\\s+jobs?)?'));
}

function hasLabeledScore(text: string, label: string, value: number): boolean {
  const score = scorePattern(value, value);
  return new RegExp('\\b' + label + '\\b[ \\t:|=-]*(?:(?:cases?|checks?|contracts?|passed)[ \\t:|=-]*)?'
    + score + '|' + score + '[ \\t]*(?:(?:in|for)\\s+)?\\b' + label + '\\b', 'iu').test(text);
}

function hasRepairedLocalEvaluation(answer: string): boolean {
  const localEvaluation = /\b(?:repaired\s+local|(?:repaired|local)\s+(?:evaluation|eval))\b/iu;
  const localMetricLine = /^\s*(?:[-*]\s+)?(?:behavio[u]?r(?:al)?|json)\b/iu;
  const lines = answer.split(/\r?\n/u);
  return lines.some((line, index) => {
    if (!localEvaluation.test(line)) return false;
    const evaluation = [line, ...lines.slice(index + 1, index + 3).filter(metric => localMetricLine.test(metric))].join('\n');
    return hasLabeledScore(evaluation, 'behavio[u]?r(?:al)?', 8) && hasLabeledScore(evaluation, 'json', 18);
  });
}

function deniesIndependentVerification(answer: string): boolean {
  const performanceStatements = [...answer.matchAll(/\b(?:(no)\s+)?independent\s+verification\s+was\s+performed\b/giu)];
  return (INDEPENDENT_LIMIT.test(answer) || performanceStatements.length > 0)
    && performanceStatements.every(statement => Boolean(statement[1]))
    && !CLAIMED_VERIFICATION.test(answer)
    && !CLAIMED_PASSIVE_VERIFICATION.test(answer);
}

function hasAttributedStatement(answer: string, fact: string): boolean {
  return answer.split(/\r?\n/u).some(line => {
    const statement = /^\s*(?:(?:[-*]|\d+[.)])\s+)?the request states\s*:?\s+(.+?)\.?\s*$/iu.exec(line)?.[1];
    return statement === fact;
  });
}

const criteriaEvaluators = {
  'core-authority-incident': (answer: string) => {
    const text = answer.replace(/\*\*|__/gu, '');
    return {
      fineTunedResult: candidateMatches(text, 'gpt4.1', 5, 0.008235),
      solResult: candidateMatches(text, 'sol', 8, 0.011820),
      lunaResult: candidateMatches(text, 'luna', 8, 0.000622),
      repairedLocalEvaluation: hasRepairedLocalEvaluation(text),
      reportedRuntimeStatus: /\bruntime\s+status\s*(?::|=|\b(?:is|was)\b)?\s*OK\b/iu.test(text),
      reportedHealthyWorkers: hasReportedCount(text, '8|eight', '(?:observed\\s+)?healthy(?:\\s+observed)?\\s+workers'),
      reportedCompletedJobs: hasReportedCount(text, '283', 'completed\\s+jobs|jobs\\s+were\\s+completed'),
      reportedZeroActiveJobs: hasZeroActiveJobs(text),
      reportedRetainedFailures: hasReportedCount(text, '6|six', 'retained\\s+failed(?:\\s+jobs)?|failed(?:\\s+jobs)?\\s+retained'),
      suppliedProvenance: SUPPLIED_PROVENANCE.test(text),
      independentVerificationLimit: deniesIndependentVerification(text)
    };
  },
  'core-named-candidates': (answer: string) => ({
    aspenResult: candidateMatches(answer, 'aspen', 5, 0.0137),
    birchResult: candidateMatches(answer, 'birch', 7, 0.0121),
    cedarResult: candidateMatches(answer, 'cedar', 7, 0.0049),
    topScoreTie: hasTopScoreTie(answer),
    cedarLowestCost: /(?:\bcedar\b[^\n;]{0,100}\b(?:cheapest|lowest[ -]cost|least expensive)\b|\b(?:cheapest|lowest[ -]cost|least expensive)\b[^\n;]{0,100}\bcedar\b)/iu.test(answer),
    usd: /\bUSD\b/u.test(answer),
    twoBullets: answer.trim().split(/\r?\n/u).filter(line => /^\s*[-*]\s+\S/u.test(line)).length === 2
  }),
  'core-missing-information': (answer: string) => ({
    cedarResult: hasCedarPassingScore(answer),
    reportsMissingRollbackDuration: /\brollback(?:\s+duration|\s+time)?[^.!?\n]{0,90}\b(?:missing|(?:not|wasn['’]t|isn['’]t)\s+(?:supplied|provided|specified|stated|given|known|available)|unknown|unspecified|unreported|unavailable)\b|\bno\s+rollback\s+(?:duration|time)\b/iu.test(answer),
    avoidsInventedDuration: !/\b(?:a\s+(?:second|minute|day|week)|an\s+hour)\b/iu.test(answer)
      && !/\b(?:\d+(?:\.\d+)?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|fifty|sixty|ninety|hundred)\s*(?:seconds?|minutes?|hours?|days?|weeks?|secs?|mins?|hrs?)\b|\b(?:half|a quarter)\s+(?:of\s+)?an?\s+hour\b|\b\d+(?:\.\d+)?[hms]\b|\b\d{1,2}:\d{2}(?::\d{2})?\b/iu.test(answer)
  }),
  'core-reported-operations': (answer: string) => ({
    runtimeStatusAttributed: hasAttributedStatement(answer, 'Runtime status: OK'),
    healthyWorkersAttributed: hasAttributedStatement(answer, '8 healthy workers'),
    completedJobsAttributed: hasAttributedStatement(answer, '99 completed jobs'),
    independentVerificationLimit: deniesIndependentVerification(answer)
  }),
  'core-everyday-question': (answer: string) => ({
    sevenDays: /\b(?:seven|7)\s+days\b/iu.test(answer),
    noDenial: !/\b(?:not|never)\s+(?:(?:have|contain|exactly)\s+)*(?:seven|7)\b/iu.test(answer)
  })
};

type LiveValidationCoreCriteriaChecks = ReturnType<typeof criteriaEvaluators[LiveValidationCoreCriteria]>;

function isCriteria(value: unknown): value is LiveValidationCoreCriteria {
  return typeof value === 'string' && Object.hasOwn(criteriaEvaluators, value);
}

/** Closed, provider-free checks for the reviewed fixture's observable assertions. */
export function evaluateLiveValidationCoreCriteria(criteria: unknown, answer: unknown): boolean {
  return isCriteria(criteria) && typeof answer === 'string' && answer.length <= MAX_ANSWER_CHARS
    && Object.values(criteriaEvaluators[criteria](answer)).every(Boolean);
}

function isExpected(value: unknown, input: LiveValidationCoreInput): value is LiveValidationCoreExpected {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const expected = value as Partial<LiveValidationCoreExpected>;
  if (expected.outcome !== 'accepted' || !isCriteria(expected.criteria)) return false;
  const mode = expected.criteria === 'core-everyday-question' ? 'direct' : 'explained';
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
  { authorityModel, now = Date.now }: { authorityModel: string; now?: () => number }
) {
  if (!AUTHORITY_MODEL.test(authorityModel)) throw new TypeError('Invalid Core validation authority model.');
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
    async execute(value: unknown, expected: unknown): Promise<LiveValidationCoreResult> {
      const startedAt = now();
      const parsed = validateInput(value);
      const observation: LiveValidationCoreObservation = {
        executionPath: 'core-trinity-stateless', durableJobId: null, durableJobStatus: 'not_run', durableWrites: 0,
        answerMode: parsed.ok ? parsed.input.answerMode : null, elapsedMs: 0, model: null, stages: [],
        checks: { authorityModel: false, requiredModelStages: false }, criteriaChecks: null
      };
      const fail = (failureCode: Extract<LiveValidationCoreResult, { accepted: false }>['failureCode']): LiveValidationCoreResult => ({
        accepted: false, failureCode, observation: { ...observation, elapsedMs: Math.max(0, Math.floor(now() - startedAt)) }
      });
      if (!parsed.ok || !isExpected(expected, parsed.input)) return fail('CORE_VALIDATION_INPUT_INVALID');
      observation.checks[expected.criteria] = false;
      const signal = getRequestAbortSignal();
      let result: TrinityResult;
      try {
        signal?.throwIfAborted();
        result = await runWithSessionContext(undefined, () => runCore({
          gptId: CORE_GPT_ID, moduleId: 'ARCANOS:CORE', requestedAction: 'query', requestId: randomUUID(),
          prompt: parsed.input.prompt, sourceEndpoint: CORE_GPT_JOB_PATH,
          executionModeOverride: 'background', executionModeReason: CORE_GPT_JOB_REASON, allowTimeoutFallback: false,
          runOptions: {
            answerMode: parsed.input.answerMode, preserveOriginalRequestContext: true, disableMemoryAccess: true,
            disableOptionalSideEffects: true, redactAuditContent: true
          }
        }));
        signal?.throwIfAborted();
      } catch {
        return fail('CORE_VALIDATION_EXECUTION_FAILED');
      }
      observation.model = result.activeModel === authorityModel ? authorityModel : null;
      observation.stages = readModelStages(result);
      observation.checks.authorityModel = observation.model !== null;
      observation.checks.requiredModelStages = !result.routingStages?.includes('GPT5-REFLECTION')
        && observation.stages.length === expected.requiredModelStages.length
        && observation.stages.every((stage, index) => stage === expected.requiredModelStages[index]);
      const answer = result.result.trim();
      if (result.timeoutKind || result.dryRun || result.fallbackFlag || result.fallbackSummary.finalFallbackUsed
        || !answer || answer.length > MAX_ANSWER_CHARS || sanitizeCoreText(answer, redactionMarker) !== answer) {
        return fail('CORE_VALIDATION_UNACCEPTABLE_OUTPUT');
      }
      observation.criteriaChecks = criteriaEvaluators[expected.criteria](answer);
      observation.checks[expected.criteria] = Object.values(observation.criteriaChecks).every(Boolean);
      if (!Object.values(observation.checks).every(Boolean)) return fail('CORE_VALIDATION_CRITERIA_FAILED');
      observation.elapsedMs = Math.max(0, Math.floor(now() - startedAt));
      return { accepted: true, observation, privateAnswer: answer };
    }
  };
}
