import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { isCoreMcpOutput } from '../src/shared/chatgpt/coreMcpContract.js';
import type { GenerativeModelRoleConfig } from '../src/shared/gpt/generativeModelPolicyCore.js';
import type { MemoryEntry } from '../src/services/memory/types.js';

const PRIVATE_VALUE = 'SYNTHETIC_PRIVATE_LEARNING_VALUE';
const profile = 'arcanos-behavior/v1';

let signal: AbortSignal | undefined;
let config: GenerativeModelRoleConfig;
let reinforcementMode: string;

const query = jest.fn<(sql: string) => Promise<{ rows: Record<string, unknown>[] }>>();
const transaction = jest.fn(async (read: (client: { query: typeof query }) => Promise<unknown>) => read({ query }));

jest.unstable_mockModule('@arcanos/runtime', () => ({ getRequestAbortSignal: () => signal }));
jest.unstable_mockModule('@core/db/query.js', () => ({ transaction }));
jest.unstable_mockModule('@platform/runtime/unifiedConfig.js', () => ({
  getConfig: () => config,
  getStableWorkerRuntimeMode: () => ({ processKind: 'web', railwayServiceName: PRIVATE_VALUE }),
}));
jest.unstable_mockModule('@services/contextualReinforcement.js', () => ({
  getReinforcementHealth: () => ({
    status: reinforcementMode === 'reinforcement' ? 'ok' : 'disabled',
    mode: reinforcementMode, storedContexts: 17, audits: 4, summary: PRIVATE_VALUE,
  }),
}));
jest.unstable_mockModule('@services/judgedResponseFeedback.js', () => ({
  getJudgedFeedbackRuntimeTelemetry: () => ({ attempts: 6, persistedWrites: 99, rawFeedback: PRIVATE_VALUE }),
}));

const { memoryState } = await import('../src/services/memory/state.js');
const { inspectChatGptCoreLearning } = await import('../src/services/chatgptCoreLearning.js');

function memoryEntry(key: string, moduleId: string): MemoryEntry {
  const time = '2026-12-04T00:00:00.000Z';
  return {
    id: PRIVATE_VALUE,
    key,
    value: PRIVATE_VALUE,
    timestamp: time,
    lastAccessed: time,
    accessCount: 0,
    type: 'fact',
    metadata: { moduleId, source: PRIVATE_VALUE, tags: [PRIVATE_VALUE], sessionId: PRIVATE_VALUE },
  };
}

beforeEach(() => {
  signal = undefined;
  reinforcementMode = 'reinforcement';
  memoryState.loaded = false;
  memoryState.index = [];
  config = {
    generativeAuthorityMode: 'legacy-finetune',
    trinityIntakeModel: 'gpt-4o',
    trinityReasoningModel: 'gpt-6.1-sol',
    trinityFinalModel: `ft:${PRIVATE_VALUE}:final`,
    trinityFinalEscalationModel: `ft:${PRIVATE_VALUE}:escalation`,
    clearAuditModel: 'gpt-4o',
    clearAuditEscalationModel: 'gpt-4o',
  };
  query.mockReset();
  transaction.mockClear();
});

