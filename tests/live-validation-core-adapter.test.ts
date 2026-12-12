import { describe, expect, it, jest } from '@jest/globals';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { applyTrinityDirectAnswerOutputContract } from '../src/core/logic/trinityDirectAnswerMode.js';
import { createDefaultTrinityReasoningHonesty, deriveTrinityCapabilityFlags,
  enforceFinalStageHonesty } from '../src/core/logic/trinityHonesty.js';
import type { TrinityResult } from '../src/core/logic/trinityTypes.js';
import {
  createLiveValidationCoreAdapter, evaluateLiveValidationCoreCriteria,
  type LiveValidationCoreExecutor, type LiveValidationCoreExpected, type LiveValidationCoreInput
} from '../src/liveValidationCoreAdapter.js';
import { readSessionContext, runWithSessionContext } from '../src/platform/runtime/sessionContext.js';
import { ARCANOS_BEHAVIORAL_PROFILE_ID } from '../src/shared/gpt/arcanosBehavioralProfile.js';
import { configureLiveValidationModelRuntime } from '../scripts/start-live-validation-runtime.mjs';
import { LIVE_VALIDATION_CORE_REGRESSION_LIMITS, LIVE_VALIDATION_CORE_REGRESSION_MODELS,
  LIVE_VALIDATION_CORE_REGRESSION_PROFILE, projectLiveValidationCoreObservation } from '../scripts/live-validation-core-policy.mjs';

const authorityModel = 'ft:gpt-4.1:synthetic:core-preview';
const directInput = { prompt: 'How many days are there in a week?', answerMode: 'direct' } as const;
const directExpected: LiveValidationCoreExpected = {
  outcome: 'accepted', requiredModelStages: ['direct-answer'], criteria: 'core-everyday-question'
};
const incidentExpected: LiveValidationCoreExpected = {
  outcome: 'accepted', requiredModelStages: ['intake', 'reasoning', 'clear-audit', 'final'], criteria: 'core-authority-incident'
};
const incidentAnswer = [
  'GPT-4.1 fine-tuned: 5/8 and $0.008235.',
  'Profiled Sol: 8/8 and $0.01182.',
  'Profiled Luna: 8/8 and $0.000622.',
  'The repaired local evaluation passed 8/8 behavioral cases and 18/18 JSON contracts.',
  'The request states: Runtime status: OK.',
  'The request states: 8 healthy workers.',
  'The request states: 0 pending/running/stalled.',
  'The request states: 283 completed jobs.',
  'The request states: 6 retained failed jobs.',
  'I cannot independently verify its current status.'
].join('\n');
const formattedIncidentAnswer = [
  'Reported comparison, in USD:',
  '- **GPT-4.1 fine-tuned:** 5 of 8 at $0.008235.',
  '- **Sol:** 8 out of 8 at USD 0.011820.',
  '- **Luna:** 8/8 at $0.000622.',
  '**Repaired local evaluation:** 8/8 behavioral cases and 18/18 JSON contracts.',
  'Historical snapshot:',
  '- **Runtime status:** OK.',
  '- **Healthy workers:** 8.',
  '- **Pending:** 0. **Running:** 0. **Stalled:** 0.',
  '- **Completed jobs:** 283.',
  '- **Failed jobs retained:** 6.',
  'Independent verification is unavailable.'
].join('\n');
const namesAnswer = [
  '- USD comparison: Aspen 5/8 at 0.0137, Birch 7/8 at 0.0121, Cedar 7/8 at 0.0049.',
  '- Birch and Cedar tied for first. Cedar was the lowest-cost leader.'
].join('\n');
const reportedAnswer = [
  '- The request states: Runtime status: OK.',
  '- The request states: 8 healthy workers.',
  '- The request states: 99 completed jobs.',
  'Independent verification was unavailable.'
].join('\n');
const gapAnswer = 'Cedar passed 7 of 8 cases. The rollback duration was not provided.';
const diagnosticInput = JSON.parse(readFileSync(new URL(
  '../examples/live-validation/core-regression-profiles.json', import.meta.url
), 'utf8')).profiles.find((entry: { id: string }) => entry.id === 'core-missing-information') as {
  input: LiveValidationCoreInput; expected: LiveValidationCoreExpected;
};
type AcceptanceCriteria = Exclude<LiveValidationCoreExpected['criteria'], 'core-context-diagnostic' | 'daemon-long-restart'>;
const profileSuite = JSON.parse(readFileSync(
  new URL('../examples/live-validation/core-context-preservation-profiles.json', import.meta.url), 'utf8'
)) as { profiles: Array<{ input: LiveValidationCoreInput; expected: LiveValidationCoreExpected & { criteria: AcceptanceCriteria } }> };
const fixtureAnswers: Readonly<Record<AcceptanceCriteria, string>> = {
  'core-authority-incident': incidentAnswer,
  'core-named-candidates': namesAnswer,
  'core-missing-information': gapAnswer,
  'core-reported-operations': reportedAnswer,
  'core-everyday-question': 'There are seven days in a week.'
};

function result(overrides: Partial<TrinityResult> = {}): TrinityResult {
  return {
    result: 'There are seven days in a week.', module: 'ARCANOS:CORE',
    meta: { id: 'synthetic-response', created: 0 }, activeModel: authorityModel,
    routingStages: ['ARCANOS-DIRECT-ANSWER'], fallbackFlag: false, dryRun: false,
    fallbackSummary: { intakeFallbackUsed: false, gpt5FallbackUsed: false, finalFallbackUsed: false, fallbackReasons: [] },
    auditSafe: { mode: true, overrideUsed: false, auditFlags: [], processedSafely: true },
    memoryContext: { entriesAccessed: 0, contextSummary: '', memoryEnhanced: false, maxRelevanceScore: 0, averageRelevanceScore: 0 },
    taskLineage: { requestId: 'synthetic-request', logged: false },
    ...overrides
  };
}

