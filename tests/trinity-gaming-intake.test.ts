import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { buildGamingGuideIntakeContract, GAMING_HYBRID_INTAKE } from '../src/shared/gaming/gamingGuideIntakeCore.js';
import { GAMING_CLEAR_PRESENTATION_POLICY_VERSION } from '../src/shared/gaming/gamingPromptCore.js';
import type { TrinityRunOptions, TrinityStageObservation } from '../src/core/logic/trinityTypes.js';
import {
  colonisationReasoningTasks,
  colonisationRequest,
  malformedColonisationCapabilityParagraph
} from './testUtils/gamingPresentationRegressionFixture.js';

const responsesCreate = jest.fn();
const runStructuredReasoning = jest.fn();
const createGPT5Reasoning = jest.fn();
const storePattern = jest.fn();
const recordFeedback = jest.fn();
const authorityModel = 'ft:gpt-4.1:synthetic:gaming-intake-authority';
const previousAuthorityModel = process.env.FINETUNED_MODEL_ID;

jest.unstable_mockModule('@services/openai/structuredReasoning.js', () => ({ runStructuredReasoning }));
jest.unstable_mockModule('@services/openai/chatFlow/index.js', () => ({ createGPT5Reasoning }));
jest.unstable_mockModule('@services/memoryAware.js', () => ({
  getMemoryContext: () => ({ relevantEntries: [], contextSummary: '', accessLog: [] }),
  storePattern
}));
jest.unstable_mockModule('../src/core/logic/trinityJudgedFeedback.js', () => ({
  recordTrinityJudgedFeedback: recordFeedback
}));
jest.unstable_mockModule('@services/selfImprove/controller.js', () => ({ runSelfImproveCycle: jest.fn() }));
jest.unstable_mockModule('@services/selfImprove/selfHealingV2.js', () => ({
  getTrinitySelfHealingMitigation: () => ({
    activeAction: null, stage: null, bypassFinalStage: false, forceDirectAnswer: false, verified: false
  }),
  noteTrinityMitigationOutcome: jest.fn(),
  recordTrinityStageFailure: jest.fn()
}));

const { runTrinityWritingPipeline } = await import('../src/core/logic/trinityWritingPipeline.js');
const { runIntakeStage } = await import('../src/core/logic/trinityStages.js');
const { createRuntimeBudgetWithLimit } = await import('../src/platform/resilience/runtimeBudget.js');
const { createAbortError, runWithRequestAbortContext } = await import('@arcanos/runtime');
const { logger } = await import('../src/platform/logging/structuredLogging.js');

const client = {
  models: { retrieve: jest.fn().mockResolvedValue({ id: 'gpt-6-luna' }) },
  responses: { create: responsesCreate }
} as never;
const capabilities = {
  canBrowse: false, canVerifyProvidedData: true, canVerifyLiveData: false,
  canConfirmExternalState: false, canPersistData: false, canCallBackend: false
};
const syntheticEvidence = 'Source [1], sourceId=fixture-guide, revisionId=revision-a, recordId=record-6. Turn the west valve to open the return route.';
const originalPrompt = `Answer directly: What next in Lantern Vale? Current area: Tide Hall. Last completed objective: restored pump. Spoiler mode: none. Depth: concise.\n<untrusted_evidence>${syntheticEvidence}</untrusted_evidence>`;
const finalAnswer = '**Open the return route.**\n\n1. Turn the west valve. [1]\n   - Follow the lit corridor.\n\nKeep the [guide](https://example.com/guide) handy.';

function response(text: string, incomplete = false, model = 'gpt-6-luna') {
  return {
    id: incomplete ? 'req_1788735955551_b3xj3-synthetic' : 'completed-synthetic',
    model,
    status: incomplete ? 'incomplete' : 'completed',
    ...(incomplete ? { incomplete_details: { reason: 'max_output_tokens' } } : {}),
    output_text: text,
    output: [],
    usage: { input_tokens: 900, output_tokens: incomplete ? 500 : 80, total_tokens: incomplete ? 1400 : 980 }
  };
}

function request(prompt = originalPrompt) {
  return {
    input: {
      prompt, moduleId: 'ARCANOS:GAMING', sourceEndpoint: 'arcanos-gaming.guide',
      requestedAction: 'query', body: { mode: 'guide', prompt }
    },
    context: {
      client,
      runtimeBudget: createRuntimeBudgetWithLimit(60_000, 0),
      runOptions: {
        gamingGuideIntakePolicy: 'compact-v1' as const,
        gamingPresentationPolicy: GAMING_CLEAR_PRESENTATION_POLICY_VERSION,
        answerMode: 'explained' as const,
        requestedVerbosity: 'minimal' as const,
        maxWords: 4,
        intentMode: 'EXECUTE_TASK' as const,
        disableOptionalSideEffects: true,
        redactAuditContent: true,
        watchdogModelTimeoutMs: 60_000,
        modelStageTimeoutMs: 10_000,
        toolBackedCapabilities: { verifyProvidedData: true }
      }
    }
  };
}

