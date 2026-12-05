import { getRequestAbortSignal } from '@arcanos/runtime';
import { readLearningStorageCounts } from '@core/db/repositories/learningDiagnosticsRepository.js';
import { getStableWorkerRuntimeMode } from '@platform/runtime/unifiedConfig.js';
import { getReinforcementHealth } from '@services/contextualReinforcement.js';
import { getJudgedFeedbackRuntimeTelemetry } from '@services/judgedResponseFeedback.js';
import { memoryState } from '@services/memory/state.js';
import { getBehavioralProfileTelemetry } from '@services/openai/behavioralProfile.js';
import { getTrinityFinalEscalationModel, getTrinityFinalModel } from '@services/openai/credentialProvider.js';

function projectStorageCount(count: number | null | undefined) {
  if (count == null) return { status: 'unavailable', reason: 'storage_unavailable' } as const;
  return { status: 'available', count } as const;
}

function readHarvestedReferenceCount() {
  // Even reading through the normal memory API can initialize storage and update access metadata.
  if (!memoryState.loaded) return { status: 'unavailable', reason: 'memory_index_not_loaded' } as const;
  let count = 0;
  for (const entry of memoryState.index) {
    if (entry.key.startsWith('dataset:') && entry.metadata.moduleId === 'dataset-harvester') count++;
  }
  return { status: 'available', count } as const;
}

function readConfiguredModelKind(resolveModel: () => string) {
  try {
    return resolveModel().startsWith('ft:') ? 'fine_tuned' : 'base_model';
  } catch {
    return 'unavailable';
  }
}

function readConfiguredBehavioralProfile() {
  try {
    return getBehavioralProfileTelemetry().behavioralProfileId ? 'configured' : 'disabled';
  } catch {
    return 'unavailable';
  }
}

/** Project process and storage observations without provider requests, memory access writes, or training. */
export async function inspectChatGptCoreLearning() {
  const signal = getRequestAbortSignal();
  const storage = await readLearningStorageCounts(signal).catch(() => {
    signal?.throwIfAborted();
    return null;
  });
  signal?.throwIfAborted();
  const { status, storedContexts, audits } = getReinforcementHealth();
  const { attempts } = getJudgedFeedbackRuntimeTelemetry();
  return {
    reinforcement: {
      source: 'current_process',
      mode: status === 'ok' ? 'reinforcement' : 'off',
      retainedContexts: storedContexts,
      retainedAudits: audits,
      judgedAttempts: attempts,
      persistedJudgments: projectStorageCount(storage?.persistedJudgments),
    },
    datasets: {
      harvestedReferences: readHarvestedReferenceCount(),
      trainingCandidates: projectStorageCount(storage?.trainingCandidates),
      approvedTrainingExamples: projectStorageCount(storage?.approvedTrainingExamples),
    },
    inference: {
      privateCoreDatasetContext: 'disabled',
      sessionScopedReferenceRetrieval: 'supported',
      observedDatasetInfluence: { status: 'unavailable', reason: 'no_execution_evidence' },
    },
    adaptiveUpdates: {
      feedbackDrivenPolicyUpdates: { status: 'unavailable', reason: 'no_adaptive_update_evidence' },
      behavioralProfile: readConfiguredBehavioralProfile(),
    },
    fineTuning: {
      localDatasetPreparation: 'supported',
      backendAutomaticSubmission: 'unsupported',
      submission: { status: 'unavailable', reason: 'no_training_job_registry' },
      completion: { status: 'unavailable', reason: 'no_training_job_registry' },
    },
    trainedModelAssignments: {
      source: 'current_process_configuration',
      processKind: getStableWorkerRuntimeMode().processKind,
      final: readConfiguredModelKind(getTrinityFinalModel),
      finalEscalation: readConfiguredModelKind(getTrinityFinalEscalationModel),
      observedExecution: { status: 'unavailable', reason: 'no_execution_evidence' },
    },
  } as const;
}