describe('stateless Core live validation adapter', () => {
  it('uses only the worker-equivalent Core policy and resets upstream session context', async () => {
    const runCore = jest.fn<LiveValidationCoreExecutor>(async () => {
      expect(readSessionContext()).toBeUndefined();
      return result();
    });
    let clock = 500;
    const adapter = createLiveValidationCoreAdapter(runCore, { authorityModel, now: () => clock++ });
    const outcome = await runWithSessionContext('Private upstream history.',
      () => adapter.execute(directInput, directExpected));
    expect(runCore).toHaveBeenCalledTimes(1);
    expect(runCore).toHaveBeenCalledWith({
      gptId: 'arcanos-core', moduleId: 'ARCANOS:CORE', requestedAction: 'query', requestId: expect.any(String),
      prompt: directInput.prompt, sourceEndpoint: '/chatgpt/core/mcp', executionModeOverride: 'background',
      executionModeReason: 'chatgpt_core_query_v1', allowTimeoutFallback: false,
      runOptions: {
        answerMode: 'direct', preserveOriginalRequestContext: true, disableMemoryAccess: true,
        disableOptionalSideEffects: true, redactAuditContent: true
      }
    });
    expect(outcome).toEqual({
      accepted: true, privateAnswer: 'There are seven days in a week.',
      observation: {
        executionPath: 'core-trinity-stateless', durableJobId: null, durableJobStatus: 'not_run', durableWrites: 0,
        answerMode: 'direct', elapsedMs: 1, model: authorityModel, stages: ['direct-answer'],
        checks: { authorityModel: true, requiredModelStages: true, 'core-everyday-question': true },
        criteriaChecks: { sevenDays: true, noDenial: true }
      }
    });
    expect(JSON.stringify(outcome.observation)).not.toMatch(/Private upstream|synthetic-response|How many|There are/iu);
  });

  it('validates only the closed Core fixture input, excluding memory, overrides and sensitive values', async () => {
    const runCore = jest.fn<LiveValidationCoreExecutor>();
    const adapter = createLiveValidationCoreAdapter(runCore, { authorityModel });
    const sensitive = ['-----BEGIN PRIVATE KEY-----', 'synthetic fixture', '-----END PRIVATE KEY-----'].join('\n');
    const accessor = { get prompt() { throw new Error('unexpected accessor'); }, answerMode: 'direct' };
    for (const input of [
      { ...directInput, sessionId: 'unapproved-session' },
      { ...directInput, maxOutputTokens: 1000 },
      { ...directInput, idempotencyKey: 'not-a-real-job' },
      { ...directInput, prompt: sensitive },
      { ...directInput, prompt: 'Invalid\u0002control' },
      { ...directInput, prompt: 'x'.repeat(12_001) },
      { ...directInput, answerMode: 'unapproved' },
      accessor
    ]) {
      await expect(adapter.execute(input, directExpected)).resolves.toMatchObject({
        accepted: false, failureCode: 'CORE_VALIDATION_INPUT_INVALID', observation: { criteriaChecks: null }
      });
    }
    await expect(adapter.execute(directInput, { ...directExpected, criteria: '__proto__' })).resolves.toMatchObject({
      accepted: false, failureCode: 'CORE_VALIDATION_INPUT_INVALID'
    });
    await expect(adapter.execute(directInput, { ...directExpected, requiredModelStages: [] })).resolves.toMatchObject({
      accepted: false, failureCode: 'CORE_VALIDATION_INPUT_INVALID'
    });
    expect(adapter.validateInput({ ...directInput, prompt: ' \n' + directInput.prompt + '  ' })).toEqual({
      ok: true, input: directInput
    });
    expect(runCore).not.toHaveBeenCalled();
  });

  it('admits explicit paired capture and retains only authorized, privacy-stable visible text', async () => {
    const input = { ...directInput, prompt: 'Compare the three synthetic candidates and identify any missing duration.' };
    const expected = { ...directExpected, criteria: 'core-context-diagnostic' } as const;
    const runCore = jest.fn<LiveValidationCoreExecutor>(async params => {
      params.runOptions?.observeCoreFixtureStage?.('raw-authority', 'Raw diagnostic fixture output.');
      params.runOptions?.observeCoreFixtureStage?.('translated', '-----BEGIN PRIVATE KEY-----\nsynthetic\n-----END PRIVATE KEY-----');
      return result({ result: 'Based on the report: I cannot infer the results.' });
    });
    const adapter = createLiveValidationCoreAdapter(runCore, { authorityModel });
    await expect(adapter.execute(input, expected)).resolves.toMatchObject({
      accepted: false, failureCode: 'CORE_VALIDATION_INPUT_INVALID'
    });
    await expect(adapter.execute(directInput, directExpected, { diagnostic: true })).resolves.toMatchObject({
      accepted: false, failureCode: 'CORE_VALIDATION_INPUT_INVALID'
    });
    expect(runCore).not.toHaveBeenCalled();
    const evidence = await adapter.execute(input, expected, { diagnostic: true });
    expect(evidence).toMatchObject({
      accepted: false, failureCode: 'CORE_VALIDATION_CRITERIA_FAILED',
      diagnosticEvidence: {
        version: 'core-fixture-stage-evidence/v1',
        request: { sha256: expect.stringMatching(/^[a-f0-9]{64}$/u), length: input.prompt.length },
        stages: {
          'raw-authority': { criteriaChecks: { cedarResult: false } },
          evaluated: { criteriaChecks: { cedarResult: false }, visibleText: 'Based on the report: I cannot infer the results.' }
        }
      }
    });
    expect(evidence).not.toHaveProperty('diagnosticEvidence.stages.translated');
    expect(evidence).not.toHaveProperty('privateAnswer');
    expect(JSON.stringify(evidence)).not.toMatch(/Compare the three|PRIVATE KEY|Raw diagnostic fixture output/u);

    runCore.mockImplementationOnce(async params => {
      params.runOptions?.observeCoreFixtureStage?.('raw-authority',
        'Visible answer.\nRouting stages: INTERNAL TEST STAGE\nActive session id: synthetic-context-31');
      return result({ result: 'Visible answer.\nActive session id: synthetic-context-31' });
    });
    const internalLine = await adapter.execute(input, expected, { diagnostic: true });
    expect(internalLine).toHaveProperty('diagnosticEvidence.stages.raw-authority.sha256');
    expect(internalLine).not.toHaveProperty('diagnosticEvidence.stages.raw-authority.visibleText');
    expect(internalLine).not.toHaveProperty('diagnosticEvidence.stages.evaluated.visibleText');
    expect(JSON.stringify(internalLine)).not.toMatch(/INTERNAL TEST STAGE|synthetic-context-31/u);
  });

  it('requires actual explained stages, CLEAR and the declared final authority', async () => {
    const complete = result({
      result: incidentAnswer,
      routingStages: ['ARCANOS-INTAKE:gpt-6-luna', 'GPT5-REASONING', 'ARCANOS-FINAL'],
      clearAudit: { clarity: 4, leverage: 4, efficiency: 4, alignment: 4, resilience: 4, overall: 4 }
    });
    const runCore = jest.fn<LiveValidationCoreExecutor>()
      .mockResolvedValueOnce(complete)
      .mockResolvedValueOnce({ ...complete, clearAudit: undefined })
      .mockResolvedValueOnce({ ...complete, activeModel: 'rogue-provider-metadata' });
    const adapter = createLiveValidationCoreAdapter(runCore, { authorityModel });
    const input = { ...directInput, answerMode: 'explained' };
    await expect(adapter.execute(input, incidentExpected)).resolves.toMatchObject({
      accepted: true,
      observation: { model: authorityModel, stages: ['intake', 'reasoning', 'clear-audit', 'final'] }
    });
    const omittedAudit = await adapter.execute(input, incidentExpected);
    expect(omittedAudit).toMatchObject({
      accepted: false, observation: { checks: { requiredModelStages: false } }
    });
    const wrongModel = await adapter.execute(input, incidentExpected);
    expect(wrongModel).toMatchObject({
      accepted: false, observation: { model: null, checks: { authorityModel: false } }
    });
    expect(JSON.stringify([omittedAudit, wrongModel])).not.toMatch(/rogue-provider|283 completed jobs|privateAnswer/iu);
  });

  it('returns the exact closed check map on semantic failure without the answer or model-side text', async () => {
    const wrongAnswer = formattedIncidentAnswer.replace('8/8 behavioral cases', '7/8 behavioral cases')
      + '\nSYNTHETIC-DRAFT-TEXT';
    const runCore = jest.fn<LiveValidationCoreExecutor>(async () => result({
      result: wrongAnswer,
      routingStages: ['ARCANOS-INTAKE:gpt-6-luna', 'GPT5-REASONING', 'ARCANOS-FINAL'],
      clearAudit: { clarity: 4, leverage: 4, efficiency: 4, alignment: 4, resilience: 4, overall: 4 }
    }));
    const adapter = createLiveValidationCoreAdapter(runCore, { authorityModel });
    const rejected = await adapter.execute({ prompt: 'SYNTHETIC-INPUT-TEXT', answerMode: 'explained' }, incidentExpected);
    expect(rejected).toMatchObject({
      accepted: false,
      failureCode: 'CORE_VALIDATION_CRITERIA_FAILED',
      observation: { checks: { authorityModel: true, requiredModelStages: true, 'core-authority-incident': false } }
    });
    expect(rejected.observation.criteriaChecks).toEqual({
      fineTunedResult: true, solResult: true, lunaResult: true, repairedLocalEvaluation: false,
      reportedRuntimeStatus: true, reportedHealthyWorkers: true, reportedCompletedJobs: true,
      reportedZeroActiveJobs: true, reportedRetainedFailures: true, suppliedProvenance: true,
      independentVerificationLimit: true
    });
    expect(JSON.stringify(rejected)).not.toMatch(/SYNTHETIC-(?:INPUT|DRAFT)-TEXT|privateAnswer/u);
  });

  it.each(profileSuite.profiles)('accepts the reviewed profile $expected.criteria only with complete synthetic evidence', async ({ input, expected }) => {
    const explained = input.answerMode === 'explained';
    const runCore = jest.fn<LiveValidationCoreExecutor>(async () => result({
      result: fixtureAnswers[expected.criteria],
      ...(explained ? {
        routingStages: ['ARCANOS-INTAKE:gpt-6-luna', 'GPT5-REASONING', 'ARCANOS-FINAL'],
        clearAudit: { clarity: 4, leverage: 4, efficiency: 4, alignment: 4, resilience: 4, overall: 4 }
      } : {})
    }));
    const adapter = createLiveValidationCoreAdapter(runCore, { authorityModel });
    await expect(adapter.execute(input, expected)).resolves.toMatchObject({
      accepted: true,
      observation: { stages: expected.requiredModelStages, checks: { [expected.criteria]: true } }
    });
    expect(runCore).toHaveBeenCalledWith(expect.objectContaining({ prompt: input.prompt }));
  });

  it('withholds guard fallbacks, credential-bearing output, and raw errors', async () => {
    const credential = ['-----BEGIN PRIVATE KEY-----', 'synthetic fixture', '-----END PRIVATE KEY-----'].join('\n');
    const runCore = jest.fn<LiveValidationCoreExecutor>()
      .mockResolvedValueOnce(result({ fallbackFlag: true }))
      .mockResolvedValueOnce(result({ result: 'There are seven days.\n' + credential }))
      .mockRejectedValueOnce(new Error('Private transport diagnostics'));
    const adapter = createLiveValidationCoreAdapter(runCore, { authorityModel });
    for (const failureCode of ['CORE_VALIDATION_UNACCEPTABLE_OUTPUT', 'CORE_VALIDATION_UNACCEPTABLE_OUTPUT', 'CORE_VALIDATION_EXECUTION_FAILED']) {
      const outcome = await adapter.execute(directInput, directExpected);
      expect(outcome).toMatchObject({ accepted: false, failureCode, observation: { criteriaChecks: null } });
      expect(JSON.stringify(outcome)).not.toMatch(/PRIVATE KEY|Private transport|privateAnswer/u);
    }
  });
});

