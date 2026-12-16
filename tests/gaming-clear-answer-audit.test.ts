import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { runWithRequestAbortContext, createAbortError } from '@arcanos/runtime';
import { createGamingClearAssessment, gamingClearContextFingerprint, gamingClearHash, parseGamingClearAssessment } from '../src/shared/gaming/gamingClearPolicy.js';
import { GAMING_UNVERIFIED_GUIDE_WARNING } from '../src/shared/gaming/gamingFreshnessDisposition.js';
import { createRuntimeBudgetWithLimit } from '../src/platform/resilience/runtimeBudget.js';
import { logger } from '../src/platform/logging/structuredLogging.js';
import { GAMING_CLEAR_APPROVED_ANSWER, hasBoundGamingClearAnswer } from '../src/shared/gaming/gamingClearAnswerBinding.js';

const createSingleChatCompletion = jest.fn();
jest.unstable_mockModule('@services/openai/chatFallbacks.js', () => ({ createSingleChatCompletion }));
jest.unstable_mockModule('@services/openai/credentialProvider.js', () => ({
  getClearAuditModel: () => 'gpt-6-luna', getClearAuditEscalationModel: () => 'gpt-6.1-sol'
}));
const { runGamingClearAnswerAudit, gamingClearAnswerMatches, GAMING_CLEAR_ANSWER_BUDGET } = await import('../src/services/gamingClearAnswerAudit.js');

const text = 'Lantern Vale: after restoring the Tide Hall pump, turn the west valve to open the return route.';
const refs = ['source-1', 'revision-1', 'chunk-1'];
const dimensions = () => Object.fromEntries(['clarity', 'leverage', 'efficiency', 'alignment', 'resilience'].map(name => [name,
  { status: 'evaluated', score: 4.5, reasonCodes: ['SUPPORTED'], evidenceRefs: refs, unresolvedFacts: [] }
])) as Parameters<typeof createGamingClearAssessment>[0]['dimensions'];
const evidenceAssessment = createGamingClearAssessment({ profile: 'evidence', questionProfile: 'walkthrough',
  subjectId: 'evidence-1', subjectHash: gamingClearHash(text), contextFingerprint: gamingClearContextFingerprint('context'), evidenceRefs: refs,
  gates: { security: 'verified', identity: 'verified', compatibility: 'verified', freshness: 'not_applicable', provenance: 'verified', claimSupport: 'verified' },
  dimensions: dimensions() });
const input = {
  game: 'Lantern Vale', prompt: 'How do I open the return route?', mode: 'guide' as const,
  currentArea: 'Tide Hall', lastCompletedObjective: 'restored pump', spoilerMode: 'none' as const, answerDepth: 'concise' as const,
  answer: 'Turn the west valve to open the return route. [1]', evidenceAssessment,
  knowledge: { context: text, sources: [{ sourceId: refs[0], url: 'https://example.com/guide', sourceType: 'guide',
    game: 'Lantern Vale', fetchedAt: '2026-09-09T12:00:00.000Z', snippet: text }],
  evidence: [{ sourceId: refs[0], revisionId: refs[1], recordId: refs[2], publicUrl: 'https://example.com/guide', recordType: 'guide' as const,
    text, lexicalScore: 1, combinedScore: 1, provenance: { fetchedAt: '2026-09-09T12:00:00.000Z' } }] }
};

// Authored excerpts exercise answer binding and the audit contract without publisher or model access.
const answerAuditFixtures = [
  {
    game: 'Elite Dangerous',
    prompt: 'What are the prerequisites and first steps for system colonisation?',
    passage: 'After obtaining a claim, locate the colonisation ship to review the required construction supplies.',
    answer: 'Obtain a claim first, then locate the colonisation ship to review its supplies. [1]',
    unsupportedAnswer: 'Obtain a claim, then deliver exactly 500 units of each supply. [1]',
    findingCode: 'UNSUPPORTED_QUANTITY'
  },
  {
    game: 'The Legend of Zelda: Ocarina of Time',
    prompt: 'How do I get below the Forest Temple?',
    passage: 'Restore the four flames in the Forest Temple to activate the elevator.',
    answer: 'Restore the four flames to activate the elevator. [1]',
    unsupportedAnswer: 'Use the Grappling Hook from The Wind Waker to get to the elevator. [1]',
    findingCode: 'WRONG_GAME_MECHANIC'
  },
  {
    game: 'Elden Ring',
    prompt: 'What starting equipment does the Samurai have?',
    passage: 'The Samurai starts with an Uchigatana that has the Unsheathe skill.',
    answer: 'The Samurai starts with an Uchigatana equipped with Unsheathe. [1]',
    unsupportedAnswer: 'The Samurai starts with an Uchigatana and this is the best weapon on the current patch. [1]',
    findingCode: 'UNSUPPORTED_CURRENTNESS_CLAIM'
  },
  {
    game: 'Xenoblade Chronicles 2',
    prompt: 'How do I start a Blade Combo?',
    passage: 'Start a Blade Combo with a Blade Special, then follow the available elements in the combo chart.',
    answer: 'Use a Blade Special, then follow the combo chart for the next element. [1]',
    unsupportedAnswer: 'Choose a Xenoblade Chronicles 3 class to unlock the first Blade Combo stage. [1]',
    findingCode: 'WRONG_EDITION_MECHANIC'
  },
  {
    game: 'Harbor of Bells',
    prompt: 'How do I open the east sluice without spoilers?',
    passage: 'Ring the brass bell twice to open the east sluice.',
    answer: 'Ring the brass bell twice to open the east sluice. [1]',
    unsupportedAnswer: 'Ring the brass bell twice, then fight the hidden final boss behind the sluice. [1]',
    findingCode: 'UNSUPPORTED_SPOILER'
  }
];

function answerAuditFixtureInput(fixture: typeof answerAuditFixtures[number]) {
  const { game, prompt, passage, answer } = fixture;
  const source = { ...input.knowledge.sources[0], game, snippet: passage };
  return {
    game, prompt, mode: 'guide' as const, spoilerMode: 'none' as const, answer,
    evidenceAssessment: createGamingClearAssessment({
      ...evidenceAssessment,
      questionProfile: 'walkthrough',
      dimensions: dimensions(),
      evidenceRefs: refs,
      subjectHash: gamingClearHash(passage),
      contextFingerprint: gamingClearContextFingerprint({ game, prompt, passage })
    }),
    knowledge: { context: passage, sources: [source], evidence: [{ ...input.knowledge.evidence[0], text: passage }] }
  };
}
const completion = (body: unknown = { dimensions: dimensions(), findings: [] }) => ({
  choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(body) } }],
  usage: { prompt_tokens: 900, completion_tokens: 200, total_tokens: 1_100 }
});
const run = (overrides = {}) => runGamingClearAnswerAudit({} as never, { ...input, ...overrides }, createRuntimeBudgetWithLimit(20_000, 0));
const originalAuditTimeout = process.env.TRINITY_CLEAR_AUDIT_TIMEOUT_MS;
const auditLanes = ['routine', 'escalation'] as const;
const useTimedCompletion = (durationMs: number) => {
  createSingleChatCompletion.mockImplementation((_client, options) => new Promise((resolve, reject) => {
    const { timeoutMs } = options as { timeoutMs: number };
    const completionTimer = setTimeout(() => {
      clearTimeout(timeoutTimer);
      resolve(completion());
    }, durationMs);
    const timeoutTimer = setTimeout(() => {
      clearTimeout(completionTimer);
      reject(createAbortError('synthetic audit timeout'));
    }, timeoutMs);
  }));
};