describe('Core learning observations', () => {
  it('uses read-only storage aggregates, current process activity and validated model role assignments', async () => {
    memoryState.loaded = true;
    memoryState.index = [
      memoryEntry(`dataset:${PRIVATE_VALUE}`, 'dataset-harvester'),
      memoryEntry('dataset:unattributed', 'other-module'),
      memoryEntry('unrelated', 'dataset-harvester'),
    ];
    query.mockResolvedValueOnce({ rows: [] });
    query.mockResolvedValueOnce({ rows: [{ judged: true, candidates: true, approved: true }] });
    query.mockResolvedValueOnce({ rows: [{ judged: '8', candidates: '11', approved: '2', messages: PRIVATE_VALUE }] });

    const learning = await inspectChatGptCoreLearning();

    expect(learning).toEqual({
      reinforcement: {
        source: 'current_process', mode: 'reinforcement', retainedContexts: 17, retainedAudits: 4, judgedAttempts: 6,
        persistedJudgments: { status: 'available', count: 8 },
      },
      datasets: {
        harvestedReferences: { status: 'available', count: 1 },
        trainingCandidates: { status: 'available', count: 11 },
        approvedTrainingExamples: { status: 'available', count: 2 },
      },
      inference: {
        privateCoreDatasetContext: 'disabled', sessionScopedReferenceRetrieval: 'supported',
        observedDatasetInfluence: { status: 'unavailable', reason: 'no_execution_evidence' },
      },
      adaptiveUpdates: {
        feedbackDrivenPolicyUpdates: { status: 'unavailable', reason: 'no_adaptive_update_evidence' },
        behavioralProfile: 'disabled',
      },
      fineTuning: {
        localDatasetPreparation: 'supported', backendAutomaticSubmission: 'unsupported',
        submission: { status: 'unavailable', reason: 'no_training_job_registry' },
        completion: { status: 'unavailable', reason: 'no_training_job_registry' },
      },
      trainedModelAssignments: {
        source: 'current_process_configuration', processKind: 'web', final: 'fine_tuned', finalEscalation: 'fine_tuned',
        observedExecution: { status: 'unavailable', reason: 'no_execution_evidence' },
      },
    });
    expect(JSON.stringify(learning)).not.toContain(PRIVATE_VALUE);
    expect(isCoreMcpOutput('inspectCoreDiagnostics', { ok: true, area: 'learning', learning })).toBe(true);
    expect(transaction).toHaveBeenCalledTimes(1);
    expect(query).toHaveBeenCalledTimes(3);
    expect(query).toHaveBeenNthCalledWith(1, expect.stringContaining('SET TRANSACTION READ ONLY'));
    expect(query).toHaveBeenNthCalledWith(1, expect.stringContaining("statement_timeout = '1500ms'"));
    expect(query).toHaveBeenNthCalledWith(2, expect.stringContaining('has_table_privilege'));
    expect(query).toHaveBeenNthCalledWith(3, expect.stringContaining("count(*) FROM self_reflections WHERE category = 'judged-response'"));
    expect(query).toHaveBeenNthCalledWith(3, expect.stringContaining('count(*) FROM gptoss_training_candidates'));
    expect(query).toHaveBeenNthCalledWith(3, expect.stringContaining('count(*) FROM gptoss_approved_training_examples'));
    expect(memoryState.index.every(({ accessCount }) => accessCount === 0)).toBe(true);
  });

  it.each(['off', 'OFF', 'REINFORCEMENT', 'disabled'])('reports the effective off mode for %s', async (mode) => {
    reinforcementMode = mode;
    query.mockResolvedValue({ rows: [] });

    const learning = await inspectChatGptCoreLearning();

    expect(learning.reinforcement.mode).toBe('off');
    expect(isCoreMcpOutput('inspectCoreDiagnostics', { ok: true, area: 'learning', learning })).toBe(true);
  });

  it('distinguishes a measured zero from inaccessible stores and an unloaded memory index', async () => {
    config.generativeAuthorityMode = 'invalid';
    query.mockResolvedValueOnce({ rows: [] });
    query.mockResolvedValueOnce({ rows: [{ judged: true, candidates: false, approved: null }] });
    query.mockResolvedValueOnce({ rows: [{ judged: '0', candidates: null, approved: null }] });

    const learning = await inspectChatGptCoreLearning();

    expect(learning.reinforcement.persistedJudgments).toEqual({ status: 'available', count: 0 });
    expect(learning.datasets).toEqual({
      harvestedReferences: { status: 'unavailable', reason: 'memory_index_not_loaded' },
      trainingCandidates: { status: 'unavailable', reason: 'storage_unavailable' },
      approvedTrainingExamples: { status: 'unavailable', reason: 'storage_unavailable' },
    });
    expect(learning.adaptiveUpdates.behavioralProfile).toBe('unavailable');
    expect(learning.trainedModelAssignments).toMatchObject({ final: 'unavailable', finalEscalation: 'unavailable' });
    expect(isCoreMcpOutput('inspectCoreDiagnostics', { ok: true, area: 'learning', learning })).toBe(true);
    expect(query).toHaveBeenNthCalledWith(3, expect.not.stringContaining('gptoss_'));
    expect(memoryState.loaded).toBe(false);
  });

  it('keeps process observations if PostgreSQL fails and suppresses database errors', async () => {
    Object.assign(config, {
      generativeAuthorityMode: 'gpt61-sol', generativeReplacementModel: 'gpt-6.1-sol',
      trinityFinalModel: 'gpt-6.1-sol', trinityFinalEscalationModel: 'gpt-6.1-sol', behavioralProfileId: profile,
    });
    query.mockRejectedValueOnce(new Error(PRIVATE_VALUE));

    const learning = await inspectChatGptCoreLearning();

    expect(learning.reinforcement).toMatchObject({
      retainedContexts: 17, persistedJudgments: { status: 'unavailable', reason: 'storage_unavailable' },
    });
    expect(learning.adaptiveUpdates.behavioralProfile).toBe('configured');
    expect(learning.trainedModelAssignments).toMatchObject({ final: 'base_model', finalEscalation: 'base_model' });
    expect(JSON.stringify(learning)).not.toContain(PRIVATE_VALUE);
  });

  it('stops the aggregate read if the request is already cancelled or cancelled during SQL work', async () => {
    signal = AbortSignal.abort(new Error('request cancelled'));
    await expect(inspectChatGptCoreLearning()).rejects.toThrow('request cancelled');
    expect(transaction).not.toHaveBeenCalled();

    const controller = new AbortController();
    signal = controller.signal;
    query.mockResolvedValueOnce({ rows: [] });
    query.mockImplementationOnce(async () => {
      controller.abort(new Error('request cancelled while reading'));
      return { rows: [{ judged: true }] };
    });
    await expect(inspectChatGptCoreLearning()).rejects.toThrow('request cancelled while reading');
    expect(query).toHaveBeenCalledTimes(2);
  });
});