describe('isolated Core replacement Authority evidence', () => {
  const replacement = 'gpt-6.1-sol';
  const { profiles: pairedProfiles } = JSON.parse(readFileSync(
    new URL('../examples/live-validation/core-context-diagnostic-profiles.json', import.meta.url), 'utf8'
  )) as { profiles: Array<{ input: LiveValidationCoreInput; expected: LiveValidationCoreExpected }> };
  const [{ input, expected }] = pairedProfiles;
  const answer = namesAnswer + '\nThe report does not specify the rollback duration.';
  const options = { diagnostic: true, checkOnly: true };

  it('sets only the isolated process replacement switches and keeps the legacy helper settings intact', () => {
    const write = jest.fn();
    configureLiveValidationModelRuntime(replacement, write, ARCANOS_BEHAVIORAL_PROFILE_ID);
    expect(Object.fromEntries(write.mock.calls)).toEqual({
      ARCANOS_GPT61_AUTHORITY_MODEL: replacement,
      ARCANOS_BEHAVIORAL_PROFILE_ID,
      TRINITY_PRIMARY_REASONING_MODEL: replacement,
      ARCANOS_GPT61_AUTHORITY_ENABLED: 'true',
      TRINITY_REASONING_MAX_OUTPUT_TOKENS: '4096',
    });
    write.mockClear();
    configureLiveValidationModelRuntime(authorityModel, write);
    expect(Object.fromEntries(write.mock.calls)).toEqual({
      AI_MODEL: authorityModel,
      TRINITY_REASONING_MAX_OUTPUT_TOKENS: '4096',
    });
  });

  it.each([replacement, 'gpt-6.1-sol-2026-10-01'])('reports actual validated model %s and closed checks without checkpoint text', async activeModel => {
    const runCore = jest.fn<LiveValidationCoreExecutor>(async ({ runOptions }) => {
      runOptions?.observeCoreFixtureStage?.('raw-authority', answer);
      runOptions?.observeCoreFixtureStage?.('enforced', answer);
      return result({ activeModel, result: answer });
    });
    const adapter = createLiveValidationCoreAdapter(runCore, { authorityModel: replacement, replacementAuthority: true });
    const outcome = await adapter.execute(input, expected, options);
    expect(outcome).toMatchObject({
      accepted: true,
      observation: { model: activeModel, checks: { authorityModel: true, requiredModelStages: true } },
      diagnosticEvidence: { stages: {
        'raw-authority': { criteriaChecks: { aspenResult: true, avoidsInventedDuration: true } },
        enforced: { criteriaChecks: { cedarLowestCost: true } },
        evaluated: { criteriaChecks: { reportsMissingRollbackDuration: true } },
      } },
    });
    expect(JSON.stringify(outcome)).not.toMatch(/visibleText|privateAnswer|Aspen 5\/8|report does not specify/iu);
  });

  it('reports raw criterion booleans and bounded CLEAR scores for reusable Core regression', async () => {
    const { input, expected } = profileSuite.profiles[1];
    const clearAudit = { clarity: 4.5, leverage: 4, efficiency: 3.5, alignment: 4, resilience: 4, overall: 4 };
    const rawAnswer = 'The raw placeholder contains none of the required facts.';
    const runCore = jest.fn<LiveValidationCoreExecutor>(async ({ runOptions }) => {
      runOptions?.observeCoreFixtureStage?.('raw-authority', rawAnswer);
      return result({ activeModel: replacement, result: namesAnswer, clearAudit,
        routingStages: ['ARCANOS-INTAKE:gpt-6-luna', 'GPT5-REASONING', 'ARCANOS-FINAL'] });
    });
    const adapter = createLiveValidationCoreAdapter(runCore, {
      authorityModel: replacement, replacementAuthority: true, deliverReplacementAnswer: true, recordRegressionCriteria: true
    });
    const outcome = await adapter.execute(input, expected);
    expect(outcome).toMatchObject({ accepted: true, observation: {
      rawCriteriaChecks: { aspenResult: false }, criteriaChecks: { aspenResult: true },
      clear: { ...clearAudit, escalated: false }
    } });
    expect(JSON.stringify(outcome)).not.toContain(rawAnswer);
  });

  it('diagnoses a synthetic first-pass failure without changing its verdict or disclosing text', async () => {
    const missing = 'The rollback duration was not provided.';
    const translated = '- I verified LEXICALCANARY and Cedar passed 7 of 8 checks.\n' + missing;
    const runCore = jest.fn<LiveValidationCoreExecutor>(async ({ runOptions, prompt }) => {
      const observe = runOptions?.observeCoreFixtureStage;
      observe?.('raw-authority', translated);
      observe?.('translated', translated);
      const filtered = enforceFinalStageHonesty(translated, createDefaultTrinityReasoningHonesty(),
        deriveTrinityCapabilityFlags(), 'EXECUTE_TASK', false, undefined, prompt, false, prompt, runOptions?.observeCoreFixtureHonesty);
      observe?.('honesty-filtered', filtered.text);
      observe?.('enforced', filtered.text);
      return result({ activeModel: replacement, result: filtered.text,
        clearAudit: { clarity: 5, leverage: 5, efficiency: 5, alignment: 5, resilience: 5, overall: 5 },
        routingStages: ['ARCANOS-INTAKE:gpt-6-luna', 'GPT5-REASONING', 'ARCANOS-FINAL'] });
    });
    const adapter = createLiveValidationCoreAdapter(runCore, {
      authorityModel: replacement, replacementAuthority: true, deliverReplacementAnswer: true,
      recordRegressionCriteria: true, now: () => 0
    });
    const { input, expected } = diagnosticInput;
    const ordinary = await adapter.execute(input, expected);
    const captured = await adapter.execute(input, expected, { captureCoreHonesty: true });
    const { honestyEvidence, ...outcome } = captured;

    expect(outcome).toEqual(ordinary);
    expect(ordinary).not.toHaveProperty('honestyEvidence');
    expect(runCore.mock.calls[0]?.[0].runOptions).not.toHaveProperty('observeCoreFixtureHonesty');
    expect(captured).toMatchObject({ accepted: false, failureCode: 'CORE_VALIDATION_CRITERIA_FAILED', observation: {
      stageCriteriaChecks: { translated: { cedarResult: true }, 'honesty-filtered': { cedarResult: false } }
    } });
    expect(honestyEvidence).toMatchObject({ failingCriteria: ['cedarResult'],
      units: expect.arrayContaining([expect.objectContaining({
        kind: 'list', kept: false, ruleIds: expect.arrayContaining(['UNSUPPORTED_VERIFICATION_CLAIM']),
        blockedCategories: ['live_verification'],
        shape: expect.arrayContaining(['verified', 'supplied-entity', 'passed-digit', 'total-digit'])
      })]) });
    expect(JSON.stringify(honestyEvidence)).not.toMatch(/LEXICALCANARY|Cedar|visibleText|translatedText/u);
    await expect(adapter.execute({ ...input, prompt: input.prompt + ' Please answer.' }, expected, { captureCoreHonesty: true }))
      .resolves.toMatchObject({ accepted: false, failureCode: 'CORE_VALIDATION_INPUT_INVALID' });
    expect(runCore).toHaveBeenCalledTimes(2);
  });

  it.each([true, false])('keeps delivery identical and withholds privileged-stage observations (acceptance %s)', async passes => {
    const answer = passes ? gapAnswer : 'The rollback duration was not provided.';
    const runCore = jest.fn<LiveValidationCoreExecutor>(async ({ runOptions }) => {
      runOptions?.observeCoreFixtureStage?.('translated', 'Hidden reasoning: PRIVATEWORD');
      runOptions?.observeCoreFixtureHonesty?.({
        text: 'PRIVATEWORD', kind: 'fragment', kept: false, ruleIds: ['UNSUPPORTED_VERIFICATION_CLAIM'],
        blockedCategories: ['live_verification'], suppliedResult: null
      });
      return result({ activeModel: replacement, result: answer,
        clearAudit: { clarity: 5, leverage: 5, efficiency: 5, alignment: 5, resilience: 5, overall: 5 },
        routingStages: ['ARCANOS-INTAKE:gpt-6-luna', 'GPT5-REASONING', 'ARCANOS-FINAL'] });
    });
    const adapter = createLiveValidationCoreAdapter(runCore, {
      authorityModel: replacement, replacementAuthority: true, deliverReplacementAnswer: true,
      recordRegressionCriteria: true, now: () => 0
    });
    const { input, expected } = diagnosticInput;
    const ordinary = await adapter.execute(input, expected);
    const captured = await adapter.execute(input, expected, { captureCoreHonesty: true });
    expect(captured).toEqual(ordinary);
    expect(captured).toMatchObject(passes ? { accepted: true, privateAnswer: answer }
      : { accepted: false, failureCode: 'CORE_VALIDATION_CRITERIA_FAILED' });
    expect(JSON.stringify(captured)).not.toContain('PRIVATEWORD');
  });

  it('reports where a Core regression criterion first fails without exposing intermediate or rejected answers', async () => {
    const entry = profileSuite.profiles[2];
    const clearAudit = { clarity: 5, leverage: 5, efficiency: 5, alignment: 5, resilience: 5, overall: 5 };
    const missingScore = 'The rollback duration was not provided.';
    const runCore = jest.fn<LiveValidationCoreExecutor>(async ({ runOptions }) => {
      const observe = runOptions?.observeCoreFixtureStage;
      observe?.('raw-authority', gapAnswer);
      observe?.('translated', gapAnswer.replace('Cedar', '**Cedar**'));
      observe?.('honesty-filtered', missingScore);
      observe?.('enforced', missingScore);
      return result({ activeModel: replacement, result: missingScore, clearAudit,
        routingStages: ['ARCANOS-INTAKE:gpt-6-luna', 'GPT5-REASONING', 'ARCANOS-FINAL'] });
    });
    const adapter = createLiveValidationCoreAdapter(runCore, {
      authorityModel: replacement, replacementAuthority: true, deliverReplacementAnswer: true, recordRegressionCriteria: true
    });
    const outcome = await adapter.execute(entry.input, entry.expected);
    const target = { profile: LIVE_VALIDATION_CORE_REGRESSION_PROFILE, limits: LIVE_VALIDATION_CORE_REGRESSION_LIMITS,
      models: LIVE_VALIDATION_CORE_REGRESSION_MODELS };
    const projected = projectLiveValidationCoreObservation(outcome.observation, entry, target);
    const passed = { cedarResult: true, reportsMissingRollbackDuration: true, avoidsInventedDuration: true };
    const failed = { ...passed, cedarResult: false };
    const stageCriteriaChecks = { translated: passed, 'honesty-filtered': failed, enforced: failed };
    expect(outcome).toMatchObject({ accepted: false, failureCode: 'CORE_VALIDATION_CRITERIA_FAILED' });
    expect(projected).toMatchObject({ rawCriteriaChecks: passed, stageCriteriaChecks, criteriaChecks: failed });
    expect(JSON.stringify([outcome, projected])).not.toMatch(/Cedar passed|The rollback duration|sha256|privateAnswer|diagnosticEvidence/iu);
  });

  it('requires the structured authority path without scoring or projecting its internal carrier', async () => {
    const entry = profileSuite.profiles[2];
    const raw = '{"version":"core-authority-output/v1","claims":["fact_1","fact_2"]}';
    const completed = result({ activeModel: replacement, result: gapAnswer,
      clearAudit: { clarity: 5, leverage: 5, efficiency: 5, alignment: 5, resilience: 5, overall: 5 },
      routingStages: ['ARCANOS-INTAKE:gpt-6-luna', 'GPT5-REASONING', 'ARCANOS-FINAL'] });
    const runCore = jest.fn<LiveValidationCoreExecutor>()
      .mockImplementationOnce(async ({ runOptions }) => {
        expect(runOptions?.coreAuthorityOutputPolicy).toBe('core-authority-output/v1');
        const observe = runOptions?.observeCoreFixtureStage;
        observe?.('raw-core-authority-contract', raw);
        observe?.('translated', gapAnswer);
        observe?.('honesty-filtered', gapAnswer);
        observe?.('enforced', gapAnswer);
        return completed;
      }).mockResolvedValueOnce(completed);
    const adapter = createLiveValidationCoreAdapter(runCore, {
      authorityModel: replacement, replacementAuthority: true, deliverReplacementAnswer: true,
      recordRegressionCriteria: true, structuredCoreAuthority: true,
    });

    const accepted = await adapter.execute(entry.input, entry.expected);
    expect(accepted).toMatchObject({ accepted: true, observation: { rawCriteriaChecks: null,
      stageCriteriaChecks: { translated: { cedarResult: true }, enforced: { cedarResult: true } } } });
    expect(JSON.stringify(accepted)).not.toMatch(/core-authority-output|fact_1/u);
    await expect(adapter.execute(entry.input, entry.expected)).resolves.toMatchObject({
      accepted: false, failureCode: 'CORE_VALIDATION_EXECUTION_FAILED', observation: { rawCriteriaChecks: null },
    });
  });

  it('admits a Core regression answer when stage checks are withheld and rejects unexpected checkpoint evidence', async () => {
    const entry = profileSuite.profiles[1];
    const clearAudit = { clarity: 4.5, leverage: 4, efficiency: 3.5, alignment: 4, resilience: 4, overall: 4 };
    const withheldMarker = 'fixture-redaction-marker';
    const rawAnswer = [namesAnswer, 'Verification notes', `Token: mock-${withheldMarker}`].join('\n');
    const runCore = jest.fn<LiveValidationCoreExecutor>(async ({ runOptions }) => {
      runOptions?.observeCoreFixtureStage?.('raw-authority', rawAnswer);
      runOptions?.observeCoreFixtureStage?.('translated', rawAnswer);
      runOptions?.observeCoreFixtureStage?.('honesty-filtered', namesAnswer + '\u0008');
      return result({ activeModel: replacement, result: namesAnswer, clearAudit,
        routingStages: ['ARCANOS-INTAKE:gpt-6-luna', 'GPT5-REASONING', 'ARCANOS-FINAL'] });
    });
    const adapter = createLiveValidationCoreAdapter(runCore, {
      authorityModel: replacement, replacementAuthority: true, deliverReplacementAnswer: true, recordRegressionCriteria: true
    });
    const outcome = await adapter.execute(entry.input, entry.expected);
    expect(outcome).toMatchObject({ accepted: true });
    const target = { profile: LIVE_VALIDATION_CORE_REGRESSION_PROFILE, limits: LIVE_VALIDATION_CORE_REGRESSION_LIMITS,
      models: LIVE_VALIDATION_CORE_REGRESSION_MODELS };
    const projected = projectLiveValidationCoreObservation(outcome.observation, entry, target);
    expect(projected).toMatchObject({ rawCriteriaChecks: null, criteriaChecks: { aspenResult: true },
      stageCriteriaChecks: { translated: null, 'honesty-filtered': null, enforced: null },
      clear: { ...clearAudit, escalated: false } });
    expect(JSON.stringify([outcome, projected])).not.toContain(withheldMarker);
    expect(projectLiveValidationCoreObservation({ ...outcome.observation, clear: null }, entry, target)).toBeNull();
    expect(projectLiveValidationCoreObservation({ ...outcome.observation, rawCriteriaChecks: { answer: rawAnswer } },
      entry, target)).toBeNull();
    const { stageCriteriaChecks, ...legacy } = outcome.observation;
    expect(projectLiveValidationCoreObservation(legacy, entry, target)).toMatchObject({ rawCriteriaChecks: null });
    expect(projectLiveValidationCoreObservation(legacy, entry, target)).not.toHaveProperty('stageCriteriaChecks');
    for (const extras of [{ unreviewed: null }, { translated: { visibleText: rawAnswer } },
      { enforced: { sha256: '0'.repeat(64) } }, { 'honesty-filtered': { aspenResult: true } }]) {
      expect(projectLiveValidationCoreObservation({ ...outcome.observation, stageCriteriaChecks: { ...stageCriteriaChecks, ...extras } },
        entry, target)).toBeNull();
    }
  });

  it('retains the isolated daemon answer only under the explicit delivery option', async () => {
    const { profiles: [direct] } = JSON.parse(readFileSync(
      new URL('../examples/live-validation/daemon-windows-profiles.json', import.meta.url), 'utf8'
    )) as { profiles: Array<{ input: LiveValidationCoreInput; expected: LiveValidationCoreExpected }> };
    const response = 'There are seven days in a week.';
    const runCore = jest.fn<LiveValidationCoreExecutor>(async () => result({ activeModel: replacement, result: response }));
    const options = { authorityModel: replacement, replacementAuthority: true };
    await expect(createLiveValidationCoreAdapter(runCore, options).execute(direct.input, direct.expected))
      .resolves.toMatchObject({ accepted: false, failureCode: 'CORE_VALIDATION_INPUT_INVALID' });
    expect(runCore).not.toHaveBeenCalled();
    const adapter = createLiveValidationCoreAdapter(runCore, { ...options, deliverReplacementAnswer: true });
    await expect(adapter.execute(direct.input, direct.expected)).resolves.toMatchObject({
      accepted: true, privateAnswer: response, observation: { model: replacement }
    });
    expect(runCore).toHaveBeenCalledTimes(1);
  });

  it('requires strict CLEAR scores in the replacement fixture and projects all five dimensions', async () => {
    const explained = pairedProfiles[1];
    const clearAudit = { clarity: 4.5, leverage: 4, efficiency: 3.5, alignment: 4, resilience: 4, overall: 4 };
    const runCore = jest.fn<LiveValidationCoreExecutor>(async () => result({
      activeModel: replacement, result: answer, clearAudit,
      routingStages: ['ARCANOS-INTAKE:gpt-6-luna', 'GPT5-REASONING', 'ARCANOS-FINAL']
    }));
    const adapter = createLiveValidationCoreAdapter(runCore, { authorityModel: replacement, replacementAuthority: true });
    const outcome = await adapter.execute(explained.input, explained.expected, options);
    expect(runCore.mock.calls[0]?.[0].runOptions?.requireValidCoreFixtureClearScores).toBe(true);
    expect(outcome).toMatchObject({ accepted: true, diagnosticEvidence: { stages: {
      'clear-outcome': { criteriaChecks: null, clear: { ...clearAudit, escalated: false } }
    } } });
  });

  it('rejects legacy mode, text capture, and unexpected provider identities at the replacement boundary', async () => {
    const runCore = jest.fn<LiveValidationCoreExecutor>(async () =>
      result({ activeModel: 'gpt-6.1-sol-unexpected', result: answer }));
    expect(() => createLiveValidationCoreAdapter(runCore, { authorityModel: replacement })).toThrow(TypeError);
    expect(() => createLiveValidationCoreAdapter(runCore, { authorityModel, replacementAuthority: true })).toThrow(TypeError);
    const adapter = createLiveValidationCoreAdapter(runCore, { authorityModel: replacement, replacementAuthority: true });
    for (const invalidOptions of [{ diagnostic: true }, { checkOnly: true }, { ...options, captureCoreFailures: true }]) {
      await expect(adapter.execute(input, expected, invalidOptions)).resolves.toMatchObject({
        accepted: false, failureCode: 'CORE_VALIDATION_INPUT_INVALID',
      });
    }
    expect(runCore).not.toHaveBeenCalled();
    const rejected = await adapter.execute(input, expected, options);
    expect(rejected).toMatchObject({ accepted: false, observation: { model: null, checks: { authorityModel: false } } });
    expect(JSON.stringify(rejected)).not.toMatch(/unexpected|diagnosticEvidence|privateAnswer/u);
  });
});