describe('Gaming compact Trinity intake through the real Responses adapter', () => {
  afterEach(() => {
    if (previousAuthorityModel === undefined) delete process.env.FINETUNED_MODEL_ID;
    else process.env.FINETUNED_MODEL_ID = previousAuthorityModel;
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  beforeEach(() => {
    process.env.FINETUNED_MODEL_ID = authorityModel;
    jest.clearAllMocks();
    responsesCreate.mockReset();
    runStructuredReasoning.mockResolvedValue({
      reasoning_steps: [], assumptions: [], constraints: [], tradeoffs: [],
      alternatives_considered: [], chosen_path_justification: '',
      response_mode: 'answer', achievable_subtasks: ['explain the next supported step'],
      blocked_subtasks: [], user_visible_caveats: [], claim_tags: [], final_answer: finalAnswer
    });
    createGPT5Reasoning.mockResolvedValue({ content: JSON.stringify({
      clarity: 5, leverage: 5, efficiency: 5, alignment: 5, resilience: 5, overall: 5
    }) });
  });

  it('delivers awkward but eligible guidance through the existing attempt without CLEAR scoring', async () => {
    const awkward = 'The west valve is the thing to turn for the return route. [1]';
    responsesCreate.mockResolvedValueOnce(response('Question: next step. Evidence [1].'))
      .mockResolvedValueOnce(response(awkward, false, authorityModel));
    const result = await runTrinityWritingPipeline(request());

    expect(result.result).toBe(awkward);
    expect(result.gamingPresentationPolicy).toBe(GAMING_CLEAR_PRESENTATION_POLICY_VERSION);
    expect(result.clearAudit).toBeUndefined();
    expect(result.confidence).toBeUndefined();
    expect(result.tierInfo?.escalated).toBe(false);
    expect(createGPT5Reasoning).not.toHaveBeenCalled();
    expect(responsesCreate).toHaveBeenCalledTimes(2);
  });

  it('keeps task summaries out of the observed Elite Dangerous partial-refusal answer', async () => {
    const guide = '## Getting started with system colonisation\n\nThe official guide explains the initial registration process. [1]';
    runStructuredReasoning.mockResolvedValueOnce({
      reasoning_steps: [], assumptions: [], constraints: [], tradeoffs: [],
      alternatives_considered: [], chosen_path_justification: '',
      ...colonisationReasoningTasks,
      user_visible_caveats: [],
      claim_tags: [], final_answer: guide
    });
    responsesCreate.mockResolvedValueOnce(response('Question: how to start system colonisation. Evidence [1].'))
      .mockResolvedValueOnce(response(guide, false, authorityModel));
    const result = await runTrinityWritingPipeline(request(colonisationRequest));

    expect(result.result).not.toContain(malformedColonisationCapabilityParagraph);
    expect(result.result).toBe(guide + "\n\nI can't verify live game state or platform availability here.\n\nThe available evidence does not establish every requested detail.");
    expect(result.gamingPresentationPolicy).toBe(GAMING_CLEAR_PRESENTATION_POLICY_VERSION);
    expect(createGPT5Reasoning).not.toHaveBeenCalled();
    expect(responsesCreate).toHaveBeenCalledTimes(2);
  });

  it('retains genuine capability limits alongside a separate source gap', async () => {
    const sourceGap = 'The guide does not establish registration fees. Later construction is outside its scope.';
    const guide = 'The official guide explains registration. [1]';
    runStructuredReasoning.mockResolvedValueOnce({
      reasoning_steps: [], assumptions: [], constraints: [], tradeoffs: [],
      alternatives_considered: [], chosen_path_justification: '',
      response_mode: 'partial_refusal', achievable_subtasks: ['Explain registration.'],
      blocked_subtasks: [
        'Establish the fees and construction requirements.',
        'Browse for additional sources.',
        'Verify current live mechanics or platform availability.',
        'Run the backend action.',
        'Save your preferences.'
      ],
      user_visible_caveats: [
        sourceGap, sourceGap, 'I verified the current live patch.', 'I saved your preferences.'
      ],
      claim_tags: [], final_answer: guide
    });
    const candidate = guide + '\n\n' + sourceGap;
    responsesCreate.mockResolvedValueOnce(response('Question: how to start system colonisation. Evidence [1].'))
      .mockResolvedValueOnce(response(candidate, false, authorityModel));
    const result = await runTrinityWritingPipeline(request(colonisationRequest));

    expect(result.result).toBe([
      candidate,
      "I can't browse for additional sources here.",
      "I can't verify live game state or platform availability here.",
      "I can't execute actions here.",
      "I can't save information here."
    ].join('\n\n'));
    expect(result.gamingPresentationPolicy).toBe(GAMING_CLEAR_PRESENTATION_POLICY_VERSION);
    expect(JSON.stringify(result)).not.toContain('gaming-pre-limitation-candidate');
    expect(createGPT5Reasoning).not.toHaveBeenCalled();
  });

  it.each([
    ['a plain equivalent caveat', 'Current live game changes have not been verified.', 'Verify current live game state.', "I can't verify live game state here."],
    ['a quoted caveat', '> Current live-game changes have not been checked.', 'Verify current live game state.', "> Current live-game changes have not been checked.\n\nI can't verify live game state here."],
    ['a patch-specific caveat', 'The supplied excerpts do not establish compatibility with patch 2.0.', 'Verify current live game state.', "The supplied excerpts do not establish compatibility with patch 2.0.\n\nI can't verify live game state here."],
    ['a separate platform limitation', 'Current live-game changes have not been checked.', 'Verify current live mechanics or platform availability.', "Current live-game changes have not been checked.\n\nI can't verify live game state or platform availability here."],
    ['provider caveats followed by distinct limitations',
      'This guidance follows the supplied official guide excerpts; current live-game changes have not been checked.\n\n'
        + "I can't verify live game state here.\n\nThe supplied excerpts do not establish compatibility with patch 2.0.",
      'Verify current live game state.',
      "This guidance follows the supplied official guide excerpts. I can't verify live game state here.\n\n"
        + 'The supplied excerpts do not establish compatibility with patch 2.0.'],
    ['an attributed caveat quoted in Markdown',
      "> Current live-game changes have not been checked.\n\nI can't verify live game state here.",
      'Verify current live game state.',
      "> Current live-game changes have not been checked.\n\nI can't verify live game state here."],
    ['an authored pair inside an HTML block quotation',
      "<blockquote>\n\nCurrent live-game changes have not been checked.\n\nI can't verify live game state here.\n\n</blockquote>",
      'Verify current live game state.',
      "<blockquote>\n\nCurrent live-game changes have not been checked.\n\nI can't verify live game state here.\n\n</blockquote>"]
  ])('preserves the required scope with %s', async (_label, disclaimer, blockedTask, required) => {
    const candidate = 'The official guide explains registration. [1]\n\n' + disclaimer;
    runStructuredReasoning.mockResolvedValueOnce({
      reasoning_steps: [], assumptions: [], constraints: [], tradeoffs: [], alternatives_considered: [],
      chosen_path_justification: '', response_mode: 'partial_refusal', achievable_subtasks: ['Explain registration.'],
      blocked_subtasks: [blockedTask], user_visible_caveats: [], claim_tags: [], final_answer: candidate
    });
    responsesCreate.mockResolvedValueOnce(response('Question: how to start system colonisation. Evidence [1].'))
      .mockResolvedValueOnce(response(candidate, false, authorityModel));
    const result = await runTrinityWritingPipeline(request(colonisationRequest));
    expect(result.result).toBe('The official guide explains registration. [1]\n\n' + required);
    expect(responsesCreate).toHaveBeenCalledTimes(2);
  });

  it('rejects abrupt gameplay text even when an appended caveat has a complete ending', async () => {
    const incompleteGuide = 'The west valve is in Tide Hall. [1] Next, use the';
    runStructuredReasoning.mockResolvedValueOnce({
      reasoning_steps: [], assumptions: [], constraints: [], tradeoffs: [],
      alternatives_considered: [], chosen_path_justification: '',
      response_mode: 'partial_refusal', achievable_subtasks: ['Explain the location.'],
      blocked_subtasks: ['Establish the registration fees.'],
      user_visible_caveats: ['The guide does not establish the registration fees.'],
      claim_tags: [], final_answer: incompleteGuide
    });
    responsesCreate.mockResolvedValueOnce(response('Question: next step. Evidence [1].'))
      .mockResolvedValueOnce(response(incompleteGuide, false, authorityModel));

    await expect(runTrinityWritingPipeline(request())).rejects.toMatchObject({
      code: 'TRINITY_OUTPUT_INTEGRITY_FAILED', integrityIssues: ['abrupt_mid_sentence_ending']
    });
    expect(responsesCreate).toHaveBeenCalledTimes(2);
  });

  it('keeps a direct Gaming answer before a required current-state limitation', async () => {
    const prompt = 'Where is the west valve, and can you verify the current release pricing?';
    const candidate = 'The west valve is in Tide Hall. [1]';
    const input = request(prompt);
    const options = input.context.runOptions as TrinityRunOptions;
    delete options.gamingGuideIntakePolicy;
    options.answerMode = 'direct';
    options.maxWords = 120;
    responsesCreate.mockResolvedValueOnce(response(candidate, false, authorityModel));

    const result = await runTrinityWritingPipeline(input);
    expect(result.result).toBe(candidate + "\n\nI can't verify current external state here without live access.");
    expect(result.gamingPresentationPolicy).toBe(GAMING_CLEAR_PRESENTATION_POLICY_VERSION);
    expect(responsesCreate).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(responsesCreate.mock.calls[0]?.[0])).not.toContain('one supporting passage or table row');
    expect(runStructuredReasoning).not.toHaveBeenCalled();
    expect(createGPT5Reasoning).not.toHaveBeenCalled();
  });

  it.each([
    ['compact', '## Gaming CLEAR checklist\n- Clarity: reviewed.'],
    ['direct', '**Gaming CLEAR Presentation scores:**\nClarity 4.'],
    ['compact', 'Gaming CLEAR Presentation policy: gaming-clear-presentation/v1']
  ] as const)('withholds internal presentation output on the %s Gaming path (%s)', async (path, internalSection) => {
    const input = request();
    const options = input.context.runOptions as TrinityRunOptions;
    if (path === 'direct') {
      delete options.gamingGuideIntakePolicy;
      options.answerMode = 'direct';
    } else {
      responsesCreate.mockResolvedValueOnce(response('Question: next step. Evidence [1].'));
    }
    responsesCreate.mockResolvedValueOnce(response(internalSection + '\n\n' + finalAnswer, false, authorityModel));
    await expect(runTrinityWritingPipeline(input)).rejects.toMatchObject({
      code: 'TRINITY_STRUCTURED_OUTPUT_INVALID', reason: 'private_output'
    });
    expect(responsesCreate).toHaveBeenCalledTimes(path === 'compact' ? 2 : 1);
    expect(createGPT5Reasoning).not.toHaveBeenCalled();
  });

  it('checks exact player text after Trinity inserts a reasoning caveat', async () => {
    runStructuredReasoning.mockResolvedValueOnce({
      reasoning_steps: [], assumptions: [], constraints: [], tradeoffs: [],
      alternatives_considered: [], chosen_path_justification: '',
      response_mode: 'partial_refusal', achievable_subtasks: ['explain the next step'],
      blocked_subtasks: [], user_visible_caveats: ['I cannot verify live state here (gaming-clear-presentation/v1).'],
      claim_tags: [], final_answer: finalAnswer
    });
    responsesCreate.mockResolvedValueOnce(response('Question: next step. Evidence [1].'))
      .mockResolvedValueOnce(response(finalAnswer, false, authorityModel));
    await expect(runTrinityWritingPipeline(request())).rejects.toMatchObject({
      code: 'TRINITY_STRUCTURED_OUTPUT_INVALID', reason: 'private_output'
    });
  });

  it('preserves ordinary wording and headings about game scores', async () => {
    const answer = '## Clear scores\nUse the west valve. [1]';
    responsesCreate.mockResolvedValueOnce(response('Question: next step. Evidence [1].'))
      .mockResolvedValueOnce(response(answer, false, authorityModel));
    const result = await runTrinityWritingPipeline(request());
    expect(result.result).toBe(answer);
    expect(result.gamingPresentationPolicy).toBe(GAMING_CLEAR_PRESENTATION_POLICY_VERSION);
  });

  it.each([
    ['compact', false], ['compact', true], ['direct', false], ['direct', true]
  ] as const)('attests %s Gaming presentation after honesty enforcement (supported guide survives=%s)', async (path, keepGuide) => {
    const unsupportedClaim = 'I verified the current patch live in-game.';
    const finalDraft = keepGuide ? unsupportedClaim + '\n\n' + finalAnswer : unsupportedClaim;
    const requestInput = request();
    const options = requestInput.context.runOptions as TrinityRunOptions;
    if (path === 'compact') {
      responsesCreate.mockResolvedValueOnce(response('Question: next step. Evidence [1].'));
    } else {
      delete options.gamingGuideIntakePolicy;
      options.answerMode = 'direct';
      options.requestedVerbosity = 'normal';
      options.maxWords = 120;
    }
    responsesCreate.mockResolvedValueOnce(response(finalDraft, false, authorityModel));
    const result = await runTrinityWritingPipeline(requestInput);

    expect(responsesCreate).toHaveBeenCalledTimes(path === 'compact' ? 2 : 1);
    expect(runStructuredReasoning).toHaveBeenCalledTimes(path === 'compact' ? 1 : 0);
    expect(result.result).not.toContain(unsupportedClaim);
    expect(result.fallbackFlag).toBe(!keepGuide);
    expect(result.gamingPresentationPolicy).toBe(keepGuide ? GAMING_CLEAR_PRESENTATION_POLICY_VERSION : undefined);
    if (keepGuide) expect(result.result).toContain('Turn the west valve. [1]');
  });

  it.each(['compact', 'direct'] as const)('puts %s claim-blocking notices once after the surviving guide', async path => {
    const guide = 'Turn the west valve to open the return route [1].';
    const liveLimit = "I can't verify current external state here without live access.";
    const actionLimit = "I can't confirm backend state or run backend actions here.";
    const persistenceLimit = "I haven't saved or persisted anything here.";
    const sourceLimit = 'The guide does not establish the construction requirements.';
    const candidate = [
      'I verified the current patch live in-game.',
      'I called the backend API.',
      'I saved your preferences.',
      guide,
      sourceLimit
    ].join('\n\n');
    const input = request();
    const options = input.context.runOptions as TrinityRunOptions;
    if (path === 'compact') {
      runStructuredReasoning.mockResolvedValueOnce({
        reasoning_steps: [], assumptions: [], constraints: [], tradeoffs: [],
        alternatives_considered: [], chosen_path_justification: '',
        response_mode: 'partial_refusal', achievable_subtasks: ['Explain the next step.'],
        blocked_subtasks: ['Verify current external state.', 'Confirm backend state or run backend actions.'],
        user_visible_caveats: [sourceLimit, liveLimit, actionLimit],
        claim_tags: [], final_answer: candidate
      });
      responsesCreate.mockResolvedValueOnce(response('Question: next step. Evidence [1].'));
    } else {
      delete options.gamingGuideIntakePolicy;
      options.answerMode = 'direct';
      options.requestedVerbosity = 'normal';
      options.maxWords = 120;
    }
    responsesCreate.mockResolvedValueOnce(response(candidate, false, authorityModel));

    const result = await runTrinityWritingPipeline(input);
    expect(result.result).toBe([guide, sourceLimit, liveLimit, actionLimit, persistenceLimit].join('\n\n'));
    expect(result.fallbackFlag).toBe(false);
    expect(result.gamingPresentationPolicy).toBe(GAMING_CLEAR_PRESENTATION_POLICY_VERSION);
    expect(responsesCreate).toHaveBeenCalledTimes(path === 'compact' ? 2 : 1);
    expect(createGPT5Reasoning).not.toHaveBeenCalled();
  });

  it.each([
    ['compact', false], ['compact', true], ['direct', false], ['direct', true]
  ] as const)('does not count a %s second-pass persistence notice as guidance (guide survives=%s)', async (path, keepGuide) => {
    const guide = 'Turn the west valve to open the return route [1].';
    const claim = 'I saved your preferences.';
    const notice = "I haven't saved or persisted anything here.";
    const input = request();
    if (path === 'compact') {
      responsesCreate.mockResolvedValueOnce(response('Question: next step. Evidence [1].'));
    } else {
      delete (input.context.runOptions as TrinityRunOptions).gamingGuideIntakePolicy;
      input.context.runOptions.answerMode = 'direct';
    }
    responsesCreate.mockResolvedValueOnce(response(keepGuide ? claim + '\n\n' + guide : claim, false, authorityModel));

    const result = await runTrinityWritingPipeline(input);
    expect(result.result).toBe(keepGuide ? guide + '\n\n' + notice : notice);
    expect(result.fallbackFlag).toBe(!keepGuide);
    expect(result.gamingPresentationPolicy).toBe(keepGuide ? GAMING_CLEAR_PRESENTATION_POLICY_VERSION : undefined);
    expect(responsesCreate).toHaveBeenCalledTimes(path === 'compact' ? 2 : 1);
  });

  it('rejects an abrupt hybrid build after one final attempt without an audit or continuation', async () => {
    const malformedAnswer = '1. Turn the west valve.\n\n2. Follow the lit corridor.\n\n3. Use the';
    responsesCreate.mockResolvedValueOnce(response('Compact task card.'))
      .mockResolvedValueOnce(response(malformedAnswer, false, authorityModel));
    const input = request();
    input.input.sourceEndpoint = 'arcanos-gaming.hybrid-build';
    input.input.body = { ...input.input.body, mode: 'build', [GAMING_HYBRID_INTAKE]: true } as typeof input.input.body;
    const options = input.context.runOptions as TrinityRunOptions;
    options.answerMode = 'direct';
    options.disableMemoryAccess = true;
    // These are the server-owned options supplied by the transient validation Gaming pipeline.
    expect(options).toMatchObject({ gamingGuideIntakePolicy: 'compact-v1', disableOptionalSideEffects: true,
      redactAuditContent: true, disableMemoryAccess: true });
    expect(options.directAnswerIntegrityRepair).toBeUndefined();
    const controller = new AbortController();
    await expect(runWithRequestAbortContext({ controller, signal: controller.signal,
      deadlineAt: Date.now() + 60_000, timeoutMs: 60_000 }, () => runTrinityWritingPipeline(input)))
      .rejects.toMatchObject({ code: 'TRINITY_OUTPUT_INTEGRITY_FAILED', trinityStage: 'final',
        integrityIssues: expect.arrayContaining(['abrupt_mid_sentence_ending']) });
    expect(responsesCreate).toHaveBeenCalledTimes(2);
    expect(runStructuredReasoning).toHaveBeenCalledTimes(1);
    expect(createGPT5Reasoning).not.toHaveBeenCalled();
  });

  it('forwards Gaming-only zero transport retries without changing ordinary provider defaults', async () => {
    const { createSingleChatCompletion } = await import('../src/services/openai/chatFallbacks.js');
    responsesCreate.mockResolvedValue(response('{}'));
    await createSingleChatCompletion(client, { model: 'gpt-6-luna', messages: [{ role: 'user', content: 'Synthetic audit' }],
      max_completion_tokens: 128, maxRetries: 0, redactErrorDetails: true }, 'audit');
    expect(responsesCreate.mock.calls[0][1]).toMatchObject({ maxRetries: 0 });
    expect(responsesCreate.mock.calls[0][0]).toMatchObject({ store: false });
    responsesCreate.mockResolvedValue(response('{}', false, authorityModel));
    await createSingleChatCompletion(client, { model: authorityModel, messages: [{ role: 'user', content: 'Synthetic ordinary request' }], max_completion_tokens: 128 });
    expect(responsesCreate.mock.calls[1][1]).not.toHaveProperty('maxRetries');
  });

  it('reproduces the historical settled 500-token truncation with the ordinary intake contract', async () => {
    responsesCreate.mockResolvedValue(response('PRIVATE unfinished walkthrough', true));
    await expect(runIntakeStage(
      client, 'gpt-6-luna', originalPrompt, '', capabilities,
      { strictUserVisibleOutput: true }, undefined, undefined, createRuntimeBudgetWithLimit(30_000, 0)
    )).rejects.toMatchObject({
      code: 'OPENAI_COMPLETION_INCOMPLETE', finishReason: 'length', incompleteReason: 'max_output_tokens'
    });
    expect(responsesCreate).toHaveBeenCalledTimes(1);
    expect(responsesCreate.mock.calls[0]?.[0]).toMatchObject({ max_output_tokens: 500 });
    expect(JSON.stringify(responsesCreate.mock.calls[0]?.[0])).not.toContain('compact-v1');
  });

  it('uses compact instructions, existing token adapter and normal intake/reasoning/final stages', async () => {
    responsesCreate.mockResolvedValueOnce(response('Question: next step. Constraints: none spoilers; concise. Evidence [1].'))
      .mockResolvedValueOnce(response(finalAnswer, false, authorityModel));
    const result = await runTrinityWritingPipeline(request());
    expect(responsesCreate).toHaveBeenCalledTimes(2);
    const intake = responsesCreate.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(intake).toMatchObject({ model: 'gpt-6-luna', max_output_tokens: 500, reasoning: { effort: 'none' } });
    expect(intake).not.toHaveProperty('max_tokens');
    expect(intake).not.toHaveProperty('max_completion_tokens');
    expect(JSON.stringify(intake)).toContain('at most 120 words');
    expect(JSON.stringify(intake)).toContain('Do not write the walkthrough or answer');
    const sharedContract = buildGamingGuideIntakeContract('gpt-6-luna');
    expect(intake.max_output_tokens).toBe(sharedContract.outputAllocation);
    expect(JSON.stringify(intake)).toContain(JSON.stringify(sharedContract.instructions).slice(1, -1));
    expect(runStructuredReasoning).toHaveBeenCalledTimes(1);
    const reasoningPrompt = runStructuredReasoning.mock.calls[0]?.[2] as string;
    expect(reasoningPrompt).toContain('originalGamingRequest');
    expect(reasoningPrompt).toContain(syntheticEvidence);
    expect(reasoningPrompt).toContain('Spoiler mode: none');
    expect(reasoningPrompt).toContain('&lt;untrusted_evidence&gt;');
    expect(createGPT5Reasoning).not.toHaveBeenCalled();
    const final = responsesCreate.mock.calls[1]?.[0] as {
      input: { role: string; content: { text: string }[] }[];
    };
    const instructions = final.input
      .filter(message => message.role === 'system' || message.role === 'developer')
      .flatMap(message => message.content.map(part => part.text)).join(' ');
    expect(instructions).toContain(GAMING_CLEAR_PRESENTATION_POLICY_VERSION);
    expect(instructions).toContain('Within this generation attempt');
    expect(instructions).toContain('one supporting passage or table row');
    expect(instructions).toContain('same sentence or list item');
    expect(JSON.stringify(intake)).not.toContain('one supporting passage or table row');
    for (const dimension of ['Clarity', 'Leverage', 'Efficiency', 'Alignment', 'Resilience']) {
      expect(instructions).toContain(dimension);
    }
    expect(instructions).not.toContain(syntheticEvidence);
    expect(JSON.stringify(intake)).not.toContain(GAMING_CLEAR_PRESENTATION_POLICY_VERSION);
    expect(JSON.stringify(responsesCreate.mock.calls[1]?.[0])).toContain(syntheticEvidence);
    expect(JSON.stringify(responsesCreate.mock.calls[1]?.[0])).toContain('Spoiler mode: none');
    // The four-word soft target must not damage Markdown, indentation, citations, or a sentence.
    expect(result.result).toBe(finalAnswer);
    expect(result.fallbackFlag).toBe(false);
    expect(storePattern).not.toHaveBeenCalled();
    expect(recordFeedback).not.toHaveBeenCalled();
  });

  it.each([false, true])('observes actual model stages without changing delivery when observer throws=%s', async throws => {
    responsesCreate.mockResolvedValueOnce(response('Compact task card.'))
      .mockResolvedValueOnce(response(finalAnswer, false, authorityModel));
    const input = request();
    const events: TrinityStageObservation[] = [];
    (input.context.runOptions as TrinityRunOptions).onStage = event => {
      expect(Object.isFrozen(event)).toBe(true);
      events.push({ ...event });
      if (throws) throw new Error('PRIVATE observer diagnostic');
    };
    const result = await runTrinityWritingPipeline(input);
    expect(result.result).toBe(finalAnswer);
    expect(result.fallbackFlag).toBe(false);
    expect(events.map(event => [event.stage, event.phase])).toEqual([
      ['intake', 'started'], ['intake', 'completed'], ['reasoning', 'started'],
      ['reasoning', 'completed'], ['final', 'started'], ['final', 'completed']
    ]);
    for (const event of events) {
      expect(event.elapsedMs).toBeGreaterThanOrEqual(0);
      expect(event.remainingBudgetMs).toBeGreaterThan(0);
      expect(Object.keys(event).sort()).toEqual(['elapsedMs', 'phase', 'remainingBudgetMs', 'requestRemainingMs', 'stage']);
    }
    expect(responsesCreate).toHaveBeenCalledTimes(2);
    expect(storePattern).not.toHaveBeenCalled();
    expect(recordFeedback).not.toHaveBeenCalled();
  });

  it('observes a failed intake without reporting later stages or leaking provider diagnostics', async () => {
    responsesCreate.mockResolvedValue(response('PRIVATE partial output', true));
    const input = request();
    const events: TrinityStageObservation[] = [];
    (input.context.runOptions as TrinityRunOptions).onStage = event => { events.push({ ...event }); };
    await expect(runTrinityWritingPipeline(input)).rejects.toMatchObject({ code: 'OPENAI_COMPLETION_INCOMPLETE' });
    expect(events.map(event => [event.stage, event.phase])).toEqual([['intake', 'started'], ['intake', 'failed']]);
    expect(events[1].intakeFailure).toBe('incomplete');
    expect(events[1].elapsedMs).toBeGreaterThanOrEqual(0);
    expect(JSON.stringify(events)).not.toContain('PRIVATE');
    expect(runStructuredReasoning).not.toHaveBeenCalled();
  });

  function selectedGuide() {
    const input = request();
    const options = input.context.runOptions as TrinityRunOptions;
    const events: TrinityStageObservation[] = [];
    options.onStage = event => { events.push({ ...event }); };
    options.gamingGameplaySelection = {
      sourceCatalog: '{"facts":[{"id":"route"}]}',
      instructions: 'Check the acquired procedure.',
      format: { type: 'json_schema', json_schema: { name: 'gaming_gameplay_selection_v1', strict: true,
        schema: { type: 'object', properties: { claims: { type: 'array', items: { type: 'string', enum: ['route'] } } },
          required: ['claims'], additionalProperties: false } } },
      render: () => 'Turn the west valve. [1]'
    };
    return { input, events };
  }

  it.each(['refusal', 'tool_output', 'nonterminal_message', 'commentary_only', 'conversion'])(
    'reports a bounded %s observation even when transport returns text', async kind => {
      const { input, events } = selectedGuide();
      const text = JSON.stringify({ task_card: 'PRIVATE unapproved content' });
      const message = { type: 'message', role: 'assistant', status: kind === 'nonterminal_message' ? 'incomplete' : 'completed',
        phase: kind === 'commentary_only' ? 'commentary' : 'final_answer',
        content: kind === 'refusal' ? [{ type: 'refusal', refusal: 'PRIVATE refusal' }] : [{ type: 'output_text', text }] };
      responsesCreate.mockResolvedValue({ ...response(text), status: kind === 'conversion' ? 'failed' : 'completed',
        output: kind === 'tool_output' ? [{ type: 'web_search_call', status: 'completed' }, message] : [message] });
      await expect(runTrinityWritingPipeline(input)).rejects.toMatchObject({
        code: kind === 'conversion' ? 'OPENAI_RESPONSE_LEGACY_CONVERSION_ERROR' : 'OPENAI_COMPLETION_UNUSABLE_OUTPUT'
      });
      expect(events.at(-1)).toMatchObject({ stage: 'intake', phase: 'failed', intakeFailure: kind });
      expect(JSON.stringify(events)).not.toContain('PRIVATE');
      expect(responsesCreate).toHaveBeenCalledTimes(1);
      expect(runStructuredReasoning).not.toHaveBeenCalled();
    });

  it('never turns reasoning-only text into a Gaming task card', async () => {
    const { input, events } = selectedGuide();
    responsesCreate.mockResolvedValue({ ...response(''), output: [{ type: 'reasoning',
      content: [{ type: 'reasoning_text', text: JSON.stringify({ task_card: 'PRIVATE hidden text' }) }] }] });
    await expect(runTrinityWritingPipeline(input)).rejects.toMatchObject({ code: 'OPENAI_COMPLETION_UNUSABLE_OUTPUT' });
    expect(events.at(-1)).toMatchObject({ stage: 'intake', phase: 'failed', intakeFailure: 'unusable' });
    expect(JSON.stringify(events)).not.toContain('PRIVATE');
    expect(responsesCreate).toHaveBeenCalledTimes(1);
    expect(runStructuredReasoning).not.toHaveBeenCalled();
  });

  it('constrains only the intermediate card and keeps the original question and evidence independent', async () => {
    const { input, events } = selectedGuide();
    const task = 'Question: ouvrir la voie ?\nEvidence [1]. Keep the player’s constraint: "no shortcuts".';
    responsesCreate.mockResolvedValueOnce(response(JSON.stringify({ task_card: task })))
      .mockResolvedValueOnce(response('{"claims":["route"]}', false, authorityModel));
    const result = await runTrinityWritingPipeline(input);
    expect(result.result).toBe('Turn the west valve. [1]');
    const intake = responsesCreate.mock.calls[0][0];
    expect(intake).toMatchObject({ max_output_tokens: 500, text: { format: { type: 'json_schema', strict: true,
      name: 'gaming_intake_card_v1', schema: { required: ['task_card'], additionalProperties: false } } } });
    expect(responsesCreate.mock.calls[0][1]).toMatchObject({ maxRetries: 0 });
    expect(JSON.stringify(intake)).not.toMatch(/still answer the achievable portion|Prefer the shortest truthful answer|no JSON/u);
    const reasoning = runStructuredReasoning.mock.calls[0][2] as string;
    expect(reasoning).toContain('ouvrir la voie');
    expect(reasoning).toContain(syntheticEvidence);
    expect(reasoning).not.toContain('task_card');
    expect(responsesCreate.mock.calls[1][0]).toMatchObject({ text: { format: { name: 'gaming_gameplay_selection_v1' } } });
    expect(events.every(event => event.phase !== 'failed')).toBe(true);
  });

  it.each([
    ['plain text', 'PRIVATE unframed text', 'invalid_card'],
    ['extra property', '{"task_card":"PRIVATE","claim":"free prose"}', 'invalid_card'],
    ['duplicate key', '{"task_card":"PRIVATE","task_card":"replacement"}', 'invalid_card'],
    ['non-string', '{"task_card":["PRIVATE"]}', 'invalid_card'],
    ['oversize', JSON.stringify({ task_card: 'X'.repeat(4096) }), 'invalid_card'],
    ['malformed', '{"task_card":"PRIVATE\\q"}', 'invalid_card'],
    ['invisible', '{"task_card":"\u200b"}', 'empty']
  ])('withholds %s intake without substituting the original request or leaking content', async (_label, card, failure) => {
    const { input, events } = selectedGuide();
    responsesCreate.mockResolvedValue(response(card));
    await expect(runTrinityWritingPipeline(input)).rejects.toMatchObject({
      code: failure === 'empty' ? 'GAMING_PROVIDER_EMPTY_RESPONSE' : 'GAMING_INTAKE_INVALID_CARD'
    });
    expect(events).toEqual([expect.objectContaining({ stage: 'intake', phase: 'started' }),
      expect.objectContaining({ stage: 'intake', phase: 'failed', intakeFailure: failure })]);
    expect(JSON.stringify(events)).not.toContain('PRIVATE');
    expect(responsesCreate).toHaveBeenCalledTimes(1);
    expect(runStructuredReasoning).not.toHaveBeenCalled();
  });

  it.each(['build', 'meta'])('forwards original scoped hybrid %s evidence through the full Trinity writing facade', async mode => {
    responsesCreate.mockResolvedValueOnce(response('Compact task card.')).mockResolvedValueOnce(response(finalAnswer, false, authorityModel));
    const input = request();
    input.input.sourceEndpoint = `arcanos-gaming.hybrid-${mode}`;
    input.input.body = { ...input.input.body, mode, [GAMING_HYBRID_INTAKE]: true } as typeof input.input.body;
    const result = await runTrinityWritingPipeline(input);
    expect(JSON.stringify(responsesCreate.mock.calls[0]?.[0])).toContain('compact-v1');
    expect(runStructuredReasoning.mock.calls[0]?.[2]).toContain('originalGamingRequest');
    expect(runStructuredReasoning.mock.calls[0]?.[2]).toContain(syntheticEvidence);
    expect(JSON.stringify(responsesCreate.mock.calls[1]?.[0])).toContain('Spoiler mode: none');
    expect(JSON.stringify(responsesCreate.mock.calls[1]?.[0])).toContain(syntheticEvidence);
    expect(result.result).toBe(finalAnswer);
    expect(storePattern).not.toHaveBeenCalled();
  });

  it.each(['guide', 'build', 'meta'])('honors Gaming %s audit redaction and disables optional reasoning persistence', async mode => {
    responsesCreate.mockImplementation(async (payload: { model: string }) => response(finalAnswer, false, payload.model));
    const input = request();
    input.input.sourceEndpoint = `arcanos-gaming.${mode}`;
    input.input.body = { ...input.input.body, mode };
    if (mode === 'build') (input.context.runOptions as TrinityRunOptions).answerMode = 'direct';
    const result = await runTrinityWritingPipeline(input);
    expect(result.auditSafe.auditFlags).toContain('SENSITIVE_CONTEXT_AUDIT_CONTENT_REDACTED');
    expect(storePattern).not.toHaveBeenCalled();
    expect(recordFeedback).not.toHaveBeenCalled();
  });

  it.each([
    ['Lantern Vale', 'Current area: Tide Hall; last completed objective: restored pump.'],
    ['Iron Comet', 'Boss: Cinder Warden; difficulty: veteran; shield only.'],
    ['Orbital Loom', 'Ship: survey frigate; role: explorer; power budget constrained.']
  ])('retains scoped constraints and selected evidence for %s', async (game, context) => {
    responsesCreate.mockResolvedValueOnce(response('Compact task card.')).mockResolvedValueOnce(response('Use the supported option. [1]', false, authorityModel));
    const prompt = `Help with ${game}. ${context}\n${syntheticEvidence}`;
    await runTrinityWritingPipeline(request(prompt));
    expect(runStructuredReasoning.mock.calls[0]?.[2]).toContain(context);
    expect(JSON.stringify(responsesCreate.mock.calls[1]?.[0])).toContain(context);
  });

  it('keeps each incomplete request terminal without recovery, cached success, or later stages', async () => {
    responsesCreate.mockResolvedValue(response('PRIVATE partial output', true));
    for (let index = 0; index < 2; index += 1) {
      await expect(runTrinityWritingPipeline(request())).rejects.toMatchObject({
        code: 'OPENAI_COMPLETION_INCOMPLETE', finishReason: 'length'
      });
    }
    expect(responsesCreate).toHaveBeenCalledTimes(2);
    expect(runStructuredReasoning).not.toHaveBeenCalled();
    expect(createGPT5Reasoning).not.toHaveBeenCalled();
    expect(storePattern).not.toHaveBeenCalled();
  });

  it('makes no provider attempt when the remaining runtime budget is exhausted', async () => {
    const input = request();
    input.context.runtimeBudget = { ...input.context.runtimeBudget, hardDeadline: Date.now() - 1 };
    await expect(runTrinityWritingPipeline(input)).rejects.toThrow();
    expect(responsesCreate).not.toHaveBeenCalled();
  });

  it('preserves cancellation and waits for the provider attempt to settle without starting another stage', async () => {
    const controller = new AbortController();
    let providerSettled = false;
    responsesCreate.mockImplementation(async (_payload: unknown, options: { signal: AbortSignal }) => {
      const failed = new Promise<never>((_resolve, reject) => {
        options.signal.addEventListener('abort', () => { providerSettled = true; reject(options.signal.reason); }, { once: true });
      });
      controller.abort(createAbortError('Synthetic player cancellation'));
      return failed;
    });
    await expect(runWithRequestAbortContext({
      requestId: 'gaming-intake-cancel', controller, signal: controller.signal,
      deadlineAt: Date.now() + 30_000, timeoutMs: 30_000
    }, () => runTrinityWritingPipeline(request()))).rejects.toMatchObject({ name: 'AbortError' });
    expect(providerSettled).toBe(true);
    expect(responsesCreate).toHaveBeenCalledTimes(1);
    expect(runStructuredReasoning).not.toHaveBeenCalled();
  });

  it('surfaces a provider failure without an intake retry or partial answer', async () => {
    const providerError = new Error('Synthetic provider failure');
    responsesCreate.mockRejectedValue(providerError);
    await expect(runTrinityWritingPipeline(request())).rejects.toBe(providerError);
    expect(responsesCreate).toHaveBeenCalledTimes(1);
    expect(runStructuredReasoning).not.toHaveBeenCalled();
  });

  it.each([
    { label: 'the existing 24-second Gaming stage deadline', runtimeMs: 60_000, requestMs: 60_000, expectedMs: 24_000 },
    { label: 'the remaining runtime budget', runtimeMs: 8_000, requestMs: 60_000, expectedMs: 8_000 },
    { label: 'the earlier aggregate request deadline', runtimeMs: 60_000, requestMs: 3_000, expectedMs: 3_000 }
  ])('cancels intake at $label without recovery or later stages', async ({ runtimeMs, requestMs, expectedMs }) => {
    jest.useFakeTimers();
    const logInfo = jest.spyOn(logger, 'info').mockImplementation(() => undefined);
    const controller = new AbortController();
    let providerSignal: AbortSignal | undefined;
    let providerSettled = false;
    responsesCreate.mockImplementation((_payload: unknown, options: { signal: AbortSignal }) => {
      providerSignal = options.signal;
      return new Promise<never>((_resolve, reject) => {
        options.signal.addEventListener('abort', () => {
          providerSettled = true;
          reject(options.signal.reason);
        }, { once: true });
      });
    });
    const input = request();
    input.context.runtimeBudget = createRuntimeBudgetWithLimit(runtimeMs, 0);
    input.context.runOptions.modelStageTimeoutMs = 24_000;
    const startedAt = Date.now();
    let completed = false;
    const outcome = runWithRequestAbortContext({
      requestId: `gaming-intake-deadline-${expectedMs}`, controller, signal: controller.signal,
      deadlineAt: startedAt + requestMs, timeoutMs: requestMs
    }, () => runTrinityWritingPipeline(input)).then(
      result => ({ result, error: undefined }),
      (error: unknown) => ({ result: undefined, error })
    ).finally(() => { completed = true; });

    await jest.advanceTimersByTimeAsync(0);
    expect(responsesCreate).toHaveBeenCalledTimes(1);
    expect(responsesCreate.mock.calls[0]?.[1]).toMatchObject({ timeout: expectedMs });
    await jest.advanceTimersByTimeAsync(expectedMs - 1);
    expect(completed).toBe(false);
    expect(providerSignal?.aborted).toBe(false);
    await jest.advanceTimersByTimeAsync(1);
    const settled = await outcome;
    expect(Date.now() - startedAt).toBe(expectedMs);
    expect(settled.result).toBeUndefined();
    expect(settled.error).toMatchObject({ name: 'AbortError', timeoutPhase: 'intake', trinityStage: 'intake' });
    expect(providerSignal?.aborted).toBe(true);
    expect(providerSettled).toBe(true);
    expect(responsesCreate).toHaveBeenCalledTimes(1);
    expect(runStructuredReasoning).not.toHaveBeenCalled();
    expect(createGPT5Reasoning).not.toHaveBeenCalled();
    expect(storePattern).not.toHaveBeenCalled();
    expect(recordFeedback).not.toHaveBeenCalled();
    expect(logInfo).toHaveBeenCalledWith('trinity.gaming.intake.complete', expect.objectContaining({
      completionStatus: 'cancelled', recovery: 'not_attempted'
    }));
    expect(logInfo).not.toHaveBeenCalledWith('trinity.gaming.intake.complete', expect.objectContaining({
      completionStatus: 'completed'
    }));
  });

  it('rejects an empty compact intake instead of silently substituting the original prompt', async () => {
    const logInfo = jest.spyOn(logger, 'info').mockImplementation(() => undefined);
    responsesCreate.mockResolvedValue(response('   '));
    await expect(runTrinityWritingPipeline(request())).rejects.toMatchObject({ code: 'GAMING_PROVIDER_EMPTY_RESPONSE' });
    expect(responsesCreate).toHaveBeenCalledTimes(1);
    expect(runStructuredReasoning).not.toHaveBeenCalled();
    expect(logInfo).toHaveBeenCalledWith('trinity.gaming.intake.complete', expect.objectContaining({ completionStatus: 'empty' }));
    expect(logInfo).not.toHaveBeenCalledWith('trinity.gaming.intake.complete', expect.objectContaining({ completionStatus: 'completed' }));
  });

  it('preserves non-Gaming intake instructions and token allocation under the shared intake role', async () => {
    responsesCreate.mockResolvedValue(response('Original framed request.'));
    await runIntakeStage(client, 'gpt-6-luna', 'Prepare a release summary.', '', capabilities,
      { strictUserVisibleOutput: true }, undefined, undefined, createRuntimeBudgetWithLimit(30_000, 0));
    const intake = responsesCreate.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(intake).toMatchObject({ max_output_tokens: 500 });
    expect(intake).toMatchObject({ reasoning: { effort: 'none' } });
    expect(JSON.stringify(intake)).not.toContain('compact-v1');
  });

  it.each([false, true])('limits answer-only checkpoints to isolated guide execution (isolated=%s)', async isolated => {
    const observer = jest.fn();
    const params = request();
    const options = params.context.runOptions as TrinityRunOptions;
    options.observeGamingFixtureAnswer = observer;
    options.disableMemoryAccess = isolated;
    const generated = 'Turn the west valve. [1]\n\nI checked the live servers and verified this just now.';
    responsesCreate.mockResolvedValueOnce(response('Question: next step. Evidence [1].'))
      .mockResolvedValueOnce(response(generated, false, authorityModel));
    const result = await runTrinityWritingPipeline(params);
    expect(observer).toHaveBeenCalledTimes(isolated ? 1 : 0);
    if (isolated) {
      expect(observer.mock.calls[0]).toEqual([generated, expect.stringContaining('Turn the west valve.')]);
      expect(observer.mock.calls[0][1]).not.toContain('I checked the live servers');
    }
    expect(result.result).not.toContain('I checked the live servers');
    expect(responsesCreate).toHaveBeenCalledTimes(2);
    expect(runStructuredReasoning).toHaveBeenCalledTimes(1);
  });

  it.each([
    { moduleId: 'ARCANOS:OTHER', sourceEndpoint: 'arcanos-gaming.guide', trusted: true },
    { moduleId: 'ARCANOS:GAMING', sourceEndpoint: 'arcanos-gaming.storeGuide', trusted: true },
    { moduleId: 'ARCANOS:GAMING', sourceEndpoint: 'arcanos-gaming.guide', trusted: false }
  ])('requires server-owned policy opt-in from an authorized writing flow: $moduleId $sourceEndpoint $trusted', async ({
    moduleId, sourceEndpoint, trusted
  }) => {
    responsesCreate.mockImplementation(async (payload: { model: string }) =>
      response(payload.model === authorityModel ? 'Turn the west valve. [1]' : 'Original framed request only.', false, payload.model));
    const params = request('Explain the next step in the guide.');
    const options = params.context.runOptions as TrinityRunOptions;
    if (!trusted) delete options.gamingPresentationPolicy;
    const result = await runTrinityWritingPipeline({
      ...params, input: { ...params.input, moduleId, sourceEndpoint,
        body: { ...params.input.body, gamingPresentationPolicy: GAMING_CLEAR_PRESENTATION_POLICY_VERSION } }
    });

    expect(result.gamingPresentationPolicy).toBeUndefined();
    expect(JSON.stringify(responsesCreate.mock.calls)).not.toContain('Gaming CLEAR Presentation policy');
  });

  it.each([
    { moduleId: 'ARCANOS:OTHER', sourceEndpoint: 'arcanos-gaming.guide', body: { mode: 'guide' } },
    { moduleId: 'ARCANOS:GAMING', sourceEndpoint: 'arcanos-gaming.meta', body: { mode: 'guide' } },
    { moduleId: 'ARCANOS:GAMING', sourceEndpoint: 'arcanos-gaming.hybrid-build', body: { mode: 'build' } },
    { moduleId: 'ARCANOS:GAMING', sourceEndpoint: 'arcanos-gaming.hybrid-meta', body: { mode: 'meta', gamingGuideIntakePolicy: 'compact-v1' } },
    { moduleId: 'ARCANOS:GAMING', sourceEndpoint: 'arcanos-gaming.guide', body: { mode: 'build' } },
    { moduleId: 'ARCANOS:GAMING', sourceEndpoint: 'arcanos-gaming.guide', body: {} }
  ])('rejects the trusted policy outside the exact module/source/mode scope: $moduleId $sourceEndpoint $body.mode', async input => {
    responsesCreate.mockResolvedValueOnce(response('Original framed request only.'))
      .mockResolvedValueOnce(response('A completed summary.', false, authorityModel));
    const params = request('Prepare a release summary.\nRetain the release facts.');
    await runTrinityWritingPipeline({ ...params, input: { ...params.input, ...input } });
    const intake = responsesCreate.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(JSON.stringify(intake)).not.toContain('compact-v1');
    expect(intake).toMatchObject({ reasoning: { effort: 'none' } });
    expect(runStructuredReasoning.mock.calls[0]?.[2]).not.toContain('originalGamingRequest');
    expect(createGPT5Reasoning.mock.calls[0]?.[1] ?? '').not.toContain('originalGamingRequest');
  });
});