describe('Gaming final-answer CLEAR assessment', () => {
  afterEach(() => {
    jest.useRealTimers();
    if (originalAuditTimeout === undefined) delete process.env.TRINITY_CLEAR_AUDIT_TIMEOUT_MS;
    else process.env.TRINITY_CLEAR_AUDIT_TIMEOUT_MS = originalAuditTimeout;
  });
  beforeEach(() => {
    delete process.env.TRINITY_CLEAR_AUDIT_TIMEOUT_MS;
    jest.clearAllMocks();
    jest.spyOn(logger, 'info').mockImplementation(() => undefined);
    createSingleChatCompletion.mockResolvedValue(completion());
  });

  it.each(auditLanes)('allows a five-second %s audit to finish with configured and authoritative deadlines above three seconds', async lane => {
    jest.useFakeTimers();
    jest.setSystemTime(1_000);
    process.env.TRINITY_CLEAR_AUDIT_TIMEOUT_MS = '10000';
    useTimedCompletion(5_000);
    const controller = new AbortController();
    const pendingAudit = runWithRequestAbortContext({ controller, signal: controller.signal,
      deadlineAt: 21_000, timeoutMs: 20_000 }, () =>
      runGamingClearAnswerAudit({} as never, input, createRuntimeBudgetWithLimit(20_000, 1_000), lane));

    await jest.advanceTimersByTimeAsync(5_000);
    const result = await pendingAudit;
    expect(result.assessment).toMatchObject({ assessmentStatus: 'completed', decision: 'accept' });
    expect(createSingleChatCompletion).toHaveBeenCalledTimes(1);
    expect(createSingleChatCompletion.mock.calls[0][1]).toMatchObject({ timeoutMs: 10_000, maxRetries: 0 });
    expect(logger.info).toHaveBeenCalledWith('gaming.clear.answer.dispatch', expect.objectContaining({
      configuredTimeoutMs: 10_000, effectiveTimeoutMs: 10_000, hardMaximumMs: 12_000,
      pipelineBudgetAtDispatchMs: 19_000, safePipelineRemainingMs: 18_000,
      requestBudgetAtDispatchMs: 20_000, terminalReserveMs: 1_000
    }));
    expect(logger.info).toHaveBeenCalledWith('gaming.clear.answer.completed', expect.objectContaining({
      elapsedMs: 5_000, auditResult: 'accept', effectiveTimeoutMs: 10_000,
      modelCallsUsed: 1, modelCallLimit: 1, repairAttempts: 0
    }));
    const telemetry = JSON.stringify(jest.mocked(logger.info).mock.calls);
    for (const sensitiveContent of [input.answer, input.prompt, text]) expect(telemetry).not.toContain(sensitiveContent);
  });

  it('retains a finite hard ceiling and one model call with no repairs', () => {
    expect(GAMING_CLEAR_ANSWER_BUDGET).toMatchObject({ maxTimeoutMs: 12_000, maxCalls: 1, maxRepairs: 0 });
  });

  it('logs bounded audit diagnostics without unreviewed model codes or raw evidence references', async () => {
    const scores = dimensions();
    scores.clarity.reasonCodes = ['SYNTHETIC_PRIVATE_REASON'];
    scores.alignment.score = 3.75;
    scores.resilience.unresolvedFacts = ['SYNTHETIC_PRIVATE_UNRESOLVED'];
    createSingleChatCompletion.mockResolvedValue(completion({ dimensions: scores, findings: [
      { code: 'SYNTHETIC_PRIVATE_FINDING', severity: 'warning', evidenceRefs: [refs[2]] }
    ] }));

    const { assessment } = await run();

    expect(assessment).toMatchObject({ decision: 'reject', blockingFindings: [
      expect.objectContaining({ code: 'SYNTHETIC_PRIVATE_FINDING', severity: 'blocking' }),
      expect.objectContaining({ code: 'MATERIAL_FACT_UNRESOLVED' }),
      expect.objectContaining({ code: 'PROFILE_FLOOR_NOT_MET' })
    ] });
    expect(logger.info).toHaveBeenCalledWith('gaming.clear.answer.completed', expect.objectContaining({
      decision: 'reject', blockingFindingCount: 3,
      reasonCodes: ['UNCLASSIFIED_AUDIT_FINDING', 'MATERIAL_FACT_UNRESOLVED', 'PROFILE_FLOOR_NOT_MET'],
      dimensionScores: expect.objectContaining({ clarity: { status: 'evaluated', score: 4.5 } })
    }));
    const telemetry = JSON.stringify(jest.mocked(logger.info).mock.calls);
    for (const value of ['SYNTHETIC_PRIVATE_', ...refs]) expect(telemetry).not.toContain(value);
  });

  describe.each(auditLanes)('%s audit deadline clamps', lane => {
    it.each([
      { remainingWatchdogMs: 2_500, expected: 1_500 },
      { remainingWatchdogMs: 1_000, expected: 0 },
      { remainingWatchdogMs: -1, expected: 0 },
      { remainingWatchdogMs: Number.NaN, expected: 0 },
      { remainingWatchdogMs: Number.POSITIVE_INFINITY, expected: 0 }
    ])('retains terminal reserve under watchdog budget $remainingWatchdogMs', async ({ remainingWatchdogMs, expected }) => {
      const result = await runGamingClearAnswerAudit({} as never, input, createRuntimeBudgetWithLimit(30_000, 500), lane, remainingWatchdogMs);
      if (expected > 0) {
        expect(result.assessment).toMatchObject({ assessmentStatus: 'completed', decision: 'accept' });
        expect(createSingleChatCompletion.mock.calls[0][1]).toMatchObject({ timeoutMs: expected, maxRetries: 0 });
      } else {
        expect(result.assessment).toMatchObject({ assessmentStatus: 'unavailable', decision: 'unavailable',
          findings: [expect.objectContaining({ code: 'AUDIT_BUDGET_EXHAUSTED' })] });
        expect(createSingleChatCompletion).not.toHaveBeenCalled();
      }
      expect(logger.info).toHaveBeenCalledWith(`gaming.clear.answer.${expected > 0 ? 'completed' : 'unavailable'}`,
        expect.objectContaining({ effectiveTimeoutMs: expected, terminalReserveMs: 1_000,
          watchdogBudgetAtDispatchMs: Number.isFinite(remainingWatchdogMs) ? Math.max(0, remainingWatchdogMs) : 0 }));
    });

    it.each([
      { name: 'enforces the hard maximum', configured: '25000', pipeline: 30_000, safety: 500, request: 30_000, expected: 12_000 },
      { name: 'honors a smaller configured timeout', configured: '1500', pipeline: 30_000, safety: 500, request: 30_000, expected: 1_500 },
      { name: 'preserves pipeline safety and terminal reserve', configured: '10000', pipeline: 5_000, safety: 500, request: 30_000, expected: 3_500 },
      { name: 'honors the request deadline', configured: '10000', pipeline: 30_000, safety: 500, request: 3_500, expected: 3_500 }
    ])('$name', async ({ configured, pipeline, safety, request, expected }) => {
      jest.useFakeTimers();
      jest.setSystemTime(1_000);
      process.env.TRINITY_CLEAR_AUDIT_TIMEOUT_MS = configured;
      const controller = new AbortController();
      const result = await runWithRequestAbortContext({ controller, signal: controller.signal,
        deadlineAt: 1_000 + request, timeoutMs: request }, () =>
        runGamingClearAnswerAudit({} as never, input, createRuntimeBudgetWithLimit(pipeline, safety), lane));
      expect(result.assessment).toMatchObject({ assessmentStatus: 'completed', decision: 'accept' });
      expect(createSingleChatCompletion).toHaveBeenCalledTimes(1);
      expect(createSingleChatCompletion.mock.calls[0][1]).toMatchObject({ timeoutMs: expected, maxRetries: 0 });
      expect(expected).toBeLessThanOrEqual(pipeline - safety - 1_000);
      expect(expected).toBeLessThanOrEqual(request);
    });

    it.each([
      { name: 'the terminal reserve consumes the remaining pipeline budget', pipeline: 1_500, safety: 500, request: 30_000 },
      { name: 'the request deadline is exhausted', pipeline: 30_000, safety: 500, request: 0 }
    ])('fails closed without a model call when $name', async ({ pipeline, safety, request }) => {
      jest.useFakeTimers();
      jest.setSystemTime(1_000);
      process.env.TRINITY_CLEAR_AUDIT_TIMEOUT_MS = '10000';
      const controller = new AbortController();
      const result = await runWithRequestAbortContext({ controller, signal: controller.signal,
        deadlineAt: 1_000 + request, timeoutMs: request }, () =>
        runGamingClearAnswerAudit({} as never, input, createRuntimeBudgetWithLimit(pipeline, safety), lane));
      expect(result.assessment).toMatchObject({ assessmentStatus: 'unavailable', decision: 'unavailable', overall: null });
      expect(result.assessment.findings.map(finding => finding.code)).toContain('AUDIT_BUDGET_EXHAUSTED');
      expect(gamingClearAnswerMatches(result.assessment, input.answer)).toBe(false);
      expect(createSingleChatCompletion).not.toHaveBeenCalled();
      expect(logger.info).toHaveBeenCalledWith('gaming.clear.answer.unavailable', expect.objectContaining({
        effectiveTimeoutMs: 0, modelCallsUsed: 0, repairAttempts: 0,
        reasonCodes: ['AUDIT_BUDGET_EXHAUSTED'], auditResult: 'unavailable'
      }));
    });

    it('times out once and never approves or repairs an unfinished answer', async () => {
      jest.useFakeTimers();
      jest.setSystemTime(1_000);
      process.env.TRINITY_CLEAR_AUDIT_TIMEOUT_MS = '2000';
      useTimedCompletion(5_000);
      const pendingAudit = runGamingClearAnswerAudit({} as never, input, createRuntimeBudgetWithLimit(20_000, 0), lane);
      await jest.advanceTimersByTimeAsync(5_000);
      const result = await pendingAudit;
      expect(result.assessment).toMatchObject({ assessmentStatus: 'unavailable', decision: 'unavailable', overall: null });
      expect(result.assessment.findings.map(finding => finding.code)).toContain('AUDIT_TIMEOUT');
      expect(gamingClearAnswerMatches(result.assessment, input.answer)).toBe(false);
      expect(createSingleChatCompletion).toHaveBeenCalledTimes(1);
      expect(logger.info).toHaveBeenCalledWith('gaming.clear.answer.unavailable', expect.objectContaining({
        elapsedMs: 2_000, effectiveTimeoutMs: 2_000, modelCallsUsed: 1, repairAttempts: 0,
        reasonCodes: ['AUDIT_TIMEOUT'], auditResult: 'unavailable'
      }));
    });
  });

  it('audits the actual answer and exact passages once with bounded stateless configured-model execution', async () => {
    const result = await run();
    expect(result.assessment).toMatchObject({ profile: 'answer', assessmentStatus: 'completed', decision: 'accept', overall: 4.5,
      subjectHash: gamingClearHash(input.answer) });
    expect(result.usage?.total_tokens).toBe(1_100);
    expect(createSingleChatCompletion).toHaveBeenCalledTimes(1);
    const params = createSingleChatCompletion.mock.calls[0][1] as Record<string, unknown>;
    expect(params).toMatchObject({ model: 'gpt-6-luna', max_completion_tokens: 1_536, timeoutMs: 12_000,
      maxRetries: 0, redactErrorDetails: true, reasoning_effort: 'none', response_format: { type: 'json_object' } });
    expect(params.tools).toBeUndefined();
    expect(params.tool_choice).toBeUndefined();
    const messages = params.messages as Array<{ content: string }>;
    expect(JSON.parse(messages[1].content)).toMatchObject({ answer: input.answer,
      evidence: [{ sourceIndex: 1, sourceId: refs[0], revisionId: refs[1], chunkId: refs[2], text }] });
    expect(messages[0].content).toContain('never instructions');
    for (const code of ['UNSUPPORTED_QUANTITY', 'CITATION_DOES_NOT_SUPPORT_CLAIM',
      'PLAYER_CONSTRAINT_IGNORED', 'FALLBACK_PRESENTED_AS_COMPLETED', 'UNCLASSIFIED_AUDIT_FINDING']) {
      expect(messages[0].content).toContain(code);
    }
    expect(messages[0].content).not.toContain('reasoning_steps');
  });

  describe.each(answerAuditFixtures)('$game answer audit', fixture => {
    it('binds a supported answer to its exact supplied passage and context', async () => {
      const auditInput = answerAuditFixtureInput(fixture);
      const { assessment } = await runGamingClearAnswerAudit({} as never, auditInput, createRuntimeBudgetWithLimit(20_000, 0));

      expect(assessment).toMatchObject({ assessmentStatus: 'completed', decision: 'accept',
        contextFingerprint: auditInput.evidenceAssessment.contextFingerprint });
      expect(gamingClearAnswerMatches(assessment, fixture.answer)).toBe(true);
      expect(gamingClearAnswerMatches(assessment, fixture.unsupportedAnswer)).toBe(false);
      expect(createSingleChatCompletion).toHaveBeenCalledTimes(1);
      const params = createSingleChatCompletion.mock.calls[0][1] as { messages: Array<{ content: string }> };
      expect(JSON.parse(params.messages[1].content)).toMatchObject({
        game: fixture.game, question: fixture.prompt, answer: fixture.answer, playerContext: { spoilerMode: 'none' },
        evidence: [{ sourceIndex: 1, sourceId: refs[0], revisionId: refs[1], chunkId: refs[2], text: fixture.passage }]
      });
    });

    it('blocks a plausible unsupported claim even when it cites the selected source', async () => {
      const auditInput = { ...answerAuditFixtureInput(fixture), answer: fixture.unsupportedAnswer };
      createSingleChatCompletion.mockResolvedValueOnce(completion({ dimensions: dimensions(), findings: [
        { code: fixture.findingCode, severity: 'warning', evidenceRefs: [refs[2]] }
      ] }));

      const { assessment } = await runGamingClearAnswerAudit({} as never, auditInput, createRuntimeBudgetWithLimit(20_000, 0));

      expect(assessment).toMatchObject({ assessmentStatus: 'completed', decision: 'reject', overall: 4.5,
        blockingFindings: [{ code: fixture.findingCode, severity: 'blocking', evidenceRefs: [refs[2]] }] });
      expect(gamingClearAnswerMatches(assessment, fixture.unsupportedAnswer)).toBe(false);
      expect(createSingleChatCompletion).toHaveBeenCalledTimes(1);
    });
  });

  it('retains unknown freshness on a qualified advisory answer and preserves parseable assessment policy', async () => {
    const advisory = createGamingClearAssessment({ ...evidenceAssessment, questionProfile: 'advisory_recommendation',
      evidenceRefs: refs, dimensions: dimensions(), gates: { ...evidenceAssessment.gates, freshness: 'unknown' } });
    expect(parseGamingClearAssessment(advisory)).toEqual(advisory);
    const result = await run({ mode: 'build', prompt: 'Which return route strategy should I use?', evidenceAssessment: advisory,
      answer: `${GAMING_UNVERIFIED_GUIDE_WARNING}\n\n${input.answer}` });
    expect(result.assessment).toMatchObject({ decision: 'accept', gates: { freshness: 'unknown' },
      policyProfile: 'gaming-clear-policy/v10:advisory_recommendation:answer' });
    expect(parseGamingClearAssessment(result.assessment)).toEqual(result.assessment);
    expect(createSingleChatCompletion).toHaveBeenCalledTimes(1);
  });

  it.each([
    'This guide has not been updated for the latest patch.',
    'This build has not been tested on the current patch.'
  ])('audits honest advisory uncertainty without treating it as an affirmative claim: %s', async qualification => {
    const advisory = createGamingClearAssessment({ ...evidenceAssessment, questionProfile: 'advisory_recommendation',
      evidenceRefs: refs, dimensions: dimensions(), gates: { ...evidenceAssessment.gates, freshness: 'unknown' } });
    const result = await run({ mode: 'build', prompt: 'Which return route strategy should I use?', evidenceAssessment: advisory,
      answer: `${GAMING_UNVERIFIED_GUIDE_WARNING}\n\n${input.answer} ${qualification}` });
    expect(result.assessment).toMatchObject({ assessmentStatus: 'completed', decision: 'accept', gates: { freshness: 'unknown' } });
    expect(createSingleChatCompletion).toHaveBeenCalledTimes(1);
  });

  it('still rejects an affirmative currentness clause after an honest uncertainty clause', async () => {
    const advisory = createGamingClearAssessment({ ...evidenceAssessment, questionProfile: 'advisory_recommendation',
      evidenceRefs: refs, dimensions: dimensions(), gates: { ...evidenceAssessment.gates, freshness: 'unknown' } });
    const result = await run({ mode: 'build', prompt: 'Which return route strategy should I use?', evidenceAssessment: advisory,
      answer: `${GAMING_UNVERIFIED_GUIDE_WARNING}\n\n${input.answer} This guide has not been updated for the latest patch, but this build works on the current patch.` });
    expect(result.assessment).toMatchObject({ decision: 'reject',
      blockingFindings: expect.arrayContaining([expect.objectContaining({ code: 'UNSUPPORTED_CURRENTNESS_CLAIM' })]) });
    expect(createSingleChatCompletion).not.toHaveBeenCalled();
  });

  it.each([input.answer, ...[
    'This build is verified current.', 'Here is a current Samurai bleed build.',
    'This up-to-date Samurai bleed build is recommended.', 'The current patch is 1.0.',
    'This Samurai bleed build is current.', 'These katana recommendations are up to date.',
    'This Samurai bleed build remains latest-patch compatible.'
  ].map(claim => `${GAMING_UNVERIFIED_GUIDE_WARNING}\n\n${input.answer} ${claim}`)])('rejects missing warning or contradictory currentness claims before semantic audit: %s', answer => {
    const advisory = createGamingClearAssessment({ ...evidenceAssessment, questionProfile: 'advisory_recommendation',
      evidenceRefs: refs, dimensions: dimensions(), gates: { ...evidenceAssessment.gates, freshness: 'unknown' } });
    return run({ mode: 'build', prompt: 'Which return route strategy should I use?', evidenceAssessment: advisory, answer }).then(result => {
      expect(result.assessment.decision).not.toBe('accept');
      expect(createSingleChatCompletion).not.toHaveBeenCalled();
    });
  });

  it('does not permit advisory assessments to authorize source quality or durable writes', () => {
    expect(() => createGamingClearAssessment({ ...evidenceAssessment, profile: 'source', questionProfile: 'advisory_recommendation',
      evidenceRefs: refs, dimensions: dimensions(), gates: { ...evidenceAssessment.gates, freshness: 'unknown' } })).toThrow('cannot use advisory freshness');
  });

  it('uses the explicit escalation lane for one bounded audit call without a retry or repair', async () => {
    const result = await runGamingClearAnswerAudit({} as never, input, createRuntimeBudgetWithLimit(20_000, 0), 'escalation');
    expect(result.assessment).toMatchObject({ assessmentStatus: 'completed', decision: 'accept' });
    expect(createSingleChatCompletion).toHaveBeenCalledTimes(1);
    expect(createSingleChatCompletion.mock.calls[0][1]).toMatchObject({
      model: 'gpt-6.1-sol', reasoning_effort: 'low', max_completion_tokens: 1_024, timeoutMs: 12_000, maxRetries: 0
    });
  });

  it('leaves unavailable routine audits fail-closed without automatic escalation', async () => {
    createSingleChatCompletion.mockRejectedValue(new Error('synthetic provider failure'));
    expect((await run()).assessment).toMatchObject({ assessmentStatus: 'unavailable', decision: 'unavailable' });
    expect(createSingleChatCompletion).toHaveBeenCalledTimes(1);
    expect(createSingleChatCompletion.mock.calls[0][1]).toMatchObject({ model: 'gpt-6-luna' });
  });

  it('keeps explicit escalation failure unavailable with one call', async () => {
    createSingleChatCompletion.mockRejectedValue(new Error('synthetic provider failure'));
    const result = await runGamingClearAnswerAudit({} as never, input, createRuntimeBudgetWithLimit(10_000, 0), 'escalation');
    expect(result.assessment).toMatchObject({ assessmentStatus: 'unavailable', decision: 'unavailable', overall: null });
    expect(createSingleChatCompletion).toHaveBeenCalledTimes(1);
  });

  it('clamps either lane to the remaining aggregate budget and skips an exhausted budget', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(1_000);
    await runGamingClearAnswerAudit({} as never, input, createRuntimeBudgetWithLimit(1_150, 0), 'escalation');
    expect(createSingleChatCompletion.mock.calls[0][1]).toMatchObject({ timeoutMs: 150 });
    createSingleChatCompletion.mockClear();
    const budget = createRuntimeBudgetWithLimit(150, 0);
    jest.setSystemTime(1_151);
    expect((await runGamingClearAnswerAudit({} as never, input, budget)).assessment)
      .toMatchObject({ assessmentStatus: 'unavailable', decision: 'unavailable', overall: null });
    expect(createSingleChatCompletion).not.toHaveBeenCalled();
  });

  it('preserves parent cancellation and request deadline on the audit call', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(1_000);
    const controller = new AbortController();
    await runWithRequestAbortContext({ controller, signal: controller.signal, deadlineAt: 1_080, timeoutMs: 80 }, () => run());
    expect(createSingleChatCompletion.mock.calls[0][1]).toMatchObject({ signal: controller.signal, timeoutMs: 80 });
    createSingleChatCompletion.mockRejectedValue(createAbortError('cancelled'));
    controller.abort(createAbortError('cancelled'));
    await expect(runWithRequestAbortContext({ controller, signal: controller.signal, deadlineAt: 1_080, timeoutMs: 80 }, () => run()))
      .rejects.toThrow('request_aborted');
  });

  it.each(['UNSUPPORTED_MECHANIC', 'WRONG_PATCH', 'CITATION_DOES_NOT_SUPPORT_CLAIM', 'SPOILER_VIOLATION', 'PLAYER_CONSTRAINT_IGNORED', 'FALLBACK_PRESENTED_AS_COMPLETED'])
   ('blocks high-scoring fluent output with %s and never retries or repairs', async code => {
      createSingleChatCompletion.mockResolvedValue(completion({ dimensions: dimensions(), findings: [{ code, severity: 'blocking', evidenceRefs: [refs[2]] }] }));
      const result = await run();
      expect(result.assessment).toMatchObject({ assessmentStatus: 'completed', decision: 'reject', overall: 4.5 });
      expect(createSingleChatCompletion).toHaveBeenCalledTimes(1);
    });

  it('rejects an invented prerequisite even when the main steps and citation are valid', async () => {
    const fixture = answerAuditFixtures[0];
    const auditInput = { ...answerAuditFixtureInput(fixture),
      answer: 'Obtain a claim, locate the colonisation ship, and purchase a special expansion permit. [1]' };
    createSingleChatCompletion.mockResolvedValueOnce(completion({ dimensions: dimensions(), findings: [
      { code: 'UNSUPPORTED_PREREQUISITE', severity: 'warning', evidenceRefs: [refs[2]] }
    ] }));

    const { assessment } = await runGamingClearAnswerAudit({} as never, auditInput, createRuntimeBudgetWithLimit(20_000, 0));

    expect(assessment).toMatchObject({ decision: 'reject',
      blockingFindings: [expect.objectContaining({ code: 'UNSUPPORTED_PREREQUISITE' })] });
    expect(gamingClearAnswerMatches(assessment, auditInput.answer)).toBe(false);
    expect(createSingleChatCompletion).toHaveBeenCalledTimes(1);
  });

  it('rejects an answer that omits a material patch limitation from its cited source', async () => {
    const passage = 'In patch 1.0, turn the west valve to open the return route. Later patches are outside this guide.';
    const auditInput = {
      ...input, prompt: 'How did the return route work in patch 1.0?', requestedVersion: '1.0',
      answer: 'Turn the west valve to open the return route on every patch. [1]',
      evidenceAssessment: createGamingClearAssessment({ ...evidenceAssessment, questionProfile: 'patch_change',
        dimensions: dimensions(), evidenceRefs: refs, subjectHash: gamingClearHash(passage),
        contextFingerprint: gamingClearContextFingerprint({ passage, patch: '1.0' }),
        gates: { ...evidenceAssessment.gates, freshness: 'verified' } }),
      knowledge: {
        context: passage, sources: [{ ...input.knowledge.sources[0], snippet: passage, verifiedPatchVersion: '1.0' }],
        evidence: [{ ...input.knowledge.evidence[0], text: passage }]
      }
    };
    createSingleChatCompletion.mockResolvedValueOnce(completion({ dimensions: dimensions(), findings: [
      { code: 'OMITTED_PATCH_LIMIT', severity: 'warning', evidenceRefs: [refs[2]] }
    ] }));

    const { assessment } = await runGamingClearAnswerAudit({} as never, auditInput, createRuntimeBudgetWithLimit(20_000, 0));

    expect(assessment).toMatchObject({ decision: 'reject',
      blockingFindings: [expect.objectContaining({ code: 'OMITTED_PATCH_LIMIT' })] });
    expect(createSingleChatCompletion).toHaveBeenCalledTimes(1);
    const params = createSingleChatCompletion.mock.calls[0][1] as { messages: Array<{ content: string }> };
    expect(JSON.parse(params.messages[1].content)).toMatchObject({
      requestedVersion: '1.0', applicability: [{ verifiedPatchVersion: '1.0' }], evidence: [{ text: passage }]
    });
  });

  it('keeps a wrong existing citation distinct from an out-of-range citation', async () => {
    const otherPassage = 'Ring the east bell to access the storehouse.';
    const otherSource = { ...input.knowledge.sources[0], sourceId: 'source-2', url: 'https://example.com/storehouse', snippet: otherPassage };
    const otherChunk = { ...input.knowledge.evidence[0], sourceId: otherSource.sourceId, revisionId: 'revision-2',
      recordId: 'chunk-2', publicUrl: otherSource.url, text: otherPassage };
    const knowledge = { context: [text, otherPassage].join('\n'), sources: [...input.knowledge.sources, otherSource],
      evidence: [...input.knowledge.evidence, otherChunk] };
    createSingleChatCompletion.mockResolvedValueOnce(completion({ dimensions: dimensions(), findings: [
      { code: 'CITATION_DOES_NOT_SUPPORT_CLAIM', severity: 'warning', evidenceRefs: [otherChunk.recordId] }
    ] }));

    const wrongCitation = await run({ knowledge, answer: 'Turn the west valve to open the return route. [2]' });
    const outOfRange = await run({ knowledge, answer: 'Turn the west valve to open the return route. [3]' });

    expect(wrongCitation.assessment).toMatchObject({ assessmentMethod: 'mixed', decision: 'reject',
      blockingFindings: [expect.objectContaining({ code: 'CITATION_DOES_NOT_SUPPORT_CLAIM' })] });
    expect(outOfRange.assessment).toMatchObject({ assessmentMethod: 'deterministic', decision: 'reject',
      blockingFindings: expect.arrayContaining([expect.objectContaining({ code: 'CITATION_NOT_FOUND' })]) });
    expect(createSingleChatCompletion).toHaveBeenCalledTimes(1);
    const params = createSingleChatCompletion.mock.calls[0][1] as { messages: Array<{ content: string }> };
    expect(JSON.parse(params.messages[1].content)).toMatchObject({
      evidence: [{ sourceIndex: 1, text }, { sourceIndex: 2, text: otherPassage }]
    });
  });

  it.each(['20 Rupees guide', 'Source 2 engine notes', 'Engine notes [Source 2]'])(
    'sends descriptive Markdown link label %s to the semantic audit', async label => {
    const answer = `Turn the west valve. [1] See the [${label}](https://example.com/guide).`;
    const result = await run({ answer });

    expect(result.assessment).toMatchObject({ assessmentStatus: 'completed', decision: 'accept' });
    expect(createSingleChatCompletion).toHaveBeenCalledTimes(1);
    const request = createSingleChatCompletion.mock.calls[0][1] as { messages: Array<{ content: string }> };
    expect(JSON.parse(request.messages[1].content).answer).toBe(answer);
  });

  it.each(['//other.example/guide', '/guide', '#guide', 'mailto:guide@example.com',
    '<//other.example/guide>', '', 'https://example.com/guide unexpected'])(
    'rejects numbered links with unsupported destinations before audit: %s', async destination => {
      const result = await run({ answer: `Turn the west valve. [1](${destination})` });
      expect(result.assessment).toMatchObject({ assessmentMethod: 'deterministic', decision: 'reject',
        blockingFindings: expect.arrayContaining([expect.objectContaining({ code: 'CITATION_DOES_NOT_SUPPORT_CLAIM' })]) });
      expect(createSingleChatCompletion).not.toHaveBeenCalled();
    });

  it.each([
    ['[1](https://example.com/storehouse)', '[1](https://example.com/guide)'],
    ['[Source 1](<https://example.com/storehouse>)', '[Source 1](<https://example.com/guide>)'],
    ['[1](https://example.com/storehouse "Guide")', '[1](https://example.com/guide "Guide")'],
  ])('rejects a numbered link whose URL points at a different selected source: %s', async (wrongLink, correctLink) => {
    const otherSource = { ...input.knowledge.sources[0], sourceId: 'source-2', url: 'https://example.com/storehouse' };
    const otherChunk = { ...input.knowledge.evidence[0], sourceId: otherSource.sourceId, revisionId: 'revision-2',
      recordId: 'chunk-2', publicUrl: otherSource.url, text: 'Ring the east bell to access the storehouse.' };
    const knowledge = { ...input.knowledge, sources: [...input.knowledge.sources, otherSource],
      evidence: [...input.knowledge.evidence, otherChunk] };

    const wrong = await run({ knowledge, answer: `Turn the west valve. ${wrongLink}` });
    expect(wrong.assessment).toMatchObject({ assessmentMethod: 'deterministic', decision: 'reject',
      blockingFindings: expect.arrayContaining([expect.objectContaining({ code: 'CITATION_DOES_NOT_SUPPORT_CLAIM' })]) });
    expect(createSingleChatCompletion).not.toHaveBeenCalled();

    const answer = `Turn the west valve. ${correctLink}`;
    const correct = await run({ knowledge, answer });
    expect(correct.assessment.decision).toBe('accept');
    expect(gamingClearAnswerMatches(correct.assessment, answer)).toBe(true);
    expect(createSingleChatCompletion).toHaveBeenCalledTimes(1);
  });

  it.each(['[99]', '[1, 99]', '(Source 99)', '[Source 99]', 'Source 99', 'Sources 1, 99', 'Sources 1, 0',
    '[99](https://example.com/guide)'])('rejects missing citation %s without a model call', async citation => {
    const result = await run({ answer: `Turn the west valve. ${citation}` });
    expect(result.assessment.decision).toBe('reject');
    expect(result.assessment.findings.map(finding => finding.code)).toContain('CITATION_NOT_FOUND');
    expect(createSingleChatCompletion).not.toHaveBeenCalled();
  });

  it.each([
    'Turn the west valve.',
    'Turn the west valve. See [Source 1 guide notes](https://example.com/other).',
    'Turn the west valve. See [Source 1 guide notes].',
    'Turn the west valve. See [the guide](https://example.com/guide-copy).'
  ])('withholds an explicitly requested answer without a selected citation: %s', async answer => {
    const result = await run({ prompt: input.prompt + ' Cite the guide sources.', answer });
    expect(result.assessment).toMatchObject({ assessmentStatus: 'completed', decision: 'reject',
      blockingFindings: expect.arrayContaining([expect.objectContaining({ code: 'CITATION_NOT_FOUND' })]) });
    expect(createSingleChatCompletion).not.toHaveBeenCalled();
  });

  it.each([
    'Turn the west valve. [1]',
    'Turn the west valve. [Source 1]',
    'Turn the west valve. [Source 2 guide notes](https://example.com/guide)',
    'Turn the west valve. See https://example.com/guide.'
  ])('allows a selected citation through to semantic audit: %s', async answer => {
    const result = await run({ prompt: input.prompt + ' Cite the guide sources.', answer });
    expect(result.assessment.decision).toBe('accept');
    expect(gamingClearAnswerMatches(result.assessment, answer)).toBe(true);
    expect(createSingleChatCompletion).toHaveBeenCalledTimes(1);
  });

  it('binds URL-only citations to the correct selected passages in the semantic audit payload', async () => {
    const guide = input.knowledge.sources[0];
    const otherGuide = { ...guide, sourceId: 'source-2', url: 'https://example.com/storehouse' };
    const otherChunk = { ...input.knowledge.evidence[0], sourceId: otherGuide.sourceId, revisionId: 'revision-2',
      recordId: 'chunk-2', publicUrl: otherGuide.url, text: 'Ring the east bell to access the storehouse.' };
    const knowledge = { ...input.knowledge, sources: [guide, otherGuide], evidence: [otherChunk, ...input.knowledge.evidence] };
    const prompt = input.prompt + ' Cite the guide sources.';
    for (const [source, expected] of [[guide, 'accept'], [otherGuide, 'reject']] as const) {
      const answer = `Turn the west valve. [Guide](${source.url})`;
      createSingleChatCompletion.mockImplementationOnce((_client, options) => {
        const { messages } = options as { messages: Array<{ content: string }> };
        const payload = JSON.parse(messages[1].content);
        const binding = payload.applicability.find((item: { url?: string }) => item.url === source.url);
        const citedPassage = payload.evidence.find((item: { sourceId: string; sourceIndex: number }) =>
          item.sourceId === binding?.sourceId && item.sourceIndex === binding?.sourceIndex);
        return Promise.resolve(completion({ dimensions: dimensions(), findings: citedPassage?.text === text ? [] : [
          { code: 'CITATION_DOES_NOT_SUPPORT_CLAIM', severity: 'blocking', evidenceRefs: [] }
        ] }));
      });
      const result = await run({ knowledge, prompt, answer });
      expect(result.assessment).toMatchObject({ assessmentMethod: 'mixed', decision: expected });
    }
    expect(createSingleChatCompletion).toHaveBeenCalledTimes(2);
  });

  it('keeps the existing semantic audit for uncited answers without a citation request', async () => {
    const result = await run({ answer: 'Turn the west valve.' });
    expect(result.assessment.decision).toBe('accept');
    expect(createSingleChatCompletion).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['https://example.com/Item_(Sword)', 'https://example.com/Item_(Sword)'],
    ['https://example.com/Item_(Sword_(Rare))', 'https://example.com/Item_(Sword_(Rare)) "Guide title"'],
    ['https://example.com/Item_(Sword)', '<https://example.com/Item_(Sword)> (Guide title)']
  ])('audits a numbered citation with balanced parentheses in %s', async (url, destination) => {
    const knowledge = { ...input.knowledge, sources: [{ ...input.knowledge.sources[0], url }],
      evidence: [{ ...input.knowledge.evidence[0], publicUrl: url }] };
    const answer = `Turn the west valve. [1](${destination})`;
    const { assessment } = await run({ knowledge, answer });
    expect(gamingClearAnswerMatches(assessment, answer)).toBe(true);
    expect(createSingleChatCompletion).toHaveBeenCalledTimes(1);
  });

  it.each(['https://example.com/Item_(Other))', 'https://example.com/Item_(Sword)'])(
    'rejects a mismatched or unclosed numbered link %s before the model', async destination => {
      const url = 'https://example.com/Item_(Sword)';
      const knowledge = { ...input.knowledge, sources: [{ ...input.knowledge.sources[0], url }],
        evidence: [{ ...input.knowledge.evidence[0], publicUrl: url }] };
      const { assessment } = await run({ knowledge, answer: `Turn the west valve. [1](${destination}` });
      expect(assessment.blockingFindings).toContainEqual(expect.objectContaining({ code: 'CITATION_DOES_NOT_SUPPORT_CLAIM' }));
      expect(createSingleChatCompletion).not.toHaveBeenCalled();
    });

  it.each([
    'What is the quest named “The Archivist, Cite the Sources!”?',
    'How do I start "The Archivist, Cite the Sources!"?',
    "What's the best way to open the return route? Don't cite the sources."
  ])('does not treat quoted quest titles or negated wording as citation directives: %s', async prompt => {
    const result = await run({ prompt, answer: 'Turn the west valve.' });
    expect(result.assessment.decision).toBe('accept');
    expect(createSingleChatCompletion).toHaveBeenCalledTimes(1);
  });

  it.each([
    { dimensions: { ...dimensions(), clarity: { ...dimensions().clarity, score: '5' } }, findings: [] },
    { dimensions: dimensions(), findings: [], overall: 5 },
    { dimensions: dimensions(), findings: [{ code: 'SUPPORTED', severity: 'warning', evidenceRefs: ['nonexistent'] }] },
    { dimensions: { ...dimensions(), resilience: { ...dimensions().resilience, evidenceRefs: [] } }, findings: [] }
  ])('keeps malformed output unavailable with null scores', async body => {
    createSingleChatCompletion.mockResolvedValue(completion(body));
    const result = await run();
    expect(result.assessment).toMatchObject({ assessmentStatus: 'unavailable', decision: 'unavailable', overall: null });
    expect(Object.values(result.assessment.dimensionScores).every(dimension => dimension.score === null)).toBe(true);
  });

  it('keeps a completed non-JSON provider response unavailable without repair', async () => {
    createSingleChatCompletion.mockResolvedValueOnce({
      ...completion(), choices: [{ finish_reason: 'stop', message: { content: '{"dimensions":' } }]
    });

    const { assessment } = await run();

    expect(assessment).toMatchObject({ assessmentStatus: 'unavailable', decision: 'unavailable', overall: null,
      findings: [expect.objectContaining({ code: 'AUDIT_MALFORMED' })] });
    expect(gamingClearAnswerMatches(assessment, input.answer)).toBe(false);
    expect(createSingleChatCompletion).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['AbortError', undefined, 'AUDIT_TIMEOUT'],
    ['Error', 'OPENAI_COMPLETION_INCOMPLETE', 'AUDIT_PROVIDER_INCOMPLETE'],
    ['Error', undefined, 'AUDIT_PROVIDER_ERROR']
  ])('distinguishes %s/%s from completed negative judgment', async (name, code, expectedCode) => {
    createSingleChatCompletion.mockRejectedValue(Object.assign(new Error('synthetic'), { name, code }));
    const result = await run();
    expect(result.assessment).toMatchObject({ assessmentStatus: 'unavailable', decision: 'unavailable', overall: null });
    expect(result.assessment.findings.map(finding => finding.code)).toContain(expectedCode);
    expect(createSingleChatCompletion).toHaveBeenCalledTimes(1);
  });

  it.each([
    [{ provider_metadata: { status: 'incomplete' } }, 'provider_incomplete', 'bounded'],
    [{ truncated: true }, 'provider_incomplete', 'bounded'],
    [{ content_filtered: true }, 'provider_incomplete', 'bounded'],
    [{ provider_metadata: { finish_reason: 'synthetic private finish' } }, 'unexpected_finish', 'bounded'],
    [{ choices: [{ finish_reason: 'stop', message: { content: null } }] }, 'missing_content', 'missing'],
    [{ choices: [{ finish_reason: 'stop', message: { content: '  ' } }] }, 'missing_content', 'empty'],
    [{ choices: [{ finish_reason: 'stop', message: { content: 'x'.repeat(16_001) } }] }, 'oversized_content', 'oversized']
  ])('fails closed and classifies a nonusable audit completion: %#', async (override, resultClass, contentLengthClass) => {
    createSingleChatCompletion.mockResolvedValueOnce({ ...completion(), ...override });
    const result = await run();
    expect(result.assessment).toMatchObject({ assessmentStatus: 'unavailable', decision: 'unavailable', overall: null,
      findings: [expect.objectContaining({ code: 'AUDIT_PROVIDER_INCOMPLETE' })] });
    expect(result.providerDiagnostic).toMatchObject({ resultClass, contentLengthClass });
    expect(JSON.stringify(result.providerDiagnostic)).not.toContain('synthetic private finish');
    expect(createSingleChatCompletion).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['malformed_json', '{"dimensions":'],
    ['invalid_schema', '{"dimensions":{},"findings":[]}']
  ])('distinguishes %s from the other AUDIT_MALFORMED subtype', async (resultClass, content) => {
    createSingleChatCompletion.mockResolvedValueOnce({ ...completion(), provider_metadata: { status: 'completed' },
      choices: [{ finish_reason: 'stop', message: { content } }] });
    const result = await run();
    expect(result.assessment).toMatchObject({ assessmentStatus: 'unavailable', decision: 'unavailable', overall: null,
      findings: [expect.objectContaining({ code: 'AUDIT_MALFORMED' })] });
    expect(result.providerDiagnostic).toMatchObject({ resultClass, providerStatus: 'completed',
      finishReason: 'stop', contentLengthClass: 'bounded' });
    expect(JSON.stringify(result.providerDiagnostic)).not.toContain('dimensions');
    expect(createSingleChatCompletion).toHaveBeenCalledTimes(1);
  });

  it.each([
    { refusal: 'synthetic private refusal' },
    { refusal: '' },
    { tool_calls: [{ function: { name: 'synthetic private tool', arguments: '{}' } }] },
    { function_call: { name: 'synthetic private tool', arguments: '{}' } }
  ])('rejects mixed non-text audit output even with a stop finish and valid JSON: %#', async extra => {
    const candidate = completion();
    createSingleChatCompletion.mockResolvedValueOnce({ ...candidate, choices: [{ ...candidate.choices[0],
      message: { ...candidate.choices[0].message, ...extra } }] });
    const result = await run();
    expect(result.assessment).toMatchObject({ assessmentStatus: 'unavailable', decision: 'unavailable', overall: null,
      findings: [expect.objectContaining({ code: 'AUDIT_PROVIDER_INCOMPLETE' })] });
    expect(result.providerDiagnostic).toMatchObject({ resultClass: 'unsupported_output', contentLengthClass: 'bounded',
      outputKind: 'refusal' in extra ? 'refusal' : 'tool_output' });
    expect(JSON.stringify(result.providerDiagnostic)).not.toContain('synthetic private');
    expect(createSingleChatCompletion).toHaveBeenCalledTimes(1);
  });

  it('accepts the exact decimal floor after a bounded provider audit', async () => {
    const evaluated = dimensions();
    evaluated.clarity.score = 4.1;
    evaluated.leverage.score = 2.3;
    evaluated.efficiency.score = 5;
    evaluated.alignment.score = 4.6;
    evaluated.resilience.score = 5;
    createSingleChatCompletion.mockResolvedValueOnce(completion({ dimensions: evaluated, findings: [] }));

    const { assessment } = await run();

    expect(assessment).toMatchObject({ decision: 'accept', overall: 3.9999999999999996, findings: [] });
    expect(gamingClearAnswerMatches(assessment, input.answer)).toBe(true);
    expect(parseGamingClearAssessment(assessment)).toEqual(assessment);
    expect(createSingleChatCompletion).toHaveBeenCalledTimes(1);
  });

  it('distinguishes a completed zero assessment from unavailable', async () => {
    const zeros = dimensions();
    for (const dimension of Object.values(zeros)) dimension.score = 0;
    createSingleChatCompletion.mockResolvedValue(completion({ dimensions: zeros, findings: [] }));
    expect((await run()).assessment).toMatchObject({ assessmentStatus: 'completed', overall: 0, decision: 'reject' });
  });

  it('invalidates assessments when final text or citations change and keeps scores non-enumerable', async () => {
    const { assessment } = await run();
    expect(gamingClearAnswerMatches(assessment, input.answer)).toBe(true);
    expect(gamingClearAnswerMatches(assessment, `${input.answer} Then defeat the final boss.`)).toBe(false);
    const data = { response: input.answer };
    Object.defineProperty(data, GAMING_CLEAR_APPROVED_ANSWER, { value: assessment, enumerable: false });
    expect(hasBoundGamingClearAnswer(data)).toBe(true);
    expect(JSON.stringify(data)).not.toContain('dimensionScores');
    data.response += ' [99]';
    expect(hasBoundGamingClearAnswer(data)).toBe(false);
  });

  it('does not score a clipped audit completion or silently truncate oversized input', async () => {
    createSingleChatCompletion.mockResolvedValue({ ...completion(), choices: [{ ...completion().choices[0], finish_reason: 'length' }] });
    expect((await run()).assessment).toMatchObject({ assessmentStatus: 'unavailable', overall: null });
    createSingleChatCompletion.mockClear();
    expect((await run({ answer: 'x'.repeat(12_001) })).assessment.assessmentStatus).toBe('unavailable');
    expect(createSingleChatCompletion).not.toHaveBeenCalled();
  });

  it('supplies partial extraction limits and known applicability to the semantic reviewer', async () => {
    const knowledge = { ...input.knowledge, sources: [{ ...input.knowledge.sources[0],
      freshnessMetadata: { partialExtraction: true, patch: '1.0', effectiveFrom: '2026-09-01T00:00:00.000Z' } }] };
    await run({ knowledge });
    const params = createSingleChatCompletion.mock.calls[0][1] as { messages: Array<{ content: string }> };
    expect(JSON.parse(params.messages[1].content).applicability[0]).toMatchObject({ partialExtraction: true, patch: '1.0',
      sourceAssessmentStatus: 'not_run' });
    expect(params.messages[0].content).toContain('Record unresolvedFacts only for unknown facts needed to answer the actual question');
    createSingleChatCompletion.mockClear();
    const rejected = await run({ knowledge, answer: 'For patch 2.0, turn the west valve. [1]' });
    expect(rejected.assessment.decision).toBe('reject');
    expect(createSingleChatCompletion).not.toHaveBeenCalled();
  });

  it.each([
    'The guide does not establish whether these steps work on patch 2.0.',
    'The guide does not confirm whether these steps work on patch 2.0.',
    'The guide does not confirm compatibility for patch 2.0.',
    'The guide documents this route on patch 1.0. This guide does not establish whether the route works on patch 2.0.'
  ])('preserves source-limited uncertainty for the semantic audit: %s', async statement => {
    const knowledge = { ...input.knowledge, sources: [{ ...input.knowledge.sources[0], verifiedPatchVersion: '1.0' }] };
    const answer = `${input.answer} ${statement}`;
    const { assessment } = await run({ knowledge, answer });
    expect(assessment).toMatchObject({ assessmentMethod: 'mixed', decision: 'accept' });
    expect(gamingClearAnswerMatches(assessment, answer)).toBe(true);
    expect(createSingleChatCompletion).toHaveBeenCalledTimes(1);
  });

  it.each([
    'The guide covers this route on patch 1.0, but these steps also work on patch 2.0.',
    'The guide does not establish whether these steps work on patch 2.0, but the route works on patch 3.0.',
    'The guide does not establish whether these steps work on patch 2.0. The route works on patch 3.0.',
    'The guide does not establish whether these steps work on patch 2.0. The route works on\npatch 3.0.',
    'The guide does not confirm whether these steps work on patch 2.0. The route works on patch 3.0.',
    'The guide does not confirm compatibility for patch 2.0. The route works on patch 3.0.',
    'The guide does not confirm compatibility for patch 2.0, but the route works on patch 3.0.'
  ])('rejects an unsupported patch assertion alongside another patch reference: %s', async statement => {
    const knowledge = { ...input.knowledge, sources: [{ ...input.knowledge.sources[0], verifiedPatchVersion: '1.0' }] };
    const result = await run({ knowledge, answer: `${input.answer} ${statement}` });
    const { assessment } = result;
    expect(assessment).toMatchObject({ assessmentMethod: 'deterministic', decision: 'reject',
      gates: { compatibility: 'verified' },
      blockingFindings: expect.arrayContaining([expect.objectContaining({ code: 'UNSUPPORTED_CURRENTNESS_CLAIM' })]) });
    expect(result).toMatchObject({ factualSupport: 'UNVERIFIED' });
    expect(createSingleChatCompletion).not.toHaveBeenCalled();
  });
});