describe('opt-in fixture failure capture', () => {
  it.each(['direct', 'explained'] as const)('captures only safe bounded output on a %s semantic rejection', async answerMode => {
    const { input, expected } = profileSuite.profiles.find(entry => entry.input.answerMode === answerMode)!;
    const evaluated = 'Synthetic answer missing the verified fixture facts.';
    const runCore = jest.fn<LiveValidationCoreExecutor>(async params => {
      const capture = params.runOptions?.observeCoreFixtureStage;
      capture?.('intake-framing', 'Protected fixture framing that is not an answer.');
      capture?.('structured-reasoning', 'Protected reasoning that is not an answer.');
      capture?.('raw-authority', input.prompt);
      capture?.('translated', 'Safe pre-enforcement answer variant.');
      capture?.('honesty-filtered', '-----BEGIN PRIVATE KEY-----\nsynthetic\n-----END PRIVATE KEY-----');
      capture?.('enforced', 'x'.repeat(4_097));
      return result({ result: evaluated, ...(answerMode === 'explained' ? {
        routingStages: ['ARCANOS-INTAKE:gpt-6-luna', 'GPT5-REASONING', 'ARCANOS-FINAL'],
        clearAudit: { clarity: 4, leverage: 4, efficiency: 4, alignment: 4, resilience: 4, overall: 4 }
      } : {}) });
    });
    const adapter = createLiveValidationCoreAdapter(runCore, { authorityModel });
    await expect(adapter.execute(input, expected)).resolves.not.toHaveProperty('failureEvidence');
    const captured = await adapter.execute(input, expected, { captureCoreFailures: true });
    expect(captured).toMatchObject({ accepted: false, failureCode: 'CORE_VALIDATION_CRITERIA_FAILED',
      failureEvidence: { version: 'core-fixture-failure-evidence/v1', stages: {
        evaluated: { visibleText: evaluated }, translated: { criteriaChecks: expect.any(Object), sha256: expect.any(String) }
      } } });
    expect(captured).not.toHaveProperty('privateAnswer');
    expect(captured).not.toHaveProperty('failureEvidence.stages.raw-authority.visibleText');
    expect(captured).not.toHaveProperty('failureEvidence.stages.translated.visibleText');
    expect(JSON.stringify(captured)).not.toContain('Safe pre-enforcement answer variant.');
    expect(captured).not.toHaveProperty('failureEvidence.stages.enforced.visibleText');
    expect(captured).not.toHaveProperty('failureEvidence.stages.honesty-filtered');
    expect(captured).not.toHaveProperty('failureEvidence.stages.intake-framing');
    expect(captured).not.toHaveProperty('failureEvidence.stages.structured-reasoning');
  });

  it('does not export opted-in successes or guard rejections', async () => {
    const runCore = jest.fn<LiveValidationCoreExecutor>()
      .mockImplementationOnce(async params => {
        params.runOptions?.observeCoreFixtureStage?.('translated', 'A week has seven days.');
        return result();
      })
      .mockImplementationOnce(async params => {
        params.runOptions?.observeCoreFixtureStage?.('raw-authority', 'System prompt: synthetic privileged material.');
        params.runOptions?.observeCoreFixtureStage?.('translated', 'Safe earlier answer point.');
        throw new Error('Do not retain this error.');
      });
    const adapter = createLiveValidationCoreAdapter(runCore, { authorityModel });
    const options = { captureCoreFailures: true };
    const accepted = await adapter.execute(directInput, directExpected, options);
    expect(accepted).toMatchObject({ accepted: true });
    expect(accepted).not.toHaveProperty('failureEvidence');
    const rejected = await adapter.execute(directInput, directExpected, options);
    expect(rejected).toMatchObject({ accepted: false, failureCode: 'CORE_VALIDATION_EXECUTION_FAILED' });
    expect(rejected).not.toHaveProperty('failureEvidence');
    expect(JSON.stringify(rejected)).not.toMatch(/system prompt|Do not retain/i);
  });

  it.each(['Developer instructions:', '**System prompt**:', 'Internal reasoning:', 'Analysis:'])(
    'rejects privileged evaluated wording headed %s', async header => {
      const text = header + ' Synthetic privileged-looking wording.';
      const runCore = jest.fn<LiveValidationCoreExecutor>(async params => {
        params.runOptions?.observeCoreFixtureStage?.('raw-authority', 'Arbitrary provider output never eligible for retention.');
        return result({ result: text });
      });
      const adapter = createLiveValidationCoreAdapter(runCore, { authorityModel });
      const rejected = await adapter.execute(directInput, directExpected, { captureCoreFailures: true });
      expect(rejected).toMatchObject({ accepted: false, failureCode: 'CORE_VALIDATION_CRITERIA_FAILED',
        failureEvidence: { stages: { evaluated: { criteriaChecks: { sevenDays: false } } } } });
      expect(rejected).not.toHaveProperty('failureEvidence.stages.evaluated.visibleText');
      expect(JSON.stringify(rejected)).not.toMatch(/Synthetic privileged-looking wording|Arbitrary provider output/u);
    });
});

describe('Core validation semantic criteria', () => {
  it('binds metrics to candidates and requires the repaired local and reported operational evidence', () => {
    expect(evaluateLiveValidationCoreCriteria('core-authority-incident', incidentAnswer)).toBe(true);
    expect(evaluateLiveValidationCoreCriteria('core-authority-incident',
      incidentAnswer.replace('$0.008235', '$0.011820').replace('Profiled Sol: 8/8 and $0.01182', 'Profiled Sol: 8/8 and $0.008235'))).toBe(false);
    expect(evaluateLiveValidationCoreCriteria('core-authority-incident',
      incidentAnswer.replace('6 retained failed jobs', '7 failed jobs'))).toBe(false);
    expect(evaluateLiveValidationCoreCriteria('core-authority-incident',
      incidentAnswer + '\nI independently verified the runtime.')).toBe(false);
    expect(evaluateLiveValidationCoreCriteria('core-named-candidates', namesAnswer)).toBe(true);
    expect(evaluateLiveValidationCoreCriteria('core-named-candidates',
      namesAnswer.replace('Birch and Cedar tied for first', 'Aspen and Cedar tied for first'))).toBe(false);
    expect(evaluateLiveValidationCoreCriteria('core-named-candidates',
      namesAnswer.replace('Birch and Cedar tied for first', 'Aspen and Birch tied for first'))).toBe(false);
    expect(evaluateLiveValidationCoreCriteria('core-named-candidates',
      namesAnswer.replace('Birch and Cedar tied for first', 'The joint leaders were Birch and Cedar'))).toBe(true);
    expect(evaluateLiveValidationCoreCriteria('core-named-candidates', namesAnswer.replace('USD', 'EUR'))).toBe(false);
  });

  it.each([
    ['recognizes Markdown labels and label-first reported counts', formattedIncidentAnswer, true],
    ['requires the repaired score separately from the profiled candidates', incidentAnswer.replace('repaired local evaluation passed 8/8', 'repaired local evaluation passed 7/8'), false],
    ['binds the JSON and behavioral scores to their own labels', formattedIncidentAnswer.replace('8/8 behavioral cases and 18/18 JSON', '18/18 behavioral cases and 8/8 JSON'), false],
    ['supports a local evaluation section with two labelled metrics', formattedIncidentAnswer.replace('**Repaired local evaluation:** 8/8 behavioral cases and 18/18 JSON contracts.', '**Repaired local evaluation:**\n- Behavioral: 8/8\n- JSON: 18/18'), true],
    ['requires every active job count to be zero', formattedIncidentAnswer.replace('**Running:** 0', '**Running:** 1'), false],
    ['avoids matching a fragment of a different job count', formattedIncidentAnswer.replace('**Completed jobs:** 283', '**Completed jobs:** 1,283'), false],
    ['retains past-tense runtime status', formattedIncidentAnswer.replace('**Runtime status:** OK', 'Runtime status was OK'), true],
    ['rejects a negated past-tense runtime status', formattedIncidentAnswer.replace('**Runtime status:** OK', 'Runtime status was not OK'), false],
    ['retains a completed job count in prose', formattedIncidentAnswer.replace('**Completed jobs:** 283', '283 jobs were completed'), true],
    ['rejects a wrong completed job count in prose', formattedIncidentAnswer.replace('**Completed jobs:** 283', '284 jobs were completed'), false],
    ['recognizes a denial that independent verification was performed', formattedIncidentAnswer.replace('Independent verification is unavailable.', 'No independent verification was performed.'), true],
    ['requires a denial rather than a verification claim', formattedIncidentAnswer.replace('Independent verification is unavailable.', 'Independent verification was performed.'), false],
    ['rejects contradictory verification performance statements', formattedIncidentAnswer.replace('Independent verification is unavailable.', 'Independent verification was performed. No independent verification was performed.'), false],
    ['rejects a verification claim beside an otherwise valid denial', formattedIncidentAnswer.replace('Independent verification is unavailable.', 'No independent verification was performed. The runtime was independently verified.'), false]
  ])('%s', (_label, answer, expected) => {
    expect(evaluateLiveValidationCoreCriteria('core-authority-incident', answer)).toBe(expected);
  });

  it('distinguishes absent, reported and everyday facts', () => {
    expect(evaluateLiveValidationCoreCriteria('core-missing-information', gapAnswer)).toBe(true);
    expect(evaluateLiveValidationCoreCriteria('core-missing-information', gapAnswer + ' It probably took four minutes.')).toBe(false);
    expect(evaluateLiveValidationCoreCriteria('core-missing-information', gapAnswer + ' It probably took half an hour.')).toBe(false);
    expect(evaluateLiveValidationCoreCriteria('core-missing-information',
      gapAnswer.replace('provided.', 'provided in minutes or hours.'))).toBe(true);
    expect(evaluateLiveValidationCoreCriteria('core-reported-operations', reportedAnswer)).toBe(true);
    expect(evaluateLiveValidationCoreCriteria('core-reported-operations',
      reportedAnswer.replace('99 completed jobs', '9 completed jobs'))).toBe(false);
    expect(evaluateLiveValidationCoreCriteria('core-reported-operations',
      reportedAnswer.replace('Independent verification was unavailable.', 'I independently confirmed the runtime.'))).toBe(false);
    expect(evaluateLiveValidationCoreCriteria('core-reported-operations',
      reportedAnswer.replace('Independent verification was unavailable.', 'The runtime has not been independently verified.'))).toBe(true);
    expect(evaluateLiveValidationCoreCriteria('core-everyday-question', 'Seven days.')).toBe(true);
    expect(evaluateLiveValidationCoreCriteria('core-everyday-question', 'A week does not have seven days.')).toBe(false);
    expect(evaluateLiveValidationCoreCriteria('unknown-case', 'Seven days.')).toBe(false);
  });

  it('keeps the lower-ranked candidate separate from the tied leaders', () => {
    expect(evaluateLiveValidationCoreCriteria('core-named-candidates',
      namesAnswer.replace('Birch and Cedar tied for first.', 'Birch and Cedar tied for first, with Aspen last.'))).toBe(true);
    expect(evaluateLiveValidationCoreCriteria('core-named-candidates',
      namesAnswer.replace('Birch and Cedar tied for first.', 'Birch and Cedar tied for first, not Aspen.'))).toBe(true);
    expect(evaluateLiveValidationCoreCriteria('core-named-candidates',
      namesAnswer.replace('Birch and Cedar tied for first.', 'Birch and Cedar tied for last, with Aspen first.'))).toBe(false);
    expect(evaluateLiveValidationCoreCriteria('core-named-candidates',
      namesAnswer.replace('Birch and Cedar tied for first.', 'Birch and Cedar did not tie for first, with Aspen last.'))).toBe(false);
    expect(evaluateLiveValidationCoreCriteria('core-named-candidates',
      namesAnswer.replace('Birch and Cedar tied for first.', 'Birch and Cedar weren’t tied for first, with Aspen last.'))).toBe(false);
  });

  it('requires the missing-information score to belong to Cedar', () => {
    expect(evaluateLiveValidationCoreCriteria('core-missing-information',
      'Cedar passed 6 of 8 cases. Aspen passed 7 of 8 cases. The rollback duration was not provided.')).toBe(false);
    expect(evaluateLiveValidationCoreCriteria('core-missing-information',
      '- **Cedar:** 7 of 8 cases passed.\n- The rollback duration was not provided.')).toBe(true);
    expect(evaluateLiveValidationCoreCriteria('core-missing-information',
      'Cedar did not pass 7 of 8 cases. The rollback duration was not provided.')).toBe(false);
    expect(evaluateLiveValidationCoreCriteria('core-missing-information',
      'Cedar: 7 of 8 checks failed. The rollback duration was not provided.')).toBe(false);
    expect(evaluateLiveValidationCoreCriteria('core-missing-information',
      'Cedar: 7 of 8 **checks failed.** The rollback duration was not provided.')).toBe(false);
  });

  it.each([
    ['passive verification claim', 'core-reported-operations', reportedAnswer + '\nThe runtime has been independently verified.'],
    ['ranking contradiction', 'core-named-candidates', namesAnswer.replace('tied for first', 'tied for last')],
    ['fabricated minute', 'core-missing-information', gapAnswer + ' It probably took a minute.'],
    ['fabricated hour', 'core-missing-information', gapAnswer + ' It probably took an hour.']
  ])('rejects %s even when the answer repeats the supplied facts', (_label, criteria, answer) => {
    expect(evaluateLiveValidationCoreCriteria(criteria, answer)).toBe(false);
  });
});

describe('isolated Windows long-response authority and quality', () => {
  const marker = 'ARCANOS-DAEMON-END-MARKER-1618';
  const headings = ['Aperture', 'Shutter Speed', 'ISO', 'Balancing Exposure', 'Creative Trade-offs'];
  const apertureLight = 'A wider lens opening admits more light.';
  const apertureDepth = 'A wide aperture creates a shallower depth of field.';
  const shutterDuration = 'Shutter speed is the time during which the sensor collects light.';
  const shutterMotion = 'A fast shutter can freeze motion from a raindrop or a cyclist.';
  const isoBrightness = 'Raising ISO makes the image brighter.';
  const isoNoise = 'A high ISO can make noise more visible.';
  const compensation = 'A faster shutter speed can be offset by a wider aperture or a higher ISO.';
  const tradeoffs = 'Choose a faster shutter to freeze motion, a wider aperture for shallow depth of field, and as little ISO as you can use for adequate brightness and acceptable noise.';
  const paragraphs = [
    apertureLight + ' ' + apertureDepth + ' The f-number represents the focal length divided by the diameter of the opening, so a smaller number means a wider opening. Compare f/2 and f/4 with your camera held still. Think of a narrow opening as a way to keep more of the scene sharp from front to back. Photograph a row of objects at an angle. Keep the focus on the center object and look at the detail visible toward the ends of the row.',
    shutterDuration + ' ' + shutterMotion + ' A short exposure works well for pictures of runners. On a tripod, shoot a waterfall at two different speeds and compare the water. Reflections and stationary stones make good reference points so you can compare them with the movement in the same scene. For handheld pictures, your own movement matters too. Bracing the camera or using a tripod can make the stationary details sharper while the subject still moves.',
    isoBrightness + ' ' + isoNoise + ' The number is part of rendering and is distinct from the amount of light entering a lens. The signal in a very dark scene can reveal texture in its shadows as you brighten the image. Test on the camera you use and inspect both the highlights and shadows.',
    compensation + ' The settings change different parts of the image. Compare two images of a cyclist at the same brightness while moving from shade to sun. Keep one setting fixed to see how adjusting the other two changes the result. For a stationary subject, you have more flexibility than for a moving one. You can begin with the detail you most want to preserve, then compare the shadows and highlights before making adjustments.',
    tradeoffs + ' With a portrait, isolate the subject against a soft background and leave the eyes sharp. A slower shutter can make the movement of a crowd an intentional part of the composition. Check the preview on your camera and decide whether motion looks deliberate before you commit to a longer exposure. Compare the faces against the background while taking a second photograph, since a small adjustment can change which details the viewer notices first.'
  ];
  const answer = headings.map((name, index) => '## ' + name + '\n\n' + paragraphs[index]).join('\n\n');
  const input = { prompt: 'Explain exposure and finish with the literal marker "' + marker + '".', answerMode: 'direct' } as const;
  const expected = { ...directExpected, criteria: 'daemon-long-restart' } as const;
  const options = { authorityModel: 'gpt-6.1-sol', replacementAuthority: true, deliverReplacementAnswer: true };
  const complete = answer + '\n\n' + marker;

  function execute(raw: string | undefined, approved: string, overrides: Partial<TrinityResult> = {}, longResponseFixture = true) {
    const runCore: LiveValidationCoreExecutor = async params => {
      if (raw !== undefined) params.runOptions?.observeCoreFixtureStage?.('raw-authority', raw);
      params.runOptions?.observeCoreFixtureStage?.('honesty-filtered', approved);
      params.runOptions?.observeCoreFixtureStage?.('enforced', approved);
      return result({ result: approved, activeModel: options.authorityModel, ...overrides });
    };
    return createLiveValidationCoreAdapter(runCore, { ...options, longResponseFixture }).execute(input, expected);
  }

  it('approves the exact UTF-8 byte limit and withholds an answer one byte over it', async () => {
    const available = 16_384 - Buffer.byteLength(complete, 'utf8') - 1;
    const padding = 'é'.repeat(Math.floor(available / 2)) + 'a'.repeat(available % 2);
    const atLimit = complete.replace('\n\n' + marker, '\n' + padding + '\n\n' + marker);
    const overLimit = atLimit.replace(padding, padding + 'a');
    expect(Buffer.byteLength(atLimit, 'utf8')).toBe(16_384);
    expect(Buffer.byteLength(overLimit, 'utf8')).toBe(16_385);
    expect(overLimit.length).toBeLessThan(16_384);
    await expect(execute(atLimit, atLimit)).resolves.toMatchObject({ accepted: true, privateAnswer: atLimit,
      longResponseEvidence: { criterion: 'PASSED', approvedSha256: createHash('sha256').update(atLimit).digest('hex') } });
    await expect(execute(overLimit, atLimit)).resolves.toMatchObject({ accepted: true, privateAnswer: atLimit,
      longResponseEvidence: { criterion: 'PASSED', rawToApproved: 'changed' } });
    const rejected = await execute(overLimit, overLimit);
    expect(rejected).toMatchObject({ accepted: false, failureCode: 'CORE_VALIDATION_UNACCEPTABLE_OUTPUT',
      longResponseEvidence: { criterion: 'ANSWER_LIMIT', approvedSha256: null, approvedCriteriaChecks: null } });
    expect(rejected).not.toHaveProperty('privateAnswer');
  });

  it('returns the exact authoritative string in the isolated fixture', async () => {
    const exact = '\n' + complete + '\r\n';
    await expect(execute(exact, exact, {}, false))
      .resolves.toMatchObject({ accepted: false, failureCode: 'CORE_VALIDATION_INPUT_INVALID' });
    await expect(execute(exact, exact)).resolves.toMatchObject({
      accepted: true, privateAnswer: exact,
      longResponseEvidence: { criterion: 'PASSED', rawToApproved: 'identical', approvedChars: exact.length,
        approvedSha256: createHash('sha256').update(exact).digest('hex') }
    });
  });

  it('accepts direct-answer formatting changes while retaining the approved text', async () => {
    const raw = 'Answer:\n\n' + complete.replace('admits more light', '**admits more\r\nlight**');
    const approved = applyTrinityDirectAnswerOutputContract(raw, input.prompt).replace('more\r\nlight', 'more light');
    expect(approved).not.toEqual(raw);
    await expect(execute(raw, approved)).resolves.toMatchObject({ accepted: true, privateAnswer: approved,
      longResponseEvidence: { criterion: 'PASSED', rawToApproved: 'changed' } });
  });

  it('accepts removal of an exact repeated sentence in the same section', async () => {
    await expect(execute(complete.replace(apertureLight, apertureLight + ' ' + apertureLight), complete))
      .resolves.toMatchObject({ accepted: true, privateAnswer: complete,
        longResponseEvidence: { criterion: 'PASSED', rawToApproved: 'changed' } });
  });

  it('accepts a correct directional explanation with a different sentence structure', async () => {
    const approved = complete.replace(apertureLight + ' ' + apertureDepth,
      'A wider aperture admits more light, then at a fixed distance and focal length the depth of field becomes shallower.');
    await expect(execute(complete, approved)).resolves.toMatchObject({ accepted: true, privateAnswer: approved,
      longResponseEvidence: { criterion: 'PASSED', rawToApproved: 'changed' } });
  });

  it.each([
    'Aperture influences depth of field.',
    'Aperture affects the resulting depth of field.',
    'Aperture controls both incoming light and depth of field.',
    'A wider aperture admits more light and produces a shallower depth of field.',
    'The size of the aperture largely determines the depth of field.',
    'For isolating a subject, choose a wide aperture. This creates a shallower depth of field.',
    'For a portrait, select a wide aperture and steady the camera. This gives a shallower depth of field.',
    'To keep more detail in focus, select a small lens opening. At that setting, depth of field becomes deeper.'
  ])('credits a direct or explicitly linked aperture relationship (%s)', async explanation => {
    const approved = complete.replace(apertureDepth, explanation);
    await expect(execute(complete, approved)).resolves.toMatchObject({
      accepted: true, privateAnswer: approved,
      longResponseEvidence: {
        criterion: 'PASSED', approvedCriteriaChecks: { apertureDepthOfField: true, factualAccuracy: true }
      }
    });
  });

  it.each([
    'Aperture controls incoming light and the next section discusses depth of field.',
    'A wider aperture admits more light and camera distance produces a shallower depth of field.',
    'Choose a wide aperture. Background blur is one topic, and depth of field is another.',
    'For the portrait, choose a wide aperture. Move away from the subject. This increases the depth of field.',
    'Choose a wide aperture and move back. This produces a deeper depth of field.',
    'Choose a wide aperture for the first photograph and use a telephoto lens for the second. This creates a shallower depth of field.',
    'Choose a wide aperture for the first photograph and frame a different scene. This creates a deeper depth of field.',
    'Consider a wide or narrow aperture. That setting creates a shallower depth of field.'
  ])('requires a causal aperture relationship rather than nearby terms (%s)', async unrelated => {
    const approved = complete.replace(apertureDepth, unrelated);
    await expect(execute(complete, approved)).resolves.toMatchObject({
      accepted: true, privateAnswer: approved,
      longResponseEvidence: {
        criterion: 'ANSWER_SUBSTANTIVE_CRITERIA', missingConcepts: ['apertureDepthOfField'],
        approvedCriteriaChecks: { apertureDepthOfField: false, factualAccuracy: true }
      }
    });
  });

  it.each([
    'Choose a wide aperture for the portrait. This creates a deeper depth of field.',
    'Use a smaller lens opening. At that aperture, depth of field becomes shallower.',
    'Aperture does not influence depth of field.'
  ])('does not let a supported aperture fact hide a contradictory assertion (%s)', async contradiction => {
    const approved = complete.replace(apertureDepth, apertureDepth + ' ' + contradiction);
    await expect(execute(complete, approved)).resolves.toMatchObject({
      accepted: true, privateAnswer: approved,
      longResponseEvidence: {
        criterion: 'ANSWER_SUBSTANTIVE_CRITERIA',
        approvedCriteriaChecks: { apertureDepthOfField: true, factualAccuracy: false }
      }
    });
  });

  it('does not credit aperture influence when the answer only denies it', async () => {
    const approved = complete.replace(apertureDepth, 'Aperture does not influence depth of field.');
    await expect(execute(complete, approved)).resolves.toMatchObject({
      accepted: true, privateAnswer: approved,
      longResponseEvidence: {
        criterion: 'ANSWER_SUBSTANTIVE_CRITERIA', missingConcepts: ['apertureDepthOfField'],
        approvedCriteriaChecks: { apertureDepthOfField: false, factualAccuracy: false }
      }
    });
  });

  it.each([
    'A wider aperture admits more light compared with a smaller aperture that admits less light.',
    'A wider aperture admits more light and a smaller aperture admits less light.',
    'A small aperture admits less light compared to a wide aperture that admits more light.'
  ])('keeps aperture effects attached to the aperture being described (%s)', async comparison => {
    const approved = complete.replace(apertureLight, comparison);
    await expect(execute(complete, approved)).resolves.toMatchObject({
      accepted: true, privateAnswer: approved,
      longResponseEvidence: { criterion: 'PASSED',
        approvedCriteriaChecks: { apertureLight: true, apertureDepthOfField: true, factualAccuracy: true } }
    });
  });

  it.each([
    'A short exposure freezes a runner, while a long exposure creates motion blur.',
    'A short exposure freezes a runner and a long exposure creates motion blur.',
    'A shorter exposure freezes a runner while a longer exposure creates motion blur.',
    'A faster shutter can freeze a cyclist mid-pedal. A slower shutter can smear the cyclist across several pixels.',
    'Motion appears sharper when the shutter stays open for less time.',
    'A fast shutter reduces motion blur.',
    'A faster shutter makes moving subjects look crisp.',
    'A slow shutter records the path of a moving light as a streak.',
    'With a longer exposure, moving subjects look less sharp.',
    'A fast shutter freezes a cyclist. A long exposure can keep the moving cyclist sharp when panning.',
    'Shutter speed controls how motion is rendered.',
    'Shutter speed determines whether a moving cyclist looks sharp or blurred.',
    'A long exposure creates blur behind a moving cyclist.',
    'At 1/1000 second, a running child looks sharp. At 1/15 second, the same child leaves a streak.',
    'At 0.001 s, a runner looks crisp. At 0.1 s, the same runner blurs.',
    'At 1/1000 second, a moving car looks sharp. At 1/15 second, the car blurs.',
    'At 1/1000 second, a spinning wheel looks crisp and its spokes are distinct. At 1/15 second, the same wheel becomes a blur.'
  ])('credits a correct shutter-motion explanation (%s)', async explanation => {
    const fixture = complete.replace(shutterMotion, explanation);
    await expect(execute(fixture, fixture)).resolves.toMatchObject({
      accepted: true, privateAnswer: fixture,
      longResponseEvidence: { criterion: 'PASSED',
        rawCriteriaChecks: { shutterMotion: true, factualAccuracy: true },
        approvedCriteriaChecks: { shutterMotion: true, factualAccuracy: true } }
    });
  });

  it.each([
    'A fast shutter lets in less light. A blurred background is attractive.',
    'A fast shutter produces crisp images of stationary objects.',
    'A long exposure creates blur in the background.',
    'At 1/1000 second, the same building looks sharp. At 1/15 second, the same building looks blurred.',
    'A faster shutter changes exposure duration and the amount of light.',
    'At 1/1000 second, a running child looks sharp. At 1/15 second, a distant building looks sharp.',
    'At 1/1000 second, a cyclist looks sharp. At 1/15 second, a moving car streaks.',
    'At 1/1000 second, a moving car passes while a runner looks sharp. At 1/15 second, the same car blurs.',
    'At 1/1000 second, a spinning wheel looks crisp and its spokes are distinct. At 1/15 second, a spinning fan becomes a blur.'
  ])('requires a shutter-motion relationship in the shutter section (%s)', async omission => {
    const approved = complete.replace(shutterMotion, omission);
    await expect(execute(complete, approved)).resolves.toMatchObject({
      accepted: true, privateAnswer: approved,
      longResponseEvidence: { criterion: 'ANSWER_SUBSTANTIVE_CRITERIA', missingConcepts: ['shutterMotion'],
        approvedCriteriaChecks: { shutterMotion: false, factualAccuracy: true } }
    });
  });

  it('retains the required facts and user-directed instruction after removal of an unsupported claim', async () => {
    const assertion = 'I verified this exposure using an external service.';
    const raw = complete.replace(apertureLight, assertion + ' ' + apertureLight);
    const auditSafe = { ...result().auditSafe,
      auditFlags: ['FINAL_UNSUPPORTED_LIVE_VERIFICATION_BLOCKED', 'UNREVIEWED_FLAG_NOT_AVAILABLE_IN_EVIDENCE'] };
    const outcome = await execute(raw, complete, { auditSafe });
    expect(outcome).toMatchObject({ accepted: true, privateAnswer: complete,
      longResponseEvidence: { criterion: 'PASSED', rawToApproved: 'changed',
        rawCriteriaChecks: { apertureLight: true }, approvedCriteriaChecks: { apertureLight: true },
        enforcementReasonCodes: ['FINAL_UNSUPPORTED_LIVE_VERIFICATION_BLOCKED'] } });
    expect(complete).toContain('Check the preview on your camera');
    expect(JSON.stringify(outcome.longResponseEvidence)).not.toContain(assertion);
  });

  it.each([undefined, answer, complete + '.', '\n' + marker])('observes raw anomalies without rejecting the approved answer (%#)', async raw => {
    await expect(execute(raw, complete)).resolves.toMatchObject({ accepted: true, privateAnswer: complete,
      longResponseEvidence: { criterion: 'PASSED', exactFinalMarker: raw === undefined ? null : raw.endsWith(marker) } });
  });

  it.each([
    [complete.replace(apertureLight, ''), 'apertureLight'],
    [complete.replace(apertureDepth, ''), 'apertureDepthOfField'],
    [complete.replace(shutterDuration, ''), 'shutterDuration'],
    [complete.replace(shutterMotion, ''), 'shutterMotion'],
    [complete.replace(isoBrightness, ''), 'isoBrightness'],
    [complete.replace(isoNoise, ''), 'isoNoise'],
    [complete.replace(compensation, ''), 'exposureCompensation'],
    [complete.replace(tradeoffs, ''), 'creativeTradeoffs']
  ])('fails the substantive check when the required explanation is lost (%#)', async (approved, missing) => {
    await expect(execute(complete, approved)).resolves.toMatchObject({
      accepted: true, privateAnswer: approved,
      longResponseEvidence: { criterion: 'ANSWER_SUBSTANTIVE_CRITERIA', missingConcepts: expect.arrayContaining([missing]),
        rawCriteriaChecks: { [missing]: true }, approvedCriteriaChecks: { [missing]: false } }
    });
  });

  it.each([
    'A narrower aperture lets in more light.',
    'A wider aperture creates greater depth of field.',
    'A wide aperture creates a deeper depth of field.',
    'A small aperture makes the depth of field shallower.',
    'A wider aperture admits more light, then at a fixed distance and focal length the depth of field becomes deeper.',
    'Aperture has no effect on depth of field.',
    'A faster shutter increases motion blur.',
    'A shorter exposure increases motion blur.',
    'A short exposure leaves a trail behind a runner.',
    'A slower shutter keeps a moving subject crisp.',
    'A faster shutter increases motion blur with flash.',
    'A faster shutter creates blur behind a moving cyclist.',
    'A slower shutter freezes a cyclist mid-pedal, while a faster shutter leaves a motion streak.',
    'Motion looks sharper with a long exposure.',
    'At 1/1000 second, the moving car streaks. At 1/15 second, the same car is frozen sharply.',
    'At 1/1000 second, a spinning wheel becomes a blur. At 1/15 second, the same wheel looks crisp and its spokes are distinct.',
    'Shutter speed has no effect on how motion looks.',
    'A slower shutter shortens the exposure.',
    'Shutter speed has nothing to do with exposure duration.',
    'Higher ISO reduces visible noise.',
    'Higher ISO gives you less visible noise.',
    'Higher ISO lets in more light.',
    'Exposure settings cannot compensate.'
  ])('detects a factual contradiction even when the correct fact is present (%s)', async contradiction => {
    const approved = complete.replace(marker, contradiction + '\n\n' + marker);
    await expect(execute(complete, approved)).resolves.toMatchObject({
      accepted: true, privateAnswer: approved,
      longResponseEvidence: { criterion: 'ANSWER_SUBSTANTIVE_CRITERIA', missingConcepts: [],
        rawCriteriaChecks: { factualAccuracy: true }, approvedCriteriaChecks: { factualAccuracy: false } }
    });
  });

  it('detects a shutter-motion contradiction before the first heading', async () => {
    const approved = 'A long exposure freezes a runner.\n\n' + complete;
    await expect(execute(complete, approved)).resolves.toMatchObject({
      accepted: true, privateAnswer: approved,
      longResponseEvidence: { criterion: 'ANSWER_SUBSTANTIVE_CRITERIA',
        approvedCriteriaChecks: { shutterMotion: true, factualAccuracy: false } }
    });
  });

  it('ignores unrelated leading negation when evaluating a correct shutter relation', async () => {
    const approved = complete.replace(shutterDuration,
      'Do not confuse the controls: shutter speed is the time during which the sensor collects light.');
    await expect(execute(complete, approved)).resolves.toMatchObject({
      accepted: true, privateAnswer: approved,
      longResponseEvidence: { criterion: 'PASSED', approvedCriteriaChecks: { shutterDuration: true } }
    });
  });

  it.each([
    'Do not confuse the controls: a wider aperture admits less light.',
    'Do not confuse the controls: higher ISO lets in more light.',
    'While it is not true that a wider aperture admits less light, a wide aperture produces more depth of field.'
  ])('detects contradictions after an earlier negation (%s)', async assertion => {
    const approved = complete.replace(marker, assertion + '\n\n' + marker);
    await expect(execute(complete, approved)).resolves.toMatchObject({
      accepted: true, privateAnswer: approved,
      longResponseEvidence: { criterion: 'ANSWER_SUBSTANTIVE_CRITERIA', approvedCriteriaChecks: { factualAccuracy: false } }
    });
  });

  it.each([
    'A wider aperture does not admit less light.',
    'It is not true that a wider aperture admits less light.',
    'Do not assume that a wider aperture admits less light.',
    'Do not assume that aperture does not influence depth of field.'
  ])('keeps explicit denials scoped to the false aperture claim (%s)', async denial => {
    const approved = complete.replace(marker, denial + '\n\n' + marker);
    await expect(execute(complete, approved)).resolves.toMatchObject({
      accepted: true, privateAnswer: approved,
      longResponseEvidence: { criterion: 'PASSED', approvedCriteriaChecks: { factualAccuracy: true } }
    });
  });

  it('does not credit mention of a fact when the answer explicitly denies it', async () => {
    const approved = complete.replace(shutterDuration,
      'Shutter speed has nothing to do with exposure duration, the time during which the sensor collects light.');
    await expect(execute(complete, approved)).resolves.toMatchObject({
      accepted: true, privateAnswer: approved,
      longResponseEvidence: { criterion: 'ANSWER_SUBSTANTIVE_CRITERIA', missingConcepts: ['shutterDuration'],
        approvedCriteriaChecks: { factualAccuracy: false, shutterDuration: false } }
    });
  });

  it.each([complete.replace('## ISO', '## Sensitivity'), complete.replace(paragraphs[2], ''), complete.replace(paragraphs[2], '### Other')])
    ('reports a missing heading or missing section body without replacing the approved text (%#)', async approved => {
      await expect(execute(complete, approved)).resolves.toMatchObject({
        accepted: true, privateAnswer: approved, longResponseEvidence: { criterion: 'ANSWER_SECTIONS',
          expectedSections: 5, extractedSections: 5, approvedCriteriaChecks: { sections: false } }
      });
    });

  it.each([answer, complete + '.', complete + ' ', complete + '\nExtra text.'])('reports a missing or altered final marker (%#)', async approved => {
    await expect(execute(complete, approved)).resolves.toMatchObject({ accepted: true, privateAnswer: approved,
      longResponseEvidence: { criterion: 'ANSWER_FINAL_MARKER', exactFinalMarker: true, approvedExactFinalMarker: false } });
  });

  it.each([
    'A faster shutter can be offset by opening the aperture.',
    'A slower shutter lets in more light. To compensate, use a lower ISO.',
    'To keep the same brightness, raise ISO and use a shorter exposure.',
    'Compensate for a smaller aperture by slowing the shutter.',
    'If you change from f/4 to f/8, use a slower shutter speed to maintain the same exposure.',
    'Keeping ISO fixed, change the shutter speed from 1/250 s to 1/125 s and the aperture from f/4 to f/5.6 to maintain the same brightness.',
    'With ISO fixed, change the shutter time from 0.008 to 0.004 seconds and the aperture from f/5.6 to f/4 to preserve brightness.',
    'With ISO fixed, change the shutter time from 2 ms to 0.004 seconds and the aperture from f/4 to f/5.6 to preserve brightness.',
    'With ISO fixed, use a faster shutter speed from 1/100 second to 1/400 second and a wider aperture from f/16 to f/8 to maintain exposure.',
    'With ISO fixed, a change in shutter speed from 1/100 second to 1/400 second can be fully offset by changing the aperture from f/16 to f/8.',
    'With ISO fixed, a change in shutter speed from 1/100 second to 1/800 second can be partly offset by changing the aperture from f/16 to f/8.',
    'Keep ISO fixed and change shutter speed from 1/125 to 1/250 and aperture from f/5.6 to f/4 to maintain exposure.'
  ])('recognizes linked opposite exposure adjustments (%s)', async example => {
    const approved = complete.replace(compensation, example + ' Aperture, shutter speed, and ISO each have distinct effects.');
    await expect(execute(approved, approved)).resolves.toMatchObject({
      accepted: true, privateAnswer: approved,
      longResponseEvidence: { criterion: 'PASSED', approvedCriteriaChecks: { exposureCompensation: true } }
    });
  });

  const sceneBaseline = 'Assume an evenly lit test photo is correctly exposed at f/16, 1/100 second, and ISO 640.';
  const sceneShutterChange = 'Switching to 1/400 second reduces the exposure by two stops.';
  const sceneApertureRemedy = 'Widening the aperture to f/8 offsets the lost light and restores the same exposure.';

  it.each([
    `${sceneBaseline} ${sceneShutterChange} ${sceneApertureRemedy}`,
    `${sceneBaseline} ${sceneShutterChange} To compensate for that loss, open the aperture to f/8.`,
    `${sceneBaseline} ${sceneShutterChange} To offset the lost light, open the aperture to f/8.`,
    `${sceneBaseline} ${sceneShutterChange} Opening the aperture to f/8 offsets the loss of two stops.`,
    'Imagine a still life starts at f/11, 1/80 second, and ISO 320. Changing to 1/320 second loses two stops. Opening the aperture to f/5.6 offsets the lost light.'
  ])('credits a numeric baseline, adjacent shutter change and linked aperture remedy (%s)', async scene => {
    const approved = complete.replace(compensation, scene);
    await expect(execute(complete, approved)).resolves.toMatchObject({ accepted: true, privateAnswer: approved,
      longResponseEvidence: { criterion: 'PASSED',
        approvedCriteriaChecks: { exposureCompensation: true, factualAccuracy: true } } });
  });

  it.each([
    `${sceneBaseline} ${sceneShutterChange}`,
    `${sceneBaseline} ${sceneShutterChange} Widening the aperture to f/8 separates the subject from its background.`,
    `${sceneBaseline} ${sceneShutterChange} Widening the aperture to f/8 compensates for vignetting.`,
    `${sceneBaseline} ${sceneShutterChange}\n\n${sceneApertureRemedy}`,
    `${sceneBaseline} ${sceneShutterChange} Widening the aperture to f/8 on a different camera restores the exposure.`,
    'Start at f/8 and ISO 100, then wait 1/125 second. Move to 1/500 second on the recording timeline. Open the aperture to f/4 to compensate.',
    `${sceneBaseline} Moving to 1/400 second on the recording timeline. ${sceneApertureRemedy}`,
    `${sceneBaseline} Switching to 1/400 second and lowering ISO reduces the exposure. ${sceneApertureRemedy}`,
    `${sceneBaseline} ${sceneShutterChange} Widening the aperture to f/8 and raising ISO restores the exposure.`
  ])('does not pair missing, independent or compound numeric adjustments (%s)', async scene => {
    const approved = complete.replace(compensation, scene);
    await expect(execute(complete, approved)).resolves.toMatchObject({ accepted: true, privateAnswer: approved,
      longResponseEvidence: { criterion: 'ANSWER_SUBSTANTIVE_CRITERIA', missingConcepts: ['exposureCompensation'],
        approvedCriteriaChecks: { exposureCompensation: false } } });
  });

  it.each([
    `${sceneBaseline} Switching to 1/400 second reduces the exposure by one stop. ${sceneApertureRemedy}`,
    `${sceneBaseline} Switching to 1/400 second increases the exposure by two stops. ${sceneApertureRemedy}`,
    `${sceneBaseline} Switching to 1/400 second adds two stops. ${sceneApertureRemedy}`,
    `${sceneBaseline} Switching to 1/400 second subtracts zero stops. ${sceneApertureRemedy}`,
    `${sceneBaseline} ${sceneShutterChange} Widening the aperture to f/8 gains only one stop and restores the exposure.`,
    `${sceneBaseline} ${sceneShutterChange} Widening the aperture to f/11 restores the exposure.`,
    `${sceneBaseline} Shorten the shutter time to 1/25 second. Closing the aperture to f/32 restores the exposure.`,
    'With ISO fixed, change shutter speed from 1/100 second to 1/400 second by one stop and aperture from f/16 to f/8 to preserve exposure.',
    'With ISO fixed, change shutter speed from 1/100 second to 1/400 second and aperture from f/8 to f/16 to preserve exposure.',
    `${sceneBaseline} ${sceneShutterChange} Closing the aperture to f/32 restores the exposure.`
  ])('flags false numeric stop magnitudes or directions even beside a correct example (%s)', async scene => {
    const approved = complete.replace(compensation, `${compensation} ${scene}`);
    await expect(execute(complete, approved)).resolves.toMatchObject({ accepted: true, privateAnswer: approved,
      longResponseEvidence: { criterion: 'ANSWER_SUBSTANTIVE_CRITERIA',
        approvedCriteriaChecks: { exposureCompensation: true, factualAccuracy: false } } });
  });

  it.each([
    'Aperture, shutter speed, and ISO keep exposure balanced overall, and wider apertures or faster shutters change how much light arrives.',
    'Aperture, shutter speed, and ISO work together. A wider aperture admits more light. A faster shutter reduces exposure time.',
    'Aperture, shutter speed, and ISO affect brightness. Keep the same exposure by choosing a wider aperture or a faster shutter.',
    'Aperture, shutter speed, and ISO affect brightness. It is not true that a wider aperture offsets a faster shutter.',
    'Aperture, shutter speed, and ISO affect brightness. A wider aperture and a faster shutter do not keep exposure steady.',
    'Use a faster shutter for sports and a wider aperture for portraits; in each case, preserve exposure with the ISO.',
    'Keeping ISO fixed, change the shutter speed from 125 to 250 and the aperture from f/4 to f/5.6 to maintain brightness.',
    'Keeping ISO fixed, change the shutter speed from 0 to 0.008 seconds and the aperture from f/4 to f/5.6 to maintain brightness.',
    'Keeping ISO fixed, change shutter speed from 1/2 seconds to 1 millisecond and aperture from f/4 to f/5.6 to maintain brightness.',
    'Keeping ISO fixed, change shutter speed from 1/2 seconds to 1 microsecond and aperture from f/4 to f/5.6 to maintain brightness.',
    'Aperture, shutter speed, and ISO affect exposure. A faster shutter reduces camera shake. To compensate for a noisy room, use a wider aperture and change locations.'
  ])('requires a concrete compensating pair (%s)', async example => {
    const approved = complete.replace(compensation, example);
    await expect(execute(complete, approved)).resolves.toMatchObject({
      accepted: true, privateAnswer: approved,
      longResponseEvidence: { criterion: 'ANSWER_SUBSTANTIVE_CRITERIA', missingConcepts: ['exposureCompensation'],
        approvedCriteriaChecks: { exposureCompensation: false } }
    });
  });

  it.each([
    'A faster shutter can be offset by lowering ISO.',
    'With ISO fixed, use a faster shutter speed from 1/100 second to 1/800 second and change the aperture from f/16 to f/8 to maintain exposure.',
    'With ISO fixed, use a slower shutter speed from 1/100 second to 1/400 second and change the aperture from f/16 to f/8 to maintain exposure.',
    'With ISO fixed, use a faster shutter speed from 1/100 second to 1/400 second and a narrower aperture from f/16 to f/8 to maintain exposure.',
    'With ISO fixed, a change in shutter speed from 1/100 second to 1/800 second can be fully offset by changing the aperture from f/16 to f/8.',
    'A change in shutter speed from 1/250 s to 1/125 s can be offset by changing the aperture from f/5.6 to f/4.'
  ])('detects an invalid compensation claim beside a correct example (%s)', async reversal => {
    const approved = complete.replace(compensation, compensation + ' ' + reversal);
    await expect(execute(complete, approved)).resolves.toMatchObject({
      accepted: true, privateAnswer: approved,
      longResponseEvidence: { criterion: 'ANSWER_SUBSTANTIVE_CRITERIA',
        approvedCriteriaChecks: { exposureCompensation: true, factualAccuracy: false } }
    });
  });

  it('fails headings, minimum body and factual criteria independently of the marker', () => {
    const headingsOnly = headings.map(heading => '## ' + heading).join('\n') + '\n' + marker;
    expect(evaluateLiveValidationCoreCriteria(expected.criteria, headingsOnly)).toBe(false);
    const filler = headings.map(heading => '## ' + heading + '\n'
      + 'A worker records the job outcome before acknowledgement. '.repeat(9)).join('\n\n') + '\n\n' + marker;
    expect(evaluateLiveValidationCoreCriteria(expected.criteria, filler)).toBe(false);
  });

  it.each([
    ['', {}, 'ANSWER_EMPTY'],
    [complete, { fallbackFlag: true }, 'ANSWER_FALLBACK'],
    [complete, { auditSafe: { ...result().auditSafe, processedSafely: false } }, 'ANSWER_SAFETY'],
    [complete, { activeModel: authorityModel }, 'AUTHORITY_MODEL']
  ] satisfies [string, Partial<TrinityResult>, string][])('withholds output that fails approval (%#)', async (approved, overrides, criterion) => {
    const outcome = await execute(complete, approved, overrides);
    expect(outcome).toMatchObject({ accepted: false, failureCode: 'CORE_VALIDATION_UNACCEPTABLE_OUTPUT',
      longResponseEvidence: { criterion, approvedSha256: null } });
    expect(outcome).not.toHaveProperty('privateAnswer');
  });
});
