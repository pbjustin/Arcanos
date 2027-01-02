import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import {
  NativePrPreviewE2eError,
  GAMING_SCOPED_PREVIEW_SCOPE,
  GAMING_SCOPED_PREVIEW_SECURITY_PROOF,
  GAMING_SCOPED_PREVIEW_REQUIRED_NATIVE_CASE_IDS,
  assertGamingScopedPreviewRequestPlan,
  buildGamingScopedPreviewRequestPlan,
  buildNativePrPreviewRequestPlan,
  buildStackedDraftGamingRequestPlan,
  expectedNativePrPreviewContentType,
  expectedNativePrPreviewResponseBody,
  nativePrPreviewCaseCorrelation,
  parseNativePrPreviewE2eArguments,
  readExpectedBackstageBookerOpenApiDocument,
  readLocalGitState,
  runNativePrPreviewE2e,
} from './native-pr-preview-e2e.mjs';
import {
  NATIVE_PR_PREVIEW_E2E_CONTRACT,
} from './native-pr-preview-contract.mjs';
import {
  NATIVE_PR_PREVIEW_DIST_IMPORT_CONTRACT,
  GENERATIVE_MODEL_POLICY_PREVIEW_DIST_IMPORT_CONTRACT,
  FINAL_OUTPUT_INTEGRITY_PREVIEW_DIST_IMPORT_CONTRACT,
  findNativePrPreviewDistImportSourceViolations,
  findTutorHonestyPreviewDistImportSourceViolations,
} from './check-native-pr-preview-dist-imports.mjs';

const COMMIT_SHA = 'a'.repeat(40);
const PR_NUMBER = 1413;
const WEB_BASE_URL =
  'https://arcanos-v2-arcanos-pr-1413.up.railway.app';
const WORKER_BASE_URL =
  'https://arcanos-worker-arcanos-pr-1413.up.railway.app';
const LOCAL_GIT_STATE = Object.freeze({
  clean: true,
  head: COMMIT_SHA,
  sourceTreeSha: 'b'.repeat(40),
  repository: 'pbjustin/Arcanos',
});
const EXPECTED_BACKSTAGE_BOOKER_OPENAPI_DOCUMENT =
  NATIVE_PR_PREVIEW_E2E_CONTRACT.backstageBookerOpenApi.document;

function validArguments(...extraArguments) {
  return [
    '--pr-number',
    String(PR_NUMBER),
    '--commit-sha',
    COMMIT_SHA,
    '--web-base-url',
    WEB_BASE_URL,
    '--worker-base-url',
    WORKER_BASE_URL,
    ...extraArguments,
  ];
}

function responseBodyForCase(
  requestCase,
  {
    commitSha = COMMIT_SHA,
    expectedBackstageBookerOpenApiDocument =
      EXPECTED_BACKSTAGE_BOOKER_OPENAPI_DOCUMENT,
    prNumber = PR_NUMBER,
  } = {}
) {
  if (requestCase.expectedType === 'head') {
    return null;
  }
  if (requestCase.expectedType === 'chatgpt-tutor' && requestCase.fixtureName === 'initialized') {
    return null;
  }
  const expectedBody = expectedNativePrPreviewResponseBody(requestCase, {
    commitSha,
    expectedBackstageBookerOpenApiDocument,
    prNumber,
  });
  if (
    requestCase.expectedType === 'dispatch-gpt-identifier-contract'
    && requestCase.fixtureName === 'oversized'
  ) {
    return JSON.stringify({
      ...expectedBody,
      _route: {
        ...expectedBody._route,
        timestamp: '2026-08-21T12:00:00.000Z',
      },
    });
  }
  return typeof expectedBody === 'string'
    ? expectedBody
    : JSON.stringify(expectedBody);
}

function expectedResearchCancellationPayload() {
  const scenario = (name, trigger, abortStage, startedStages) => ({
    abortObserved: true,
    abortReasonName: 'AbortError',
    abortStage,
    activeWorkAtAbortObservation: 1,
    activeWorkAtOutwardSettlement: 0,
    callbackSettledAtOutwardSettlement: true,
    drainCompletedAtOutwardSettlement: true,
    laterStageStarts: 0,
    name,
    noPostOutwardSettlementMutation: true,
    sameWorkflowDeadlineAcrossStages: true,
    sameWorkflowSignalAcrossStages: true,
    settledStages: [...startedStages],
    startedStages,
    trigger,
  });
  return {
    accepted: true,
    confirmationAttempted: false,
    databaseBoundaryReached: false,
    durablePersistenceAttempted: false,
    effectsBoundaryReached: false,
    eligibleForConfirmation: false,
    fixture: 'workflow-cancellation-drain',
    memoryBoundaryReached: false,
    networkBoundaryReached: false,
    protectedEffectsEnabled: false,
    providerBoundaryReached: false,
    schemaVersion: 1,
    cancellation: {
      componentExecuted: true,
      noDetachedWorkAtOutwardSettlement: true,
      scenarioCount: 4,
      scenarios: [
        scenario('timeout-dns', 'timeout', 'dns', ['dns']),
        scenario(
          'parent-abort-fetch',
          'parent-abort',
          'fetch',
          ['dns', 'fetch']
        ),
        scenario(
          'parent-abort-model',
          'parent-abort',
          'model',
          ['dns', 'fetch', 'model']
        ),
        scenario(
          'parent-abort-persistence',
          'parent-abort',
          'persistence',
          ['dns', 'fetch', 'model', 'persistence']
        ),
      ],
      syntheticSeams: ['dns', 'fetch', 'model', 'persistence'],
    },
  };
}

function gamingCaseReportHeader(prefix) {
  const contract = NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming;
  return JSON.stringify({ version: contract[`${prefix}ProofVersion`], scope: contract[`${prefix}ProofScope`],
    prNumber: PR_NUMBER, sourceCommit: COMMIT_SHA,
    cases: contract[`${prefix}Cases`].map((id, index) => ({ id,
      checks: contract[`${prefix}ReportChecks`][index], passed: contract[`${prefix}ReportChecks`][index],
      values: Object.fromEntries(Object.entries(contract[`${prefix}ReportValues`][index])
        .map(([name, value]) => [name, Array.isArray(value) ? value[0] : value])) })) });
}

function responseHeadersForCase(
  requestCase,
  bodyBytes,
  overrides = undefined
) {
  const correlation = nativePrPreviewCaseCorrelation(requestCase);
  const syntheticResponse =
    requestCase.expectedType.startsWith('gaming-canary')
    || requestCase.expectedType.startsWith('gaming-query')
    || requestCase.expectedType === 'gaming-source'
    || requestCase.expectedType === 'backstage-storyline-contract'
    || requestCase.expectedType === 'backstage-generation-contract'
    || requestCase.expectedType === 'dispatch-gpt-identifier-contract'
    || requestCase.expectedType === 'status-auth-boundary-contract'
    || requestCase.expectedType === 'heartbeat-ingress-contract'
    || requestCase.expectedType === 'self-heal-approval-contract'
    || requestCase.expectedType === 'generative-model-policy-contract'
    || requestCase.expectedType === 'session-scope-contract'
    || requestCase.chatGptTutorAdmission === 'admitted';
  return {
    'cache-control': 'no-store',
    ...(requestCase.expectedType === 'web-readiness'
      || (requestCase.role === 'web' && requestCase.expectedType === 'head' && requestCase.path === '/readyz') ? {
        [NATIVE_PR_PREVIEW_E2E_CONTRACT.finalOutputIntegrity.proofHeader]:
          NATIVE_PR_PREVIEW_E2E_CONTRACT.finalOutputIntegrity.proofVersion,
        [NATIVE_PR_PREVIEW_E2E_CONTRACT.finalOutputIntegrity.reportHeader]: JSON.stringify({
          proofVersion: NATIVE_PR_PREVIEW_E2E_CONTRACT.finalOutputIntegrity.proofVersion, synthetic: true,
          delivered: NATIVE_PR_PREVIEW_E2E_CONTRACT.finalOutputIntegrity.delivered,
          rejected: NATIVE_PR_PREVIEW_E2E_CONTRACT.finalOutputIntegrity.rejected,
          proseUnchanged: true, listUnchanged: true, prNumber: PR_NUMBER, sourceCommit: COMMIT_SHA,
        }),
      } : {}),
    ...(requestCase.expectedType === 'web-readiness'
      || (requestCase.role === 'web' && requestCase.expectedType === 'head' && requestCase.path === '/readyz')
      || requestCase.expectedType === 'generative-model-policy-contract' ? {
        [NATIVE_PR_PREVIEW_E2E_CONTRACT.generativeModelPolicy.proofHeader]:
          NATIVE_PR_PREVIEW_E2E_CONTRACT.generativeModelPolicy.proofVersion,
      } : {}),
    ...(expectedNativePrPreviewContentType(requestCase) === null ? {} : {
      'content-type': expectedNativePrPreviewContentType(requestCase),
    }),
    ...(requestCase.expectedType === 'web-readiness'
      || (requestCase.role === 'web' && requestCase.expectedType === 'head' && requestCase.path === '/readyz')
      || requestCase.expectedType === 'session-scope-contract' ? {
        [NATIVE_PR_PREVIEW_E2E_CONTRACT.sessionContext.contractProofHeader]:
          NATIVE_PR_PREVIEW_E2E_CONTRACT.sessionContext.contractProofVersion,
      } : {}),
    ...(requestCase.chatGptTutorAdmission === 'admitted' ? {
      [NATIVE_PR_PREVIEW_E2E_CONTRACT.chatGptTutor.proofHeader]:
        NATIVE_PR_PREVIEW_E2E_CONTRACT.chatGptTutor.proofVersion,
      ...(requestCase.fixtureName === 'tools-call' ? {
        [NATIVE_PR_PREVIEW_E2E_CONTRACT.chatGptTutor.honestyProofHeader]:
          NATIVE_PR_PREVIEW_E2E_CONTRACT.chatGptTutor.honestyProofVersion,
        [NATIVE_PR_PREVIEW_E2E_CONTRACT.pluginMigration.proofHeader]:
          NATIVE_PR_PREVIEW_E2E_CONTRACT.pluginMigration.proofVersion,
      } : {}),
      ...(requestCase.fixtureName === 'get' ? { allow: 'POST' } : {}),
    } : {}),
    ...(requestCase.role === 'web'
      ? {
          'content-security-policy':
            "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
          'cross-origin-resource-policy': 'same-origin',
          'permissions-policy': 'camera=(), geolocation=(), microphone=()',
          'referrer-policy': 'no-referrer',
          'strict-transport-security':
            'max-age=31536000; includeSubDomains',
          'x-content-type-options': 'nosniff',
          'x-frame-options': 'DENY',
          'x-request-id': correlation.requestId,
          'x-trace-id': correlation.traceId,
        }
      : {}),
    ...(requestCase.expectedType === 'worker-readiness'
      ? {
          [NATIVE_PR_PREVIEW_E2E_CONTRACT.workerBudgetReadiness.proofHeader]:
            NATIVE_PR_PREVIEW_E2E_CONTRACT.workerBudgetReadiness.proofVersion,
        }
      : {}),
    ...(requestCase.expectedType === 'web-readiness'
      ? {
          [NATIVE_PR_PREVIEW_E2E_CONTRACT.iosDevicePolicy.proofHeader]:
            NATIVE_PR_PREVIEW_E2E_CONTRACT.iosDevicePolicy.proofVersion,
          [NATIVE_PR_PREVIEW_E2E_CONTRACT.dagMetricsRetention.proofHeader]:
            NATIVE_PR_PREVIEW_E2E_CONTRACT.dagMetricsRetention.proofVersion,
          [NATIVE_PR_PREVIEW_E2E_CONTRACT.dagTokenAccounting.proofHeader]:
            NATIVE_PR_PREVIEW_E2E_CONTRACT.dagTokenAccounting.proofVersion,
          [NATIVE_PR_PREVIEW_E2E_CONTRACT.sessionContext.proofHeader]:
            NATIVE_PR_PREVIEW_E2E_CONTRACT.sessionContext.proofVersion,
        }
      : {}),
    ...(requestCase.boundedResponse
      ? { 'x-response-bytes': String(bodyBytes) }
      : {}),
    ...(syntheticResponse
      ? {
          [NATIVE_PR_PREVIEW_E2E_CONTRACT.syntheticResponseHeader.name]:
            NATIVE_PR_PREVIEW_E2E_CONTRACT.syntheticResponseHeader.value,
        }
      : {}),
    ...(requestCase.caseId === 'gaming-query-guide'
      ? {
          [NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming.proofHeader]:
            NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming.proofVersion,
          [NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming.responseProofHeader]:
            NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming.responseProofVersion,
          [NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming.documentProofHeader]:
            NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming.documentProofVersion,
          [NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming.durableRagProofHeader]:
            NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming.durableRagProofVersion,
          [NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming.largeSourceReportHeader]: gamingCaseReportHeader('largeSource'),
          [NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming.liveSourceValidationReportHeader]: gamingCaseReportHeader('liveSourceValidation'),
          [NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming.largeSourceProofHeader]:
            NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming.largeSourceProofVersion,
          [NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming.liveSourceValidationProofHeader]:
            NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming.liveSourceValidationProofVersion,
          [NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming.guideAssistanceProofHeader]:
            NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming.guideAssistanceProofVersion,
          [NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming.progressRecoveryProofHeader]:
            NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming.progressRecoveryProofVersion,
          [NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming.hybridKnowledgeProofHeader]:
            NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming.hybridKnowledgeProofVersion,
          [NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming.editionContextRegressionsProofHeader]:
            NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming.editionContextRegressionsProofVersion,
          [NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming.discoveryRecoveryProtocolProofHeader]:
            NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming.discoveryRecoveryProtocolProofVersion,
          [NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming.discoveryRecoveryEvidenceProofHeader]:
            NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming.discoveryRecoveryEvidenceProofVersion,
          [NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming.clearProofHeader]:
            NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming.clearProofVersion,
          [NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming.sourceAcquisitionProofHeader]:
            NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming.sourceAcquisitionProofVersion,
          [NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming.structuredEvidenceProofHeader]:
            NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming.structuredEvidenceProofVersion,
          [NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming.baseGameScopeProofHeader]:
            NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming.baseGameScopeProofVersion,
          [NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming.currentnessProofHeader]:
            NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming.currentnessProofVersion,
          [NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming.currentnessContinuationProofHeader]:
            NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming.currentnessContinuationProofVersion,
          [NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming.advisoryFreshnessProofHeader]:
            NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming.advisoryFreshnessProofVersion,
          [NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming.generationBudgetProofHeader]:
            NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming.generationBudgetProofVersion,
          [NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming.executionBudgetProofHeader]:
            NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming.executionBudgetProofVersion,
        }
      : {}),
    ...(requestCase.expectedType === 'backstage-generation-contract'
      ? {
          [NATIVE_PR_PREVIEW_E2E_CONTRACT.backstageGeneration.proofHeaders
            .clearPolicyVersion]:
            NATIVE_PR_PREVIEW_E2E_CONTRACT.backstageGeneration
              .clearPolicyVersion,
          ...(requestCase.fixtureName === 'routeBudget'
            ? {
                [NATIVE_PR_PREVIEW_E2E_CONTRACT.backstageGeneration
                  .proofHeaders.queueWaitPolicyVersion]:
                  NATIVE_PR_PREVIEW_E2E_CONTRACT.backstageGeneration
                    .queueWaitPolicyProofVersion,
                [NATIVE_PR_PREVIEW_E2E_CONTRACT.backstageGeneration
                  .proofHeaders.trinityReasoningPolicyVersion]:
                  NATIVE_PR_PREVIEW_E2E_CONTRACT.backstageGeneration
                    .trinityReasoningPolicyProofVersion,
                [NATIVE_PR_PREVIEW_E2E_CONTRACT.backstageGeneration
                  .proofHeaders.gpt6ReasoningPolicyVersion]:
                  NATIVE_PR_PREVIEW_E2E_CONTRACT.backstageGeneration
                    .gpt6ReasoningPolicyProofVersion,
              }
            : {}),
          ...(requestCase.fixtureName === 'notionAuthorityRag'
            ? {
                [NATIVE_PR_PREVIEW_E2E_CONTRACT.backstageGeneration
                  .proofHeaders.partitionedAuthorityVersion]:
                  NATIVE_PR_PREVIEW_E2E_CONTRACT.backstageGeneration
                    .partitionedAuthorityProofVersion,
                [NATIVE_PR_PREVIEW_E2E_CONTRACT.backstageGeneration
                  .proofHeaders.partitionCutoverRepairVersion]:
                  NATIVE_PR_PREVIEW_E2E_CONTRACT.backstageGeneration
                    .partitionCutoverRepairProofVersion,
                [NATIVE_PR_PREVIEW_E2E_CONTRACT.backstageGeneration
                  .proofHeaders.notionReadDiagnosticsVersion]:
                  NATIVE_PR_PREVIEW_E2E_CONTRACT.backstageGeneration
                    .notionReadDiagnosticsProofVersion,
                [NATIVE_PR_PREVIEW_E2E_CONTRACT.backstageGeneration
                  .proofHeaders.notionDatabaseAuthorityVersion]:
                  NATIVE_PR_PREVIEW_E2E_CONTRACT.backstageGeneration
                    .notionDatabaseAuthorityProofVersion,
                [NATIVE_PR_PREVIEW_E2E_CONTRACT.backstageGeneration
                  .proofHeaders.notionParentCompatibilityVersion]:
                  NATIVE_PR_PREVIEW_E2E_CONTRACT.backstageGeneration
                    .notionParentCompatibilityProofVersion,
              }
            : {}),
          ...(requestCase.fixtureName === 'partitionFailureTelemetry'
            ? {
                [NATIVE_PR_PREVIEW_E2E_CONTRACT.backstageGeneration
                  .proofHeaders.partitionFailureTelemetryVersion]:
                  NATIVE_PR_PREVIEW_E2E_CONTRACT.backstageGeneration
                    .partitionFailureTelemetryProofVersion,
              }
            : {}),
          ...(requestCase.fixtureName === 'managedAsyncContinuation'
            ? {
                [NATIVE_PR_PREVIEW_E2E_CONTRACT.backstageGeneration
                  .proofHeaders.managedAsyncContinuationVersion]:
                  NATIVE_PR_PREVIEW_E2E_CONTRACT.backstageGeneration
                    .managedAsyncContinuationProofVersion,
              }
            : {}),
          ...(requestCase.fixtureName === 'protectedFailureNoFallback'
            ? {
                [NATIVE_PR_PREVIEW_E2E_CONTRACT.backstageGeneration
                  .proofHeaders.protectedFailureNoFallbackVersion]:
                  NATIVE_PR_PREVIEW_E2E_CONTRACT.backstageGeneration
                    .protectedFailureNoFallbackProofVersion,
              }
            : {}),
          ...(requestCase.fixtureName === 'gptClientIdentity'
            ? {
                [NATIVE_PR_PREVIEW_E2E_CONTRACT.backstageGeneration
                  .proofHeaders.gptClientIdentityVersion]:
                  NATIVE_PR_PREVIEW_E2E_CONTRACT.backstageGeneration
                    .gptClientIdentityProofVersion,
              }
            : {}),
          ...(
            requestCase.fixtureName === 'compactRetry'
            || requestCase.fixtureName === 'productionOutputContracts'
            ? {
                [NATIVE_PR_PREVIEW_E2E_CONTRACT.backstageGeneration
                  .proofHeaders.outputCapacityPresentationVersion]:
                  NATIVE_PR_PREVIEW_E2E_CONTRACT.backstageGeneration
                    .outputCapacityPresentationProofVersion,
              }
            : {}
          ),
          ...(requestCase.fixtureName === 'outputAdmission'
            ? {
                [NATIVE_PR_PREVIEW_E2E_CONTRACT.backstageGeneration
                  .proofHeaders.outputAdmissionVersion]:
                  NATIVE_PR_PREVIEW_E2E_CONTRACT.backstageGeneration
                    .outputAdmissionProofVersion,
              }
            : {}),
          ...(requestCase.fixtureName === 'notionSyncPhaseA'
            ? {
                [NATIVE_PR_PREVIEW_E2E_CONTRACT.backstageGeneration
                  .proofHeaders.notionSyncPhaseAVersion]:
                  NATIVE_PR_PREVIEW_E2E_CONTRACT.backstageGeneration
                    .notionSyncPhaseAProofVersion,
                [NATIVE_PR_PREVIEW_E2E_CONTRACT.backstageGeneration
                  .proofHeaders.notionWriterCapacityReleaseVersion]:
                  NATIVE_PR_PREVIEW_E2E_CONTRACT.backstageGeneration
                    .notionWriterCapacityReleaseProofVersion,
              }
            : {}),
          ...(requestCase.fixtureName === 'authorityReadiness'
            ? {
                [NATIVE_PR_PREVIEW_E2E_CONTRACT.backstageGeneration
                  .proofHeaders.authorityReadinessVersion]:
                  NATIVE_PR_PREVIEW_E2E_CONTRACT.backstageGeneration
                    .authorityReadinessProofVersion,
              }
            : {}),
        }
      : {}),
    ...(
      requestCase.expectedType === 'gaming-source'
      || requestCase.expectedType === 'dispatch-gpt-identifier-contract'
      || requestCase.expectedType === 'status-auth-boundary-contract'
      || requestCase.expectedType === 'heartbeat-ingress-contract'
      ? { pragma: 'no-cache' }
      : {}
    ),
    ...(requestCase.expectedType === 'dispatch-gpt-identifier-contract'
      ? {
          [NATIVE_PR_PREVIEW_E2E_CONTRACT.dispatchGptIdentifier.proofHeaders
            .actionLength]: String(
            NATIVE_PR_PREVIEW_E2E_CONTRACT.dispatchGptIdentifier.actionLength
          ),
          [NATIVE_PR_PREVIEW_E2E_CONTRACT.dispatchGptIdentifier.proofHeaders
            .gptIdLength]: String(
            requestCase.fixtureName === 'maximumLength'
              ? NATIVE_PR_PREVIEW_E2E_CONTRACT.dispatchGptIdentifier
                  .gptIdLengths.maximum
              : NATIVE_PR_PREVIEW_E2E_CONTRACT.dispatchGptIdentifier
                  .gptIdLengths.oversized
          ),
          [NATIVE_PR_PREVIEW_E2E_CONTRACT.dispatchGptIdentifier.proofHeaders
            .nextCalls]: requestCase.fixtureName === 'maximumLength' ? '1' : '0',
        }
      : {}),
    ...(requestCase.expectedType === 'status-auth-boundary-contract'
      ? {
          [NATIVE_PR_PREVIEW_E2E_CONTRACT.statusAuthBoundary.proofHeaders
            .authBeforeParser]: 'true',
          [NATIVE_PR_PREVIEW_E2E_CONTRACT.statusAuthBoundary.proofHeaders
            .bodyLimitBytes]: String(
            NATIVE_PR_PREVIEW_E2E_CONTRACT.statusAuthBoundary.bodyLimitBytes
          ),
          [NATIVE_PR_PREVIEW_E2E_CONTRACT.statusAuthBoundary.proofHeaders
            .downstreamCalls]: '1',
        }
      : {}),
    ...(requestCase.expectedType === 'heartbeat-ingress-contract'
      ? {
          [NATIVE_PR_PREVIEW_E2E_CONTRACT.heartbeatIngress.proofHeader]:
            NATIVE_PR_PREVIEW_E2E_CONTRACT.heartbeatIngress.proofVersion,
        }
      : {}),
    ...(overrides ?? {}),
  };
}

function buildMockFetch(
  requestPlan,
  override = undefined,
  expectedResponseOptions = undefined,
  responseHeaderOverrides = undefined
) {
  let requestIndex = 0;
  let monotonicTimeMs = 0;
  const calls = [];
  const fetchImpl = async (url, init) => {
    const requestCase = requestPlan[requestIndex];
    assert.ok(requestCase);
    requestIndex += 1;
    calls.push({ url, init });
    assert.equal(init.redirect, 'error');
    assert.equal(init.headers.authorization,
      ['web-chatgpt-tutor-authorization-denied', 'web-heartbeat-ingress-authorization-denied'].includes(requestCase.caseId)
        ? 'Bearer mock-preview-invalid-credential' : undefined);
    assert.equal(init.headers.cookie,
      requestCase.caseId === 'web-chatgpt-tutor-cookie-denied'
        ? 'synthetic_preview=invalid' : undefined);
    assert.equal(init.headers['x-arcanos-job-read-token'], undefined);
    if (requestCase.role === 'web') {
      assert.deepEqual(
        {
          requestId: init.headers['x-request-id'],
          traceId: init.headers['x-trace-id'],
        },
        nativePrPreviewCaseCorrelation(requestCase)
      );
    }

    const overriddenResponse = override?.(requestCase, requestIndex);
    if (overriddenResponse) {
      return overriddenResponse;
    }
    if (requestCase.caseId === 'research-workflow-cancellation-drain') {
      monotonicTimeMs += 325;
    }
    if (requestCase.caseId === 'backstage-generation-route-budget') {
      monotonicTimeMs += 13_250;
    }
    const body = responseBodyForCase(requestCase, expectedResponseOptions);
    const bodyBytes = Buffer.byteLength(body ?? '');
    const headers = responseHeadersForCase(
      requestCase,
      bodyBytes,
      responseHeaderOverrides?.(requestCase)
    );
    const outputReportHeader = NATIVE_PR_PREVIEW_E2E_CONTRACT.finalOutputIntegrity.reportHeader;
    if (headers[outputReportHeader] && expectedResponseOptions?.commitSha) {
      const report = JSON.parse(headers[outputReportHeader]);
      report.sourceCommit = expectedResponseOptions.commitSha;
      report.prNumber = expectedResponseOptions.prNumber ?? PR_NUMBER;
      headers[outputReportHeader] = JSON.stringify(report);
    }
    if (requestCase.caseId === 'gaming-query-guide' && expectedResponseOptions?.commitSha) {
      for (const prefix of ['largeSource', 'liveSourceValidation']) {
        const header = NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming[`${prefix}ReportHeader`];
        const report = JSON.parse(headers[header]);
        report.sourceCommit = expectedResponseOptions.commitSha;
        report.prNumber = expectedResponseOptions.prNumber ?? PR_NUMBER;
        headers[header] = JSON.stringify(report);
      }
    }
    const response = new Response(body, {
      headers,
      status: requestCase.expectedStatus,
    });
    Object.defineProperty(response, 'url', { value: url });
    return response;
  };
  return {
    calls,
    fetchImpl,
    monotonicNow: () => monotonicTimeMs,
    get requestCount() {
      return requestIndex;
    },
  };
}

test('validates an exact native PR target without network access by default', async () => {
  let networkAttempted = false;
  const result = await runNativePrPreviewE2e({
    args: validArguments(),
    fetchImpl: async () => {
      networkAttempted = true;
      throw new Error('network must remain disabled');
    },
    expectedBackstageBookerOpenApiDocument:
      EXPECTED_BACKSTAGE_BOOKER_OPENAPI_DOCUMENT,
    localGitState: LOCAL_GIT_STATE,
  });

  assert.equal(networkAttempted, false);
  assert.equal(result.executed, false);
  assert.equal(Object.hasOwn(result, 'assertionInventory'), false);
  assert.equal(result.networkAttempted, false);
  assert.equal(result.summary.status, 'PASS');
  assert.equal(result.limits.requestTimeoutMs, 5_000);
  assert.equal(result.limits.effectivePerCaseMaxRequestTimeoutMs, 20_000);
  assert.equal(
    result.summary.plannedRequests,
    buildNativePrPreviewRequestPlan().length
  );
});

test('only the full synthetic guide gets ten seconds by default, within the remaining run budget', async t => {
  const plan = buildNativePrPreviewRequestPlan();
  const guideIndex = plan.findIndex(item => item.caseId === 'gaming-query-guide');
  assert.ok(guideIndex > 0);
  const timeouts = [];
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  t.mock.method(AbortSignal, 'timeout', ms => {
    timeouts.push(ms);
    return timeout(ms);
  });
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  for (const mode of ['default', 'explicit', 'limited']) {
    timeouts.length = 0;
    const mock = buildMockFetch(plan, (_item, index) => {
      if (mode === 'limited' && index === guideIndex) now += 57_000;
    });
    const result = await runNativePrPreviewE2e({
      args: validArguments('--execute', '--allow-network',
        ...(mode === 'explicit' ? ['--request-timeout-ms', '3000'] : [])),
      localGitState: LOCAL_GIT_STATE,
      expectedBackstageBookerOpenApiDocument: EXPECTED_BACKSTAGE_BOOKER_OPENAPI_DOCUMENT,
      fetchImpl: mock.fetchImpl,
      monotonicNow: mock.monotonicNow,
    });
    assert.equal(result.limits.totalTimeoutMs, 60_000);
    assert.equal(result.summary.checksPassed, 173);
    assert.deepEqual(timeouts, plan.map((item, index) => {
      if (mode === 'limited' && index >= guideIndex) return 3_000;
      if (item.caseId === 'gaming-query-guide' && mode !== 'explicit') return 10_000;
      return item.requestTimeoutMs ?? (mode === 'explicit' ? 3_000 : 5_000);
    }));
  }
});

test('stacked draft scope executes Gaming and passive denials without the external Notion canary', async () => {
  const full = buildNativePrPreviewRequestPlan();
  const plan = buildStackedDraftGamingRequestPlan();
  assert.ok(plan.some(item => item.caseId === 'gaming-query-guide'));
  assert.ok(plan.some(item => item.caseId === 'gaming-source-ingestion-malformed-unauthorized'));
  assert.ok(plan.some(item => item.caseId === 'worker-gaming-canary-denied'));
  assert.ok(plan.every(item => item.caseId.includes('gaming')
    || item.caseId.includes('readiness') || ['/health', '/healthz'].includes(item.path)));
  assert.ok(!plan.some(item => item.caseId.includes('notion')));
  assert.ok(full.some(item => item.caseId === 'backstage-generation-notion-authority-rag'));
  const mock = buildMockFetch(plan);
  const result = await runNativePrPreviewE2e({ args: validArguments('--execute', '--allow-network'),
    requestScope: 'stacked-draft-gaming-synthetic', fetchImpl: mock.fetchImpl,
    localGitState: LOCAL_GIT_STATE, expectedBackstageBookerOpenApiDocument: EXPECTED_BACKSTAGE_BOOKER_OPENAPI_DOCUMENT,
    monotonicNow: mock.monotonicNow });
  assert.equal(result.kind, 'stacked_draft_gaming_synthetic_e2e');
  assert.equal(result.summary.requestsMade, plan.length);
  assert.equal(result.summary.code, 'STACKED_DRAFT_GAMING_SYNTHETIC_E2E_PASS');
  assert.equal(result.limits.requestTimeoutMs, 5000);
  assert.equal(result.limits.effectivePerCaseMaxRequestTimeoutMs, 5000);
});

test('stacked scope preserves rejection assertions and rejects arbitrary scope overrides', async () => {
  const plan = buildStackedDraftGamingRequestPlan();
  const mock = buildMockFetch(plan, item => item.caseId === 'gaming-source-ingestion-unauthorized'
    ? new Response('{}', { status: 200 }) : undefined);
  await assert.rejects(runNativePrPreviewE2e({ args: validArguments('--execute', '--allow-network'),
    requestScope: 'stacked-draft-gaming-synthetic', fetchImpl: mock.fetchImpl,
    localGitState: LOCAL_GIT_STATE, expectedBackstageBookerOpenApiDocument: EXPECTED_BACKSTAGE_BOOKER_OPENAPI_DOCUMENT }),
  error => error instanceof NativePrPreviewE2eError);
  await assert.rejects(runNativePrPreviewE2e({ requestScope: 'skip-security' }),
    error => error.code === 'NATIVE_PR_PREVIEW_REQUEST_SCOPE_INVALID');
});

function assertReviewedGamingRuntimeContract(contract) {
  const baselineDigest = '27ef182ef3f57518254fbd8e77b29920e47ab220e5d9ef45268aed0289b2940b';
  const frozenDigest = '64217670250f3a06368f66df58d6c808db2df434d4964ea9a7e13b1beeec147a';
  const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
  const baseline = { ...contract };
  const proofKeys = ['scopedSecurityProofHeader', 'scopedSecurityProofVersion'];
  const includesScopedProof = proofKeys.some(key => Object.hasOwn(contract, key));
  if (includesScopedProof) {
    assert.equal(contract.scopedSecurityProofHeader, GAMING_SCOPED_PREVIEW_SECURITY_PROOF.header);
    assert.equal(contract.scopedSecurityProofVersion, GAMING_SCOPED_PREVIEW_SECURITY_PROOF.version);
    for (const key of proofKeys) delete baseline[key];
  }
  // Protected-main's original fields remain exact in both reviewed states.
  // Frozen PR1558 adds only its paired security proof after executing that fixture.
  assert.equal(digest(baseline), baselineDigest);
  assert.equal(digest(contract), includesScopedProof ? frozenDigest : baselineDigest);
}

test('accepts only the exact protected-main or frozen Gaming contract with the independent scoped proof', () => {
  // Protected main 0e7a8e607e3f2f3359dc86eabcf611d8dd3fe6b2 and frozen
  // Gaming 1c1e7d0f4c8f4e62fd7117e28efd0d8d7c415262 are separate reviewed states.
  assertReviewedGamingRuntimeContract(NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming);
  assert.deepEqual(GAMING_SCOPED_PREVIEW_SECURITY_PROOF, {
    header: 'x-arcanos-preview-gaming-scoped-security-version', version: 'gaming-scoped-security/v1',
  });
  assert.ok(Object.isFrozen(GAMING_SCOPED_PREVIEW_SECURITY_PROOF));
});

test('Gaming contract compatibility preserves both exact states and rejects partial proofs or unrelated drift', () => {
  const baseline = { ...NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming };
  delete baseline.scopedSecurityProofHeader;
  delete baseline.scopedSecurityProofVersion;
  const frozen = {
    scopedSecurityProofHeader: GAMING_SCOPED_PREVIEW_SECURITY_PROOF.header,
    scopedSecurityProofVersion: GAMING_SCOPED_PREVIEW_SECURITY_PROOF.version,
    ...baseline,
  };
  assert.doesNotThrow(() => assertReviewedGamingRuntimeContract(baseline));
  assert.doesNotThrow(() => assertReviewedGamingRuntimeContract(frozen));
  for (const mutation of [
    { ...baseline, scopedSecurityProofHeader: GAMING_SCOPED_PREVIEW_SECURITY_PROOF.header },
    { ...baseline, scopedSecurityProofVersion: GAMING_SCOPED_PREVIEW_SECURITY_PROOF.version },
    { ...frozen, scopedSecurityProofHeader: 'x-unreviewed-security-proof' },
    { ...frozen, scopedSecurityProofVersion: 'gaming-scoped-security/v2' },
    { ...baseline, unexpectedProofHeader: 'x-unreviewed-security-proof' },
    { ...frozen, unexpectedProofHeader: 'x-unreviewed-security-proof' },
    { ...baseline, canaryPath: '/unreviewed-gaming-canary' },
    { ...frozen, canaryPath: '/unreviewed-gaming-canary' },
  ]) {
    assert.throws(() => assertReviewedGamingRuntimeContract(mutation), assert.AssertionError);
  }
});

test('Gaming scope is a closed Gaming and shared-security plan with no Notion selector', () => {
  const plan = buildGamingScopedPreviewRequestPlan();
  const full = buildNativePrPreviewRequestPlan();
  assert.equal(createHash('sha256').update(JSON.stringify(full)).digest('hex'),
    'e9c3a2c7953541598877f282ca0ff378ff4cb360db7ba5f382b00902caea22ed');
  assert.equal(plan.length, 63);
  assert.ok(Object.isFrozen(plan));
  assert.deepEqual(new Set(plan.map(item => item.caseId)),
    new Set(GAMING_SCOPED_PREVIEW_REQUIRED_NATIVE_CASE_IDS));
  assert.ok(full.filter(item => item.caseId.includes('gaming'))
    .every(item => plan.some(selected => selected.caseId === item.caseId)));
  assert.ok(plan.some(item => item.caseId === 'mcp-body-cap-effective-limits'));
  assert.ok(plan.some(item => item.caseId === 'status-auth-before-parser'));
  assert.ok(plan.every(item => !/notion|backstage|research|tutor/iu.test(JSON.stringify(item))));
  assert.ok(full.some(item => item.caseId === 'backstage-generation-notion-authority-rag'
    && item.fixtureName === 'notionAuthorityRag'));
  for (const altered of [plan.slice(1), [...plan, full.find(item => item.fixtureName === 'notionAuthorityRag')],
    plan.map(item => item.caseId === 'gaming-source-ingestion-unsafe'
      ? { ...item, expectedStatus: 200 } : item)]) {
    assert.throws(() => assertGamingScopedPreviewRequestPlan(altered),
      error => error.code === 'NATIVE_PR_PREVIEW_GAMING_REQUIRED_ASSERTIONS_MISSING');
  }
});

test('Gaming scope reports executed and intentionally skipped assertions with zero external verifier requests', async () => {
  const plan = buildGamingScopedPreviewRequestPlan();
  const mock = buildMockFetch(plan, undefined, undefined, item => item.caseId === 'gaming-query-guide'
    ? { [GAMING_SCOPED_PREVIEW_SECURITY_PROOF.header]:
      GAMING_SCOPED_PREVIEW_SECURITY_PROOF.version } : {});
  const outbound = [];
  const result = await runNativePrPreviewE2e({ args: validArguments('--execute', '--allow-network'),
    requestScope: GAMING_SCOPED_PREVIEW_SCOPE, localGitState: LOCAL_GIT_STATE,
    fetchImpl: async (url, init) => {
      const host = new URL(url).hostname;
      outbound.push(host);
      assert.ok([new URL(WEB_BASE_URL).hostname, new URL(WORKER_BASE_URL).hostname].includes(host));
      assert.notEqual(host, 'api.notion.com');
      return mock.fetchImpl(url, init);
    } });
  assert.equal(result.kind, 'native_pr_gaming_scoped_preview_e2e');
  assert.equal(result.target.sourceTreeSha, LOCAL_GIT_STATE.sourceTreeSha);
  assert.equal(result.summary.requestsMade, 63);
  assert.deepEqual(result.assertionInventory.executedCaseIds, plan.map(item => item.caseId));
  assert.deepEqual(result.assertionInventory.plannedCaseIds, plan.map(item => item.caseId));
  assert.ok(result.assertionInventory.skippedCaseIds.includes('backstage-generation-notion-authority-rag'));
  assert.equal(result.assertionInventory.skippedCaseIds.length, 110);
  assert.equal(outbound.length, 63);
  assert.equal(result.limits.requestTimeoutMs, 5_000);
  assert.equal(result.limits.totalTimeoutMs, 60_000);
  assert.equal(result.checks.find(item => item.caseId === 'gaming-query-guide').gamingScopedSecurityVerified, true);
  const dry = await runNativePrPreviewE2e({ args: validArguments(), requestScope: GAMING_SCOPED_PREVIEW_SCOPE,
    localGitState: LOCAL_GIT_STATE, fetchImpl: () => { throw new Error('Dry-run network forbidden'); } });
  assert.equal(dry.executed, false);
  assert.deepEqual(dry.assertionInventory.executedCaseIds, []);
  assert.deepEqual(dry.assertionInventory.plannedCaseIds, result.assertionInventory.plannedCaseIds);
  assert.equal(dry.assertionInventory.skippedCaseIds.length, 110);
});

test('Gaming failures and missing final security proof fail closed without a candidate CLI scope override', async () => {
  const plan = buildGamingScopedPreviewRequestPlan();
  for (const failCase of ['gaming-canary-success', 'gaming-source-ingestion-unsafe', 'status-auth-before-parser']) {
    const mock = buildMockFetch(plan, item => {
      if (item.caseId !== failCase) return undefined;
      const response = new Response('{}', { status: 500 });
      Object.defineProperty(response, 'url', { value: (item.role === 'web' ? WEB_BASE_URL : WORKER_BASE_URL) + item.path });
      return response;
    },
      undefined, item => item.caseId === 'gaming-query-guide'
        ? { [GAMING_SCOPED_PREVIEW_SECURITY_PROOF.header]:
          GAMING_SCOPED_PREVIEW_SECURITY_PROOF.version } : {});
    await assert.rejects(runNativePrPreviewE2e({ args: validArguments('--execute', '--allow-network'),
      requestScope: GAMING_SCOPED_PREVIEW_SCOPE, localGitState: LOCAL_GIT_STATE, fetchImpl: mock.fetchImpl }),
    error => error.code === 'NATIVE_PR_PREVIEW_HTTP_STATUS_MISMATCH' && error.caseId === failCase);
  }
  const missingProof = buildMockFetch(plan);
  await assert.rejects(runNativePrPreviewE2e({ args: validArguments('--execute', '--allow-network'),
    requestScope: GAMING_SCOPED_PREVIEW_SCOPE, localGitState: LOCAL_GIT_STATE, fetchImpl: missingProof.fetchImpl }),
  error => error.code === 'NATIVE_PR_PREVIEW_GAMING_SCOPED_SECURITY_PROOF_INVALID'
    && error.caseId === 'gaming-query-guide');
  for (const [caseId, proof] of [['gaming-query-guide', 'gaming-scoped-security/v0'],
    ['gaming-canary-success', GAMING_SCOPED_PREVIEW_SECURITY_PROOF.version]]) {
    const corruptProof = buildMockFetch(plan, undefined, undefined, item => item.caseId === caseId
      ? { [GAMING_SCOPED_PREVIEW_SECURITY_PROOF.header]: proof } : {});
    await assert.rejects(runNativePrPreviewE2e({ args: validArguments('--execute', '--allow-network'),
      requestScope: GAMING_SCOPED_PREVIEW_SCOPE, localGitState: LOCAL_GIT_STATE, fetchImpl: corruptProof.fetchImpl }),
    error => error.code === 'NATIVE_PR_PREVIEW_GAMING_SCOPED_SECURITY_PROOF_INVALID' && error.caseId === caseId);
  }
  assert.throws(() => parseNativePrPreviewE2eArguments(validArguments('--request-scope', GAMING_SCOPED_PREVIEW_SCOPE),
    { localGitState: LOCAL_GIT_STATE }), error => error.code === 'NATIVE_PR_PREVIEW_ARGUMENT_INVALID');
});

test('Gaming scope requires an exact source-tree identity while ordinary scopes retain their existing evidence shape', async () => {
  for (const sourceTreeSha of [undefined, 'not-a-tree', 'b'.repeat(39)]) {
    await assert.rejects(runNativePrPreviewE2e({ args: validArguments(), requestScope: GAMING_SCOPED_PREVIEW_SCOPE,
      localGitState: { ...LOCAL_GIT_STATE, sourceTreeSha } }),
    error => error.code === 'NATIVE_PR_PREVIEW_SOURCE_TREE_UNVERIFIED');
  }
  await assert.rejects(runNativePrPreviewE2e({ args: validArguments(), requestScope: GAMING_SCOPED_PREVIEW_SCOPE,
    localGitState: { ...LOCAL_GIT_STATE, head: 'b'.repeat(40) } }),
  error => error.code === 'NATIVE_PR_PREVIEW_LOCAL_HEAD_MISMATCH');
  assert.equal(Object.hasOwn(parseNativePrPreviewE2eArguments(validArguments(),
    { localGitState: LOCAL_GIT_STATE }), 'sourceTreeSha'), false);
});

test('requires paired execution and network opt-ins', () => {
  assert.throws(
    () => parseNativePrPreviewE2eArguments(
      validArguments('--execute'),
      { localGitState: LOCAL_GIT_STATE }
    ),
    (error) =>
      error instanceof NativePrPreviewE2eError
      && error.code === 'NATIVE_PR_PREVIEW_NETWORK_OPT_IN_INCOMPLETE'
  );
  assert.throws(
    () => parseNativePrPreviewE2eArguments(
      validArguments('--allow-network'),
      { localGitState: LOCAL_GIT_STATE }
    ),
    (error) =>
      error instanceof NativePrPreviewE2eError
      && error.code === 'NATIVE_PR_PREVIEW_NETWORK_OPT_IN_INCOMPLETE'
  );
});

test('rejects commit drift and non-preview or credential-bearing origins', () => {
  assert.throws(
    () => parseNativePrPreviewE2eArguments(
      validArguments(),
      {
        localGitState: {
          ...LOCAL_GIT_STATE,
          head: 'b'.repeat(40),
        },
      }
    ),
    (error) =>
      error instanceof NativePrPreviewE2eError
      && error.code === 'NATIVE_PR_PREVIEW_LOCAL_HEAD_MISMATCH'
  );

  const invalidOriginArguments = validArguments();
  invalidOriginArguments[
    invalidOriginArguments.indexOf('--web-base-url') + 1
  ] = 'https://user:secret@arcanos-production.up.railway.app';
  assert.throws(
    () => parseNativePrPreviewE2eArguments(
      invalidOriginArguments,
      { localGitState: LOCAL_GIT_STATE }
    ),
    (error) =>
      error instanceof NativePrPreviewE2eError
      && error.code === 'NATIVE_PR_PREVIEW_WEB_ORIGIN_INVALID'
  );
});

test('rejects dirty worktrees and non-canonical repositories', () => {
  assert.throws(
    () => parseNativePrPreviewE2eArguments(
      validArguments(),
      {
        localGitState: {
          ...LOCAL_GIT_STATE,
          clean: false,
        },
      }
    ),
    (error) =>
      error instanceof NativePrPreviewE2eError
      && error.code === 'NATIVE_PR_PREVIEW_LOCAL_WORKTREE_DIRTY'
  );
  assert.throws(
    () => parseNativePrPreviewE2eArguments(
      validArguments(),
      {
        localGitState: {
          ...LOCAL_GIT_STATE,
          repository: 'example/not-arcanos',
        },
      }
    ),
    (error) =>
      error instanceof NativePrPreviewE2eError
      && error.code === 'NATIVE_PR_PREVIEW_LOCAL_REPOSITORY_MISMATCH'
  );
});

test('reads exact candidate Git evidence without executing candidate files', async () => {
  const repositoryRoot = mkdtempSync(path.join(tmpdir(), 'arcanos-preview-evidence-'));
  const runGit = (...args) => {
    const result = spawnSync('git', args, {
      cwd: repositoryRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  try {
    runGit('init');
    runGit('config', 'user.email', 'preview-evidence@example.invalid');
    runGit('config', 'user.name', 'Preview Evidence');
    const evidenceDocument = structuredClone(
      NATIVE_PR_PREVIEW_E2E_CONTRACT.backstageBookerOpenApi.document
    );
    evidenceDocument.info.version = '1.7.0';
    evidenceDocument['x-exact-head-evidence'] = 'candidate-only';
    mkdirSync(path.join(repositoryRoot, 'contracts'));
    writeFileSync(
      path.join(
        repositoryRoot,
        'contracts',
        'backstage_booker.openapi.v1.json'
      ),
      JSON.stringify(evidenceDocument)
    );
    writeFileSync(path.join(repositoryRoot, 'candidate.txt'), 'candidate evidence\n');
    runGit('add', 'candidate.txt', 'contracts/backstage_booker.openapi.v1.json');
    runGit('commit', '-m', 'candidate evidence');
    runGit('remote', 'add', 'origin', 'https://github.com/pbjustin/Arcanos.git');
    const head = runGit('rev-parse', 'HEAD').toLowerCase();

    assert.deepEqual(readLocalGitState(repositoryRoot, repositoryRoot), {
      clean: true,
      head,
      repository: 'pbjustin/Arcanos',
    });
    const evidenceArguments = validArguments('--git-evidence-root', repositoryRoot);
    evidenceArguments[evidenceArguments.indexOf('--commit-sha') + 1] = head;
    const parsed = parseNativePrPreviewE2eArguments(evidenceArguments);
    assert.equal(parsed.commitSha, head);
    const gamingParsed = parseNativePrPreviewE2eArguments(evidenceArguments, { includeSourceTree: true });
    assert.equal(gamingParsed.sourceTreeSha, runGit('rev-parse', 'HEAD^{tree}').toLowerCase());
    assert.deepEqual(
      readExpectedBackstageBookerOpenApiDocument(repositoryRoot, head),
      evidenceDocument
    );
    const liveEvidenceArguments = validArguments(
      '--git-evidence-root',
      repositoryRoot,
      '--execute',
      '--allow-network'
    );
    liveEvidenceArguments[
      liveEvidenceArguments.indexOf('--commit-sha') + 1
    ] = head;
    const requestPlan = buildNativePrPreviewRequestPlan();
    const exactHeadMock = buildMockFetch(
      requestPlan,
      (requestCase) => {
        if (requestCase.caseId !== 'web-backstage-booker-openapi') {
          return undefined;
        }
        const body = JSON.stringify(evidenceDocument);
        const response = new Response(body, {
          headers: responseHeadersForCase(
            requestCase,
            Buffer.byteLength(body)
          ),
          status: requestCase.expectedStatus,
        });
        Object.defineProperty(response, 'url', {
          value: `${WEB_BASE_URL}${requestCase.path}`,
        });
        return response;
      },
      { commitSha: head },
      (requestCase) => {
        const contract = NATIVE_PR_PREVIEW_E2E_CONTRACT.backstageGeneration;
        if (requestCase.fixtureName === 'routeBudget') {
          return {
            [contract.proofHeaders.queueWaitPolicyVersion]:
              'backstage-booker-queue-wait-policy/v2',
          };
        }
        if (requestCase.fixtureName === 'managedAsyncContinuation') {
          return {
            [contract.proofHeaders.managedAsyncContinuationVersion]:
              'backstage-booker-managed-async-continuation/v2',
          };
        }
        return undefined;
      }
    );
    const exactHeadResult = await runNativePrPreviewE2e({
      args: liveEvidenceArguments,
      fetchImpl: exactHeadMock.fetchImpl,
      monotonicNow: exactHeadMock.monotonicNow,
    });
    assert.equal(
      exactHeadResult.checks.find(({ caseId }) =>
        caseId === 'web-backstage-booker-openapi'
      )?.backstageBookerOpenApiVerified,
      true
    );
    assert.equal(
      exactHeadResult.checks.find(({ caseId }) =>
        caseId === 'backstage-generation-route-budget'
      )?.queueWaitPolicyVerified,
      true
    );
    assert.equal(
      exactHeadResult.checks.find(({ caseId }) =>
        caseId === 'backstage-generation-managed-async-continuation'
      )?.managedAsyncContinuationVerified,
      true
    );

    const trustedCopyDocument = structuredClone(
      NATIVE_PR_PREVIEW_E2E_CONTRACT.backstageBookerOpenApi.document
    );
    trustedCopyDocument.info.version = evidenceDocument.info.version;
    const trustedCopyMock = buildMockFetch(requestPlan, (requestCase) => {
      if (requestCase.caseId !== 'web-backstage-booker-openapi') {
        return undefined;
      }
      const body = JSON.stringify(trustedCopyDocument);
      const response = new Response(body, {
        headers: responseHeadersForCase(
          requestCase,
          Buffer.byteLength(body)
        ),
        status: requestCase.expectedStatus,
      });
      Object.defineProperty(response, 'url', {
        value: `${WEB_BASE_URL}${requestCase.path}`,
      });
      return response;
    }, { commitSha: head });
    await assert.rejects(
      runNativePrPreviewE2e({
        args: liveEvidenceArguments,
        fetchImpl: trustedCopyMock.fetchImpl,
        monotonicNow: trustedCopyMock.monotonicNow,
      }),
      (error) =>
        error instanceof NativePrPreviewE2eError
        && error.code === 'NATIVE_PR_PREVIEW_BODY_MISMATCH'
        && error.caseId === 'web-backstage-booker-openapi'
    );
    assert.throws(
      () => readLocalGitState(repositoryRoot, path.dirname(repositoryRoot)),
      (error) => error instanceof NativePrPreviewE2eError
        && error.code === 'NATIVE_PR_PREVIEW_LOCAL_REPOSITORY_ROOT_MISMATCH'
    );
    writeFileSync(path.join(repositoryRoot, 'candidate.txt'), 'dirty evidence\n');
    assert.throws(
      () => readLocalGitState(repositoryRoot, repositoryRoot),
      (error) => error instanceof NativePrPreviewE2eError
        && error.code === 'NATIVE_PR_PREVIEW_LOCAL_WORKTREE_DIRTY'
    );
  } finally {
    rmSync(repositoryRoot, { recursive: true, force: true });
  }
});

test('rejects malformed or unsupported exact-head Backstage Booker versions', async () => {
  const invalidVersionCases = [
    ['missing', (document) => delete document.info.version],
    ['malformed', (document) => { document.info.version = '1.7'; }],
    ['unsupported major', (document) => { document.info.version = '2.0.0'; }],
  ];

  for (const [name, mutate] of invalidVersionCases) {
    const expectedDocument = structuredClone(
      NATIVE_PR_PREVIEW_E2E_CONTRACT.backstageBookerOpenApi.document
    );
    mutate(expectedDocument);
    const requestPlan = buildNativePrPreviewRequestPlan();
    const mock = buildMockFetch(requestPlan, undefined, {
      expectedBackstageBookerOpenApiDocument: expectedDocument,
    });

    await assert.rejects(
      runNativePrPreviewE2e({
        args: validArguments('--execute', '--allow-network'),
        expectedBackstageBookerOpenApiDocument: expectedDocument,
        fetchImpl: mock.fetchImpl,
        localGitState: LOCAL_GIT_STATE,
        monotonicNow: mock.monotonicNow,
      }),
      (error) =>
        error instanceof NativePrPreviewE2eError
        && error.code === 'NATIVE_PR_PREVIEW_BACKSTAGE_BOOKER_OPENAPI_INVALID'
        && error.caseId === 'web-backstage-booker-openapi',
      name
    );
  }
});

test('adds only the sealed heartbeat selector and scoped denials', () => {
  const contract = NATIVE_PR_PREVIEW_E2E_CONTRACT.heartbeatIngress;
  const cases = buildNativePrPreviewRequestPlan().filter(({ caseId }) =>
    caseId.includes('heartbeat-ingress')
  );
  assert.equal(cases.length, 6);
  assert.deepEqual(cases.map(({ caseId, expectedStatus, expectedType, role }) => ({
    caseId, expectedStatus, expectedType, role,
  })), [
    { caseId: 'heartbeat-ingress-auth-parser-quota', expectedStatus: 200,
      expectedType: 'heartbeat-ingress-contract', role: 'web' },
    { caseId: 'web-heartbeat-ingress-query-denied', expectedStatus: 404,
      expectedType: 'not-found', role: 'web' },
    { caseId: 'web-heartbeat-ingress-authorization-denied', expectedStatus: 404,
      expectedType: 'not-found', role: 'web' },
    { caseId: 'web-heartbeat-ingress-invalid-selector-denied', expectedStatus: 400,
      expectedType: 'heartbeat-ingress-invalid', role: 'web' },
    { caseId: 'web-heartbeat-ingress-extra-field-denied', expectedStatus: 400,
      expectedType: 'heartbeat-ingress-invalid', role: 'web' },
    { caseId: 'worker-heartbeat-ingress-denied', expectedStatus: 404,
      expectedType: 'not-found', role: 'worker' },
  ]);
  assert.deepEqual(cases[0].body, { fixture: contract.fixtures.authParserQuota });
  assert.equal(cases[0].simulatedAuth, true);
  assert(cases.every(({ pathTemplate }) => pathTemplate === contract.path));
  assert(cases.every(({ path }) => path.startsWith(contract.path)));
  assert.equal(contract.bodyLimitBytes, 4096);
  assert.equal(contract.maxRequests, 60);
  assert.equal(contract.proofVersion, 'heartbeat-http-boundary/v1');
});

test('requires exact heartbeat proof and forbids success markers on denials', async () => {
  const plan = buildNativePrPreviewRequestPlan();
  const contract = NATIVE_PR_PREVIEW_E2E_CONTRACT.heartbeatIngress;
  const cases = [
    ['heartbeat-ingress-auth-parser-quota', headers => { delete headers[contract.proofHeader]; }],
    ['heartbeat-ingress-auth-parser-quota', headers => { headers[contract.proofHeader] = 'heartbeat-http-boundary/drifted'; }],
    ['web-heartbeat-ingress-invalid-selector-denied', headers => { headers[contract.proofHeader] = contract.proofVersion; }],
    ['web-heartbeat-ingress-extra-field-denied', headers => {
      headers[NATIVE_PR_PREVIEW_E2E_CONTRACT.syntheticResponseHeader.name] =
        NATIVE_PR_PREVIEW_E2E_CONTRACT.syntheticResponseHeader.value;
    }],
    ['worker-heartbeat-ingress-denied', headers => { headers[contract.proofHeader] = contract.proofVersion; }],
    ['heartbeat-ingress-auth-parser-quota', headers => { headers['x-response-truncated'] = 'true'; }],
  ];
  for (const [caseId, mutate] of cases) {
    const mock = buildMockFetch(plan, requestCase => {
      if (requestCase.caseId !== caseId) return undefined;
      const body = responseBodyForCase(requestCase);
      const headers = responseHeadersForCase(requestCase, Buffer.byteLength(body));
      mutate(headers);
      const response = new Response(body, { status: requestCase.expectedStatus, headers });
      Object.defineProperty(response, 'url', {
        value: `${requestCase.role === 'worker' ? WORKER_BASE_URL : WEB_BASE_URL}${requestCase.path}`,
      });
      return response;
    });
    await assert.rejects(runNativePrPreviewE2e({
      args: validArguments('--execute', '--allow-network'),
      expectedBackstageBookerOpenApiDocument: EXPECTED_BACKSTAGE_BOOKER_OPENAPI_DOCUMENT,
      fetchImpl: mock.fetchImpl, localGitState: LOCAL_GIT_STATE,
      monotonicNow: mock.monotonicNow,
    }), error => error instanceof NativePrPreviewE2eError
      && error.code === 'NATIVE_PR_PREVIEW_HEARTBEAT_INGRESS_PROOF_INVALID'
      && error.caseId === caseId);
  }
});

test('rejects heartbeat component counter or effect-boundary drift', async () => {
  const plan = buildNativePrPreviewRequestPlan();
  const mutations = [
    body => { body.heartbeatIngress.cases[0].bodyBytesRead = 1; },
    body => { body.heartbeatIngress.quota.maxRequests = 61; },
    body => { body.heartbeatIngress.quota.limitedBodyBytesRead = 1; },
    body => { body.heartbeatIngress.syntheticAuthentication = false; },
    body => { body.confirmationAttempted = true; },
    body => { body.filesystemBoundaryReached = true; },
    body => { body.loggerSinkExecuted = true; },
    body => { body.normalRouteExecuted = true; },
    body => { body.identity.sourceCommit = 'b'.repeat(40); },
  ];
  for (const mutate of mutations) {
    const mock = buildMockFetch(plan, requestCase => {
      if (requestCase.expectedType !== 'heartbeat-ingress-contract') return undefined;
      const payload = expectedNativePrPreviewResponseBody(requestCase, {
        prNumber: PR_NUMBER, commitSha: COMMIT_SHA,
      });
      mutate(payload);
      const body = JSON.stringify(payload);
      const response = new Response(body, {
        status: 200, headers: responseHeadersForCase(requestCase, Buffer.byteLength(body)),
      });
      Object.defineProperty(response, 'url', { value: `${WEB_BASE_URL}${requestCase.path}` });
      return response;
    });
    await assert.rejects(runNativePrPreviewE2e({
      args: validArguments('--execute', '--allow-network'),
      expectedBackstageBookerOpenApiDocument: EXPECTED_BACKSTAGE_BOOKER_OPENAPI_DOCUMENT,
      fetchImpl: mock.fetchImpl, localGitState: LOCAL_GIT_STATE,
      monotonicNow: mock.monotonicNow,
    }), error => error instanceof NativePrPreviewE2eError
      && error.code === 'NATIVE_PR_PREVIEW_BODY_MISMATCH'
      && error.caseId === 'heartbeat-ingress-auth-parser-quota');
  }
});

test('enforces the heartbeat response ceiling for success and selector failures', async () => {
  const plan = buildNativePrPreviewRequestPlan();
  const contract = NATIVE_PR_PREVIEW_E2E_CONTRACT.heartbeatIngress;
  for (const caseId of [
    'heartbeat-ingress-auth-parser-quota',
    'web-heartbeat-ingress-invalid-selector-denied',
  ]) {
    const mock = buildMockFetch(plan, requestCase => {
      if (requestCase.caseId !== caseId) return undefined;
      const exactBody = responseBodyForCase(requestCase);
      const paddingBytes = contract.maxResponseBytes - Buffer.byteLength(exactBody) + 1;
      assert.ok(paddingBytes > 0);
      const body = `${exactBody}${' '.repeat(paddingBytes)}`;
      const response = new Response(body, {
        status: requestCase.expectedStatus,
        headers: responseHeadersForCase(requestCase, Buffer.byteLength(body)),
      });
      Object.defineProperty(response, 'url', { value: `${WEB_BASE_URL}${requestCase.path}` });
      return response;
    });
    await assert.rejects(runNativePrPreviewE2e({
      args: validArguments('--execute', '--allow-network'),
      expectedBackstageBookerOpenApiDocument: EXPECTED_BACKSTAGE_BOOKER_OPENAPI_DOCUMENT,
      fetchImpl: mock.fetchImpl, localGitState: LOCAL_GIT_STATE,
      monotonicNow: mock.monotonicNow,
    }), error => error instanceof NativePrPreviewE2eError
      && error.code === 'NATIVE_PR_PREVIEW_HEARTBEAT_INGRESS_RESPONSE_TOO_LARGE'
      && error.caseId === caseId);
  }
});

test('executes the bounded synthetic matrix and detects identity stability', async () => {
  const requestPlan = buildNativePrPreviewRequestPlan();
  assert.equal(requestPlan.length, 173);
  assert.equal(
    requestPlan.filter(({ caseId, expectedType }) =>
      expectedType !== 'research-contract'
      && expectedType !== 'backstage-booker-openapi'
      && expectedType !== 'backstage-storyline-contract'
      && expectedType !== 'backstage-generation-contract'
      && expectedType !== 'mcp-body-cap-contract'
      && expectedType !== 'dispatch-gpt-identifier-contract'
      && expectedType !== 'status-auth-boundary-contract'
      && expectedType !== 'self-heal-approval-contract'
      && !caseId.includes('generative-model-policy')
      && !caseId.includes('session-scope')
      && !caseId.includes('heartbeat-ingress')
      && !caseId.includes('chatgpt-tutor')
      && !caseId.startsWith('gaming-')
      && !caseId.startsWith('worker-gaming-')
      && caseId !== 'worker-research-denied'
      && caseId !== 'worker-backstage-storyline-denied'
      && caseId !== 'worker-backstage-generation-denied'
      && caseId !== 'worker-backstage-booker-openapi-denied'
      && caseId !== 'worker-mcp-body-cap-denied'
      && caseId !== 'worker-dispatch-gpt-identifier-denied'
      && caseId !== 'worker-status-auth-boundary-denied'
      && caseId !== 'worker-self-heal-approval-denied'
    ).length,
    50
  );
  assert.deepEqual(
    requestPlan
      .filter(({ caseId }) => caseId.includes('backstage-booker-openapi'))
      .map(({ caseId, expectedStatus, expectedType, role }) => ({
        caseId,
        expectedStatus,
        expectedType,
        role,
      })),
    [
      {
        caseId: 'web-backstage-booker-openapi',
        expectedStatus: 200,
        expectedType: 'backstage-booker-openapi',
        role: 'web',
      },
      {
        caseId: 'worker-backstage-booker-openapi-denied',
        expectedStatus: 404,
        expectedType: 'not-found',
        role: 'worker',
      },
    ]
  );
  assert.equal(
    requestPlan.filter(({ expectedType }) =>
      expectedType === 'dispatch-gpt-identifier-contract'
    ).length,
    2
  );
  assert.equal(
    requestPlan.filter(({ expectedType }) =>
      expectedType === 'status-auth-boundary-contract'
    ).length,
    1
  );
  assert.equal(
    requestPlan.filter(({ expectedType }) =>
      expectedType === 'research-contract'
    ).length,
    11
  );
  assert.equal(
    requestPlan.filter(({ expectedType }) =>
      expectedType === 'backstage-storyline-contract'
    ).length,
    6
  );
  assert.equal(
    requestPlan.filter(({ expectedType }) =>
      expectedType === 'backstage-generation-contract'
    ).length,
    15
  );
  assert.equal(
    requestPlan.filter(({ expectedType }) =>
      expectedType === 'mcp-body-cap-contract'
    ).length,
    1
  );
  assert.equal(
    requestPlan.filter(({ expectedType }) =>
      expectedType === 'self-heal-approval-contract'
    ).length,
    6
  );
  assert.equal(
    requestPlan.filter(({ expectedType }) =>
      expectedType === 'gaming-source'
    ).length,
    28
  );
  assert.equal(
    requestPlan.filter(({ simulatedAuth }) => simulatedAuth === true).length,
    25
  );
  assert.equal(
    requestPlan.filter(({ expectedType, simulatedAuth }) =>
      expectedType === 'gaming-source' && simulatedAuth !== true
    ).length,
    8
  );
  const managedAsyncContinuationCase = requestPlan.find(({ caseId }) =>
    caseId === 'backstage-generation-managed-async-continuation'
  );
  assert.ok(managedAsyncContinuationCase);
  assert.deepEqual(managedAsyncContinuationCase, {
    body: { fixture: 'managed-async-continuation-contract' },
    boundedResponse: true,
    caseId: 'backstage-generation-managed-async-continuation',
    expectedStatus: 200,
    expectedType: 'backstage-generation-contract',
    fixture: 'managed-async-continuation-contract',
    fixtureName: 'managedAsyncContinuation',
    method: 'POST',
    path: '/backstage/generation-contract',
    pathTemplate: '/backstage/generation-contract',
    requestTimeoutMs: 20_000,
    role: 'web',
    simulatedAuth: true,
  });
  const managedAsyncContinuationRequestBody = JSON.stringify(
    managedAsyncContinuationCase.body
  );
  assert.deepEqual(Object.keys(managedAsyncContinuationCase.body), ['fixture']);
  assert.equal(
    /authorization|cookie|credential|secret|session|token/iu.test(
      managedAsyncContinuationRequestBody
    ),
    false
  );
  const protectedFailureNoFallbackCase = requestPlan.find(({ caseId }) =>
    caseId === 'backstage-generation-protected-failure-no-fallback'
  );
  assert.ok(protectedFailureNoFallbackCase);
  assert.deepEqual(protectedFailureNoFallbackCase, {
    body: { fixture: 'protected-failure-no-fallback-contract' },
    boundedResponse: true,
    caseId: 'backstage-generation-protected-failure-no-fallback',
    expectedStatus: 200,
    expectedType: 'backstage-generation-contract',
    fixture: 'protected-failure-no-fallback-contract',
    fixtureName: 'protectedFailureNoFallback',
    method: 'POST',
    path: '/backstage/generation-contract',
    pathTemplate: '/backstage/generation-contract',
    requestTimeoutMs: 20_000,
    role: 'web',
    simulatedAuth: true,
  });
  const protectedFailureNoFallbackRequestBody = JSON.stringify(
    protectedFailureNoFallbackCase.body
  );
  assert.deepEqual(Object.keys(protectedFailureNoFallbackCase.body), ['fixture']);
  assert.equal(
    /authorization|cookie|credential|secret|session|token/iu.test(
      protectedFailureNoFallbackRequestBody
    ),
    false
  );
  const gptClientIdentityCase = requestPlan.find(({ caseId }) =>
    caseId === 'backstage-generation-gpt-client-identity'
  );
  assert.ok(gptClientIdentityCase);
  assert.deepEqual(gptClientIdentityCase, {
    body: { fixture: 'gpt-client-identity-contract' },
    boundedResponse: true,
    caseId: 'backstage-generation-gpt-client-identity',
    expectedStatus: 200,
    expectedType: 'backstage-generation-contract',
    fixture: 'gpt-client-identity-contract',
    fixtureName: 'gptClientIdentity',
    method: 'POST',
    path: '/backstage/generation-contract',
    pathTemplate: '/backstage/generation-contract',
    requestTimeoutMs: 20_000,
    role: 'web',
    simulatedAuth: true,
  });
  assert.deepEqual(Object.keys(gptClientIdentityCase.body), ['fixture']);
  assert.equal(
    /authorization|cookie|credential|secret|session|token/iu.test(
      JSON.stringify(gptClientIdentityCase.body)
    ),
    false
  );
  const unauthenticatedParserBoundaryCases = requestPlan.filter(({ caseId }) =>
    caseId === 'gaming-source-ingestion-malformed-unauthorized'
    || caseId === 'gaming-source-ingestion-oversized-unauthorized'
  );
  assert.equal(unauthenticatedParserBoundaryCases.length, 2);
  assert.equal(
    unauthenticatedParserBoundaryCases[0].rawBody,
    '{"action":'
  );
  assert.equal(
    Buffer.byteLength(unauthenticatedParserBoundaryCases[1].rawBody, 'utf8'),
    16_385
  );
  const simulatedParserCases = requestPlan.filter(({ sourceScenario }) =>
    sourceScenario === 'parser-validation'
  );
  assert.equal(simulatedParserCases.length, 3);
  assert.deepEqual(
    simulatedParserCases.map(({ expectedStatus }) => expectedStatus).sort(),
    [400, 413, 415]
  );
  const sourceOptionsCase = requestPlan.find(({ caseId }) =>
    caseId === 'gaming-source-options-unauthorized'
  );
  assert.ok(sourceOptionsCase);
  assert.equal(sourceOptionsCase.expectedType, 'gaming-source');
  assert.equal(sourceOptionsCase.expectedStatus, 401);
  assert.equal(sourceOptionsCase.forbidCors, true);
  assert.equal(sourceOptionsCase.headers.origin, 'https://example.com');
  assert.equal(
    sourceOptionsCase.headers['access-control-request-method'],
    'POST'
  );
  assert.equal(sourceOptionsCase.simulatedAuth, undefined);
  const sourceValidationCase = requestPlan.find(({ caseId }) =>
    caseId === 'gaming-source-ingestion-validation'
  );
  assert.ok(sourceValidationCase);
  assert.ok(Buffer.byteLength(
    JSON.stringify(sourceValidationCase.body),
    'utf8'
  ) > 4 * 1024);
  assert.equal(
    requestPlan.filter(({ caseId }) =>
      caseId === 'worker-research-denied'
    ).length,
    1
  );
  assert.equal(
    requestPlan.filter(({ caseId }) =>
      caseId === 'worker-backstage-storyline-denied'
    ).length,
    1
  );
  assert.equal(
    requestPlan.filter(({ caseId }) =>
      caseId === 'worker-mcp-body-cap-denied'
    ).length,
    1
  );
  assert.equal(
    requestPlan.filter(({ caseId }) =>
      caseId === 'worker-dispatch-gpt-identifier-denied'
    ).length,
    1
  );
  assert.equal(
    requestPlan.filter(({ caseId }) =>
      caseId === 'worker-status-auth-boundary-denied'
    ).length,
    1
  );
  assert.deepEqual(
    requestPlan.find(({ caseId }) => caseId === 'status-auth-before-parser'),
    {
      body: { fixture: 'auth-before-parser' },
      boundedResponse: true,
      caseId: 'status-auth-before-parser',
      expectedStatus: 200,
      expectedType: 'status-auth-boundary-contract',
      fixture: 'auth-before-parser',
      fixtureName: 'authBeforeParser',
      method: 'POST',
      path: '/status/auth-before-parser-contract',
      pathTemplate: '/status/auth-before-parser-contract',
      role: 'web',
      simulatedAuth: true,
    }
  );
  assert.deepEqual(
    requestPlan.find(({ caseId }) =>
      caseId === 'worker-status-auth-boundary-denied'
    ),
    {
      body: { fixture: 'auth-before-parser' },
      caseId: 'worker-status-auth-boundary-denied',
      expectedStatus: 404,
      expectedType: 'not-found',
      method: 'POST',
      path: '/status/auth-before-parser-contract',
      pathTemplate: '/status/auth-before-parser-contract',
      role: 'worker',
    }
  );
  assert.equal(
    requestPlan.filter(({ caseId }) =>
      caseId === 'worker-self-heal-approval-denied'
    ).length,
    1
  );
  const lifecycleCase = requestPlan.find(({ caseId }) =>
    caseId === 'backstage-storyline-lifecycle-exact'
  );
  const repeatedLifecycleCase = requestPlan.find(({ caseId }) =>
    caseId === 'backstage-storyline-lifecycle-repeat'
  );
  assert.ok(lifecycleCase);
  assert.ok(repeatedLifecycleCase);
  const savedStorylineProjectionCase = requestPlan.find(({ caseId }) =>
    caseId === 'backstage-saved-storyline-projection'
  );
  assert.ok(savedStorylineProjectionCase);
  assert.deepEqual(
    expectedNativePrPreviewResponseBody(savedStorylineProjectionCase, {
      commitSha: COMMIT_SHA,
      prNumber: PR_NUMBER,
    }),
    {
      accepted: true,
      databaseBoundaryReached: false,
      durablePersistenceAttempted: false,
      effectsBoundaryReached: false,
      externalNetworkAttempted: false,
      fixture: 'saved-storyline-projection',
      protectedEffectsEnabled: false,
      providerBoundaryReached: false,
      schemaVersion: 1,
      sqlProjectionExecuted: false,
      universeReadProjection: {
        componentExecuted: true,
        excerptCodePoints: 1_500,
        excerptLimitCodePoints: 1_500,
        leadingWhitespaceCodePoints: 2_500,
        leadingWhitespaceTrimmed: true,
        meaningfulInputCodePoints: 1_501,
        repositoryTransferLimitCodePoints: 1_501,
        storylineExcerpt: 'N'.repeat(1_500),
        truncated: true,
      },
    }
  );
  const cancellationCase = requestPlan.find(({ caseId }) =>
    caseId === 'research-workflow-cancellation-drain'
  );
  assert.ok(cancellationCase);
  assert.deepEqual(
    expectedNativePrPreviewResponseBody(cancellationCase, {
      commitSha: COMMIT_SHA,
      prNumber: PR_NUMBER,
    }),
    expectedResearchCancellationPayload()
  );
  assert.deepEqual(
    expectedNativePrPreviewResponseBody(repeatedLifecycleCase, {
      commitSha: COMMIT_SHA,
      prNumber: PR_NUMBER,
    }),
    expectedNativePrPreviewResponseBody(lifecycleCase, {
      commitSha: COMMIT_SHA,
      prNumber: PR_NUMBER,
    })
  );
  assert.deepEqual(
    expectedNativePrPreviewResponseBody(lifecycleCase, {
      commitSha: COMMIT_SHA,
      prNumber: PR_NUMBER,
    }),
    {
      accepted: true,
      confirmationAttempted: false,
      databaseBoundaryReached: false,
      effectsBoundaryReached: false,
      eligibleForConfirmation: true,
      fixture: 'lifecycle-exact',
      durablePersistenceAttempted: false,
      postValidationBoundaryReached: true,
      protectedEffectsEnabled: false,
      schemaVersion: 1,
      transactionComponentExecuted: true,
      validationCompleted: true,
      validationCode: 'VALID',
      lifecycle: {
        exactBytes: 16_384,
        finalResponseSequences: Array.from(
          { length: 25 },
          (_unused, index) => index + 78
        ),
        firstAcceptedBeatIncluded: true,
        firstAncientBeatRetained: true,
        firstNewestSequence: 101,
        firstOldestSequence: 2,
        firstResponseFirstSequence: 77,
        firstResponseLastSequence: 101,
        freshReadObservedPriorAcceptedBeat: true,
        mutationCount: 2,
        queryPhaseCount: 20,
        responseCount: 25,
        responseLimit: 25,
        retainedCount: 100,
        retentionLimit: 100,
        secondAcceptedBeatIncluded: true,
        secondNewestSequence: 102,
        secondOldestSequence: 3,
        transactionPhaseOrderVerified: true,
      },
    }
  );
  const phaseOneUniverseBindingCase = requestPlan.find(({ caseId }) =>
    caseId === 'backstage-phase-one-universe-binding'
  );
  assert.ok(phaseOneUniverseBindingCase);
  assert.deepEqual(
    expectedNativePrPreviewResponseBody(phaseOneUniverseBindingCase, {
      commitSha: COMMIT_SHA,
      prNumber: PR_NUMBER,
    }),
    {
      accepted: true,
      confirmationAttempted: false,
      databaseBoundaryReached: false,
      effectsBoundaryReached: false,
      eligibleForConfirmation: true,
      fixture: 'phase-one-universe-binding',
      durablePersistenceAttempted: false,
      postValidationBoundaryReached: true,
      protectedEffectsEnabled: false,
      schemaVersion: 1,
      transactionComponentExecuted: true,
      validationCompleted: true,
      validationCode: 'VALID',
      phaseOne: {
        action: 'trackStoryline',
        canonicalRoute: '/gpt/backstage-booker',
        confirmationFingerprintInputUniverseBound: true,
        confirmationTokenIssued: false,
        crossUniverseLeakageObserved: false,
        queryPhaseCount: 20,
        queryUniverseRoutingVerified: true,
        universes: [
          {
            universeId: 'preview-alpha',
            retainedSequences: [1, 101],
          },
          {
            universeId: 'preview-beta',
            retainedSequences: [2, 202],
          },
        ],
      },
    }
  );
  const payloadOverCase = requestPlan.find(({ caseId }) =>
    caseId === 'backstage-storyline-payload-over'
  );
  assert.ok(payloadOverCase);
  assert.deepEqual(
    expectedNativePrPreviewResponseBody(payloadOverCase, {
      commitSha: COMMIT_SHA,
      prNumber: PR_NUMBER,
    }),
    {
      accepted: false,
      confirmationAttempted: false,
      databaseBoundaryReached: false,
      effectsBoundaryReached: false,
      eligibleForConfirmation: false,
      fixture: 'payload-over',
      durablePersistenceAttempted: false,
      postValidationBoundaryReached: false,
      protectedEffectsEnabled: false,
      schemaVersion: 1,
      transactionComponentExecuted: false,
      validationCompleted: true,
      validationCode: 'BACKSTAGE_STORYLINE_INVALID',
    }
  );
  const routeBudgetCase = requestPlan.find(({ caseId }) =>
    caseId === 'backstage-generation-route-budget'
  );
  const hrcRetryCacheCase = requestPlan.find(({ caseId }) =>
    caseId === 'backstage-generation-hrc-retry-cache'
  );
  const reviewCompletionCase = requestPlan.find(({ caseId }) =>
    caseId === 'backstage-generation-review-completion'
  );
  const compactRetryCase = requestPlan.find(({ caseId }) =>
    caseId === 'backstage-generation-compact-retry'
  );
  const productionOutputContractsCase = requestPlan.find(({ caseId }) =>
    caseId === 'backstage-generation-production-output-contracts'
  );
  const outputAdmissionCase = requestPlan.find(({ caseId }) =>
    caseId === 'backstage-generation-output-admission'
  );
  const notionSyncPhaseACase = requestPlan.find(({ caseId }) =>
    caseId === 'backstage-generation-notion-sync-phase-a'
  );
  const authorityReadinessCase = requestPlan.find(({ caseId }) =>
    caseId === 'backstage-generation-authority-readiness'
  );
  const notionAuthorityRagCase = requestPlan.find(({ caseId }) =>
    caseId === 'backstage-generation-notion-authority-rag'
  );
  const partitionFailureTelemetryCase = requestPlan.find(({ caseId }) =>
    caseId === 'backstage-generation-partition-failure-telemetry'
  );
  const continuityQueryCase = requestPlan.find(({ caseId }) =>
    caseId === 'backstage-generation-continuity-query'
  );
  const continuitySubtreeCase = requestPlan.find(({ caseId }) =>
    caseId === 'backstage-generation-continuity-subtree'
  );
  assert.ok(routeBudgetCase);
  assert.ok(hrcRetryCacheCase);
  assert.ok(reviewCompletionCase);
  assert.ok(compactRetryCase);
  assert.ok(productionOutputContractsCase);
  assert.ok(outputAdmissionCase);
  assert.ok(notionSyncPhaseACase);
  assert.ok(authorityReadinessCase);
  assert.ok(notionAuthorityRagCase);
  assert.ok(partitionFailureTelemetryCase);
  assert.ok(continuityQueryCase);
  assert.ok(continuitySubtreeCase);
  assert.equal(routeBudgetCase.requestTimeoutMs, 20_000);
  assert.deepEqual(
    expectedNativePrPreviewResponseBody(routeBudgetCase, {
      commitSha: COMMIT_SHA,
      prNumber: PR_NUMBER,
    }),
    {
      accepted: true,
      cacheBoundaryReached: false,
      canonicalRouteRecognized: true,
      databaseBoundaryReached: false,
      effectsBoundaryReached: false,
      externalNetworkAttempted: false,
      fixture: 'route-budget-provider-delay',
      generationStageTimeoutMs: 40_000,
      genericRouteBoundaryMs: 6_000,
      protectedEffectsEnabled: false,
      providerBoundaryReached: false,
      routeTimeoutMs: 60_000,
      schemaVersion: 1,
      syntheticProviderCompleted: true,
      syntheticProviderDelayMs: 13_250,
      trinityRunOptions: {
        answerMode: 'direct',
        modelStageTimeoutMs: 40_000,
        strictUserVisibleOutput: true,
      },
    }
  );
  assert.deepEqual(
    expectedNativePrPreviewResponseBody(hrcRetryCacheCase, {
      commitSha: COMMIT_SHA,
      prNumber: PR_NUMBER,
    }),
    {
      accepted: true,
      cacheBoundaryReached: true,
      cacheWrites: 1,
      databaseBoundaryReached: false,
      effectsBoundaryReached: false,
      evaluationCalls: 2,
      externalNetworkAttempted: false,
      fixture: 'hrc-timeout-retry-cache',
      first: {
        cacheable: false,
        verdict: 'Synthetic HRC timeout fallback',
      },
      hrcEvaluationTimeoutMs: 10_000,
      protectedEffectsEnabled: false,
      providerBoundaryReached: false,
      schemaVersion: 1,
      second: {
        cacheable: true,
        verdict: 'Synthetic HRC retry succeeded',
      },
      syntheticTimeoutMs: 25,
      thirdServedFromCache: true,
    }
  );
  const reviewCompletionPayload = expectedNativePrPreviewResponseBody(
    reviewCompletionCase,
    { commitSha: COMMIT_SHA, prNumber: PR_NUMBER }
  );
  assert.deepEqual(reviewCompletionPayload.classification, {
    astralQuotedDirectiveParity: true,
    balancedPostQuoteRebookOrdinary: true,
    balancedQuotedDirectiveIgnored: true,
    explicitRebookDirectiveOrdinary: true,
    fullReviewBounded: true,
    mixedCreativeOrdinary: true,
    namedEventReviewsBounded: true,
    narrowAnalysisOrdinary: true,
    narrowNamedEventReviewsOrdinary: true,
    politeReviewBounded: true,
    quotedContractionsIgnored: true,
    stateFieldsIgnored: true,
    unmatchedQuoteRebookOrdinary: true,
  });
  assert.deepEqual(reviewCompletionPayload.contracts, {
    authoritativeSixBulletOverride: true,
    backstageCaveatReview: true,
    backstageCollapsedCaveatReview: true,
    backstageInitialsReview: true,
    backstageMarkdownReview: true,
    backstageSingleInitialReview: true,
    quotedContractionWorkBound: true,
    reviewStyleInstruction: true,
    reviewTokenLimit: true,
    trinityCollapsedDirectAnswer: true,
    trinityDirectAnswer: true,
  });
  assert.equal(
    reviewCompletionPayload.normalization.authoritativeReviewBulletCount,
    6
  );
  assert.equal(reviewCompletionPayload.normalization.numberedBulletCount, 6);
  assert.equal(reviewCompletionPayload.normalization.quoteLookaheadScans, 4);
  assert.equal(reviewCompletionPayload.normalization.quotedContractionCount, 256);
  assert.match(
    reviewCompletionPayload.normalization.caveatReview,
    /^1\. I can't verify current external state here without live access\. Overall verdict:/u
  );
  assert.equal(
    reviewCompletionPayload.normalization.initialsReview,
    '1. J. J. Dillon backed A.J. Styles after the U.S. title match. His decision clarified the feud.'
  );
  assert.equal(
    reviewCompletionPayload.normalization.singleInitialReview,
    '1. Bret J. Hart won cleanly. His follow-up promo advanced the feud.'
  );
  assert.match(
    reviewCompletionPayload.normalization.collapsedCaveatReview,
    /^1\. I can't verify current external state here without live access\.\n2\. Match results:/u
  );
  assert.equal(reviewCompletionPayload.policy.authoritativeBulletCount, 6);
  assert.equal(reviewCompletionPayload.policy.namedEventTokenLimit, 1_600);
  assert.equal(reviewCompletionPayload.policy.tokenLimit, 1_600);
  assert.match(
    reviewCompletionPayload.policy.responseStyleInstruction,
    /^Return exactly 6 top-level numbered bullets:/u
  );
  const compactRetryPayload = expectedNativePrPreviewResponseBody(
    compactRetryCase,
    { commitSha: COMMIT_SHA, prNumber: PR_NUMBER }
  );
  assert.deepEqual(compactRetryPayload.compactRetry.contracts, {
    atMostOverflowRejected: true,
    atMostWithinBoundAccepted: true,
    exactRetryAccepted: true,
    firstPartialDiscarded: true,
    malformedShapeRejected: true,
    noThirdAttempt: true,
    nonLengthFailureNotRetried: true,
    overCountRejected: true,
    retryMarkerOnlyOnSecondCall: true,
    sameRequestStateReused: true,
    secondLengthCollapsed: true,
    underCountRejected: true,
    validNumberedParagraphCount: true,
    wordOverflowRejected: true,
  });
  assert.equal(
    compactRetryPayload.compactRetry.productionSharedCoordinator,
    true
  );
  assert.equal(
    compactRetryPayload.compactRetry.productionSharedValidator,
    true
  );
  assert.equal(compactRetryPayload.compactRetry.syntheticAttemptCount, 2);
  const productionOutputContractsPayload =
    expectedNativePrPreviewResponseBody(productionOutputContractsCase, {
      commitSha: COMMIT_SHA,
      prNumber: PR_NUMBER,
    });
  assert.deepEqual(productionOutputContractsPayload.outputContracts.contracts, {
    atMostPresentationPreserved: true,
    completeCardHierarchyPreserved: true,
    exactPresentationPreserved: true,
    productionCapacitySelected: true,
  });
  assert.deepEqual(
    productionOutputContractsPayload.outputContracts.scenarios.exactCompact,
    {
      budgetClass: 'queued_extended',
      budgetReason: 'queued_structured_generation',
      capacityFormat: 'structured_booking',
      completeBookingContainerComponentCount: false,
      directAnswerMode: true,
      enforceParsedItemContract: true,
      explicitCompactOutputRequest: false,
      itemCount: 2,
      itemPolicyMode: 'exact',
      recoveryInstructionVerified: true,
      recoveryMode: 'compact',
      requestedOutputShapeInstructionBound: true,
      responseFormat: 'compact_direct',
      tokenCap: 6_000,
      tokenLimit: 6_000,
    }
  );
  assert.deepEqual(
    productionOutputContractsPayload.outputContracts.scenarios.completeCard,
    {
      budgetClass: 'queued_extended',
      budgetReason: 'queued_structured_generation',
      capacityFormat: 'structured_booking',
      completeBookingContainerComponentCount: true,
      directAnswerMode: true,
      enforceParsedItemContract: false,
      explicitCompactOutputRequest: false,
      itemCount: null,
      itemPolicyMode: 'preserve',
      recoveryInstructionVerified: true,
      recoveryMode: 'structured',
      requestedOutputShapeInstructionBound: false,
      responseFormat: 'structured_booking',
      tokenCap: 6_000,
      tokenLimit: 6_000,
    }
  );
  const outputAdmissionPayload = expectedNativePrPreviewResponseBody(
    outputAdmissionCase,
    { commitSha: COMMIT_SHA, prNumber: PR_NUMBER }
  );
  assert.deepEqual(outputAdmissionPayload.outputAdmission.contracts, {
    alternativeClassificationVerified: true,
    malformedFirstSuccessRejected: true,
    noFirstSuccessRetry: true,
    validFirstSuccessAccepted: true,
  });
  assert.equal(
    outputAdmissionPayload.outputAdmission.alternativeCases.length,
    8
  );
  assert.deepEqual(
    outputAdmissionPayload.outputAdmission.firstSuccess.supersession,
    {
      allCauseFreeIncomplete: true,
      allOutputContained: true,
      allRejected: true,
      caseCount: 3,
      syntheticAttemptCounts: [1, 1, 1],
      syntheticRetryCalls: [0, 0, 0],
    }
  );
  const notionSyncPhaseAPayload = expectedNativePrPreviewResponseBody(
    notionSyncPhaseACase,
    { commitSha: COMMIT_SHA, prNumber: PR_NUMBER }
  );
  assert.deepEqual(
    notionSyncPhaseAPayload.notionSyncPhaseA.capacity.cases,
    [
      { chunkCount: 2_048, readable: true, writable: true },
      { chunkCount: 2_117, readable: true, writable: false },
      { chunkCount: 4_096, readable: true, writable: false },
      { chunkCount: 4_097, readable: false, writable: false },
    ]
  );
  assert.deepEqual(notionSyncPhaseAPayload.notionSyncPhaseA.leaseFence, {
    acquireCalls: 1,
    alreadyAbortedAcquireCalls: 0,
    nullReleaseCalls: 0,
    outwardAbortName: 'AbortError',
    releaseCalls: 1,
    releaseCallsBeforeLateSettlement: 0,
    released: [
      {
        universeId: 'native-preview-notion-phase-a',
        holderId: 'native-preview-holder',
        leaseToken: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaad',
      },
    ],
  });
  const authorityReadinessPayload = expectedNativePrPreviewResponseBody(
    authorityReadinessCase,
    { commitSha: COMMIT_SHA, prNumber: PR_NUMBER }
  );
  assert.deepEqual(
    authorityReadinessPayload.authorityReadiness.checkpoints,
    [
      {
        name: 'booting',
        logicalTimeMs: 0,
        processReady: false,
        syncInProgress: false,
        authorityStatus: 'unavailable',
        snapshotStatus: 'unavailable',
        protectedGenerationAdmissible: false,
        protectedFailureCode: 'BACKSTAGE_NOTION_INDEX_UNAVAILABLE',
      },
      {
        name: 'process_ready',
        logicalTimeMs: 5_000,
        processReady: true,
        syncInProgress: true,
        authorityStatus: 'syncing',
        snapshotStatus: 'unavailable',
        protectedGenerationAdmissible: false,
        protectedFailureCode: 'BACKSTAGE_NOTION_INDEX_UNAVAILABLE',
      },
      {
        name: 'healthcheck_window',
        logicalTimeMs: 300_000,
        processReady: true,
        syncInProgress: true,
        authorityStatus: 'syncing',
        snapshotStatus: 'unavailable',
        protectedGenerationAdmissible: false,
        protectedFailureCode: 'BACKSTAGE_NOTION_INDEX_UNAVAILABLE',
      },
      {
        name: 'activated',
        logicalTimeMs: 360_001,
        processReady: true,
        syncInProgress: false,
        authorityStatus: 'current_complete',
        snapshotStatus: 'current_complete',
        protectedGenerationAdmissible: true,
        protectedFailureCode: null,
      },
    ]
  );
  assert.deepEqual(authorityReadinessPayload.authorityReadiness.contracts, {
    boundedStartupBeforeRailwayWindow: true,
    currentCompleteOnlyForProtectedGeneration: true,
    healthcheckWindowDoesNotAwaitSync: true,
    noRestartRequired: true,
    protectedFailureCodeStable: true,
    snapshotStatusReducerExecuted: true,
    staleSnapshotNotOfficial: true,
    syncExceedsRailwayWindow: true,
    virtualTimeOnly: true,
  });
  assert.equal(authorityReadinessPayload.realTimerWaited, false);
  assert.equal(authorityReadinessPayload.sensitiveMetadataAbsent, true);
  assert.deepEqual(
    expectedNativePrPreviewResponseBody(notionAuthorityRagCase, {
      commitSha: COMMIT_SHA,
      prNumber: PR_NUMBER,
    }),
    {
      accepted: true,
      cacheBoundaryReached: false,
      databaseBoundaryReached: false,
      effectsBoundaryReached: false,
      externalNetworkAttempted: true,
      fixture: 'notion-authority-rag-contract',
      notionAuthority: {
        citationProvenanceVerified: true,
        deterministicContentFixture: true,
        instructionBoundaryPreserved: true,
        liveCredentialUsed: false,
        liveNotionApiReached: true,
        liveNotionAuthenticationRejected: true,
        markdownRequests: 1,
        metadataRequests: 1,
        mutationActionsRecognized: 6,
        productionSharedPageCore: true,
        productionSharedPromptCore: true,
        sanitizationApplied: true,
      },
      protectedEffectsEnabled: false,
      providerBoundaryReached: false,
      rag: {
        category: 'kayfabe',
        chunkCount: 1,
        citationCount: 1,
        promptTruncated: false,
      },
      schemaVersion: 1,
    }
  );
  const partitionFailureTelemetryPayload =
    expectedNativePrPreviewResponseBody(partitionFailureTelemetryCase, {
      commitSha: COMMIT_SHA,
      prNumber: PR_NUMBER,
    });
  assert.equal(
    partitionFailureTelemetryPayload.failureTelemetry
      .maximum.failedShardCount,
    512
  );
  assert.equal(
    partitionFailureTelemetryPayload.failureTelemetry
      .maximum.uniqueIdentityCount,
    512
  );
  assert.equal(
    partitionFailureTelemetryPayload.failureTelemetry.loggerSinkExecuted,
    false
  );
  assert.equal(
    JSON.stringify(partitionFailureTelemetryPayload).includes(
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1'
    ),
    false
  );
  assert.deepEqual(
    expectedNativePrPreviewResponseBody(continuityQueryCase, {
      commitSha: COMMIT_SHA,
      prNumber: PR_NUMBER,
    }),
    {
      accepted: true,
      actionPolicy: {
        canonicalRouteRecognized: true,
        publicReadOnlyAction: true,
        queryContinuityRecognized: true,
        tokenLimit: 900,
        trinityRunOptionsBound: true,
      },
      cacheBoundaryReached: false,
      continuity: {
        compactRetryBound: true,
        cursorPreflight: {
          completeScopeAccepted: true,
          malformedRejected: true,
          wrongModeRejected: true,
        },
        exhaustiveCoverageInstruction: true,
        instructionBoundaryPreserved: true,
        publicResponse: {
          answer: "1. Rhea Ripley holds the Women's World Championship on Raw.",
          authority: 'notion',
          coverage: {
            exhaustive: false,
            hasMore: false,
            omittedChunks: 0,
            promptTruncated: false,
            scopeChunks: 1,
            selectedChunks: 1,
            status: 'sampled',
          },
          resolvedScope: {
            pagePath: ['WWE Universe Mode', 'Monday Night Raw'],
            pageTitle: 'Monday Night Raw',
            sectionPath: ['Championships', "Women's World Championship"],
          },
          sources: [
            {
              category: 'kayfabe',
              contentHash:
                '9ac466a759d89a5d1db68cb463399d363a17195ab54efe7e04b14aed39df1b91',
              headingPath: ['Championships', "Women's World Championship"],
              pagePath: ['WWE Universe Mode', 'Monday Night Raw'],
              pageTitle: 'Monday Night Raw',
              sourceId:
                '0907207c11757e22e61b23a2d600ecb5813564e6de792700c8629f0cf51a9456',
            },
          ],
          universeId: 'native-preview-continuity-query',
        },
        sampledCoverageInstruction: true,
        sourceProjectionVerified: true,
        syntheticAnswerNormalized: true,
      },
      databaseBoundaryReached: false,
      effectsBoundaryReached: false,
      externalNetworkAttempted: false,
      fixture: 'continuity-query-contract',
      protectedEffectsEnabled: false,
      providerBoundaryReached: false,
      rag: {
        category: 'kayfabe',
        chunkCount: 1,
        citationCount: 1,
        promptTruncated: false,
        sanitizationApplied: true,
        sourcePageChunkCount: 2,
      },
      schemaVersion: 1,
    }
  );
  const continuitySubtreePayload = expectedNativePrPreviewResponseBody(
    continuitySubtreeCase,
    { commitSha: COMMIT_SHA, prNumber: PR_NUMBER }
  );
  assert.deepEqual(continuitySubtreePayload.continuity.contracts, {
    completeScopeAllFixtureSourcesObserved: true,
    incompleteSubtreeCoverageRejected: true,
    pageCoverageTotalsTruthful: true,
    scopeSourcePathsBound: true,
    subtreeFieldsCoupled: true,
    subtreePageCoveragePromptBound: true,
  });
  assert.equal(
    continuitySubtreePayload.continuity.cursorCodecBoundaryReached,
    false
  );
  assert.deepEqual(
    continuitySubtreePayload.continuity.cursorPreflight,
    {
      completeScopeShapeAccepted: true,
      malformedRejected: true,
      wrongModeRejected: true,
    }
  );
  assert.deepEqual(
    continuitySubtreePayload.continuity.publicResponse.resolvedScope,
    {
      pageTitle: 'Monday Night Raw',
      pagePath: ['WWE Universe Mode', 'Brands', 'Monday Night Raw'],
      scopeKind: 'subtree',
    }
  );
  assert.deepEqual(
    continuitySubtreePayload.continuity.completeScopeProjections.first.coverage,
    {
      status: 'sampled',
      scopeChunks: 3,
      selectedChunks: 2,
      omittedChunks: 1,
      promptTruncated: false,
      exhaustive: false,
      hasMore: true,
      nextCursor:
        'eyJ2IjozLCJmaXh0dXJlIjoic2VhbGVkLXN1YnRyZWUtcHJldmlldyJ9',
      scopePages: 3,
      selectedPages: 2,
      omittedPages: 1,
    }
  );
  assert.deepEqual(
    continuitySubtreePayload.continuity.completeScopeProjections.final.coverage,
    {
      status: 'sampled',
      scopeChunks: 3,
      selectedChunks: 1,
      omittedChunks: 2,
      promptTruncated: false,
      exhaustive: false,
      hasMore: false,
      scopePages: 3,
      selectedPages: 1,
      omittedPages: 2,
    }
  );
  assert.equal(
    continuitySubtreePayload.continuity.completeScopeProjections.first.sourceIds
      .length,
    2
  );
  assert.equal(
    continuitySubtreePayload.continuity.completeScopeProjections.final.sourceIds
      .length,
    1
  );
  const mcpBodyCapCase = requestPlan.find(({ caseId }) =>
    caseId === 'mcp-body-cap-effective-limits'
  );
  assert.ok(mcpBodyCapCase);
  const mcpBodyCapPayload = expectedNativePrPreviewResponseBody(
    mcpBodyCapCase,
    { commitSha: COMMIT_SHA, prNumber: PR_NUMBER }
  );
  assert.equal(mcpBodyCapPayload.bodyCap.componentExecuted, true);
  assert.equal(mcpBodyCapPayload.bodyCap.caseCount, 6);
  assert.deepEqual(
    mcpBodyCapPayload.bodyCap.cases.map((entry) => ({
      accepted: entry.accepted,
      bodyBytes: entry.bodyBytes,
      effectiveLimitBytes: entry.effectiveLimitBytes,
      name: entry.name,
      statusCode: entry.statusCode,
    })),
    [
      {
        accepted: true,
        bodyBytes: 1_048_576,
        effectiveLimitBytes: 1_048_576,
        name: 'hard-maximum-exact',
        statusCode: 200,
      },
      {
        accepted: false,
        bodyBytes: 1_048_577,
        effectiveLimitBytes: 1_048_576,
        name: 'hard-maximum-over',
        statusCode: 413,
      },
      {
        accepted: true,
        bodyBytes: 524_288,
        effectiveLimitBytes: 524_288,
        name: 'mcp-configured-exact',
        statusCode: 200,
      },
      {
        accepted: false,
        bodyBytes: 524_289,
        effectiveLimitBytes: 524_288,
        name: 'mcp-configured-over',
        statusCode: 413,
      },
      {
        accepted: true,
        bodyBytes: 262_144,
        effectiveLimitBytes: 262_144,
        name: 'global-json-exact',
        statusCode: 200,
      },
      {
        accepted: false,
        bodyBytes: 262_145,
        effectiveLimitBytes: 262_144,
        name: 'global-json-over',
        statusCode: 413,
      },
    ]
  );
  const statusAuthBoundaryCase = requestPlan.find(({ caseId }) =>
    caseId === 'status-auth-before-parser'
  );
  assert.ok(statusAuthBoundaryCase);
  const statusAuthBoundaryPayload = expectedNativePrPreviewResponseBody(
    statusAuthBoundaryCase,
    { commitSha: COMMIT_SHA, prNumber: PR_NUMBER }
  );
  assert.deepEqual(statusAuthBoundaryPayload, {
    accepted: true,
    confirmationAttempted: false,
    databaseBoundaryReached: false,
    durablePersistenceAttempted: false,
    effectsBoundaryReached: false,
    filesystemBoundaryReached: false,
    fixture: 'auth-before-parser',
    identity: {
      prNumber: PR_NUMBER,
      sourceCommit: COMMIT_SHA,
    },
    memoryBoundaryReached: false,
    networkBoundaryReached: false,
    protectedEffectsEnabled: false,
    providerBoundaryReached: false,
    schemaVersion: 1,
    statusAuthBoundary: {
      authBeforeParser: true,
      bodyLimitBytes: 65_536,
      callerBodyControlsProbe: false,
      caseCount: 6,
      cases: [
        {
          bodyBytes: 65_537,
          bodyBytesRead: 0,
          boundaryNextCalls: 0,
          cacheControl: 'no-store',
          downstreamCalls: 0,
          errorCode: 'CONTROL_PLANE_AUTH_UNAVAILABLE',
          name: 'auth-unavailable-over',
          parsedPaddingLength: null,
          parserCalls: 0,
          parserNextCalls: 0,
          pragma: 'no-cache',
          statusCode: 503,
        },
        {
          bodyBytes: 65_537,
          bodyBytesRead: 0,
          boundaryNextCalls: 0,
          cacheControl: 'no-store',
          downstreamCalls: 0,
          errorCode: 'CONTROL_PLANE_AUTH_REQUIRED',
          name: 'missing-auth-over',
          parsedPaddingLength: null,
          parserCalls: 0,
          parserNextCalls: 0,
          pragma: 'no-cache',
          statusCode: 401,
        },
        {
          bodyBytes: 65_537,
          bodyBytesRead: 0,
          boundaryNextCalls: 0,
          cacheControl: 'no-store',
          downstreamCalls: 0,
          errorCode: 'CONTROL_PLANE_AUTH_REQUIRED',
          name: 'invalid-auth-over',
          parsedPaddingLength: null,
          parserCalls: 0,
          parserNextCalls: 0,
          pragma: 'no-cache',
          statusCode: 401,
        },
        {
          bodyBytes: 65_537,
          bodyBytesRead: 0,
          boundaryNextCalls: 0,
          cacheControl: 'no-store',
          downstreamCalls: 0,
          errorCode: 'CONTROL_PLANE_SCOPE_DENIED',
          name: 'read-scope-over',
          parsedPaddingLength: null,
          parserCalls: 0,
          parserNextCalls: 0,
          pragma: 'no-cache',
          statusCode: 403,
        },
        {
          bodyBytes: 65_536,
          bodyBytesRead: 65_536,
          boundaryNextCalls: 1,
          cacheControl: 'no-store',
          downstreamCalls: 1,
          errorCode: null,
          name: 'mcp-scope-exact',
          parsedPaddingLength: 65_522,
          parserCalls: 1,
          parserNextCalls: 1,
          pragma: 'no-cache',
          statusCode: 204,
        },
        {
          bodyBytes: 65_537,
          bodyBytesRead: 65_537,
          boundaryNextCalls: 1,
          cacheControl: 'no-store',
          downstreamCalls: 0,
          errorCode: 'SYSTEM_STATE_REQUEST_INVALID',
          name: 'mcp-scope-over',
          parsedPaddingLength: null,
          parserCalls: 1,
          parserNextCalls: 0,
          pragma: 'no-cache',
          statusCode: 413,
        },
      ],
      componentExecuted: true,
      downstreamCalls: 1,
      requiredScope: 'mcp:invoke',
      serverOwnedBodies: true,
    },
  });
  const selfHealApprovalCases = requestPlan.filter(({ expectedType }) =>
    expectedType === 'self-heal-approval-contract'
  );
  assert.equal(selfHealApprovalCases.length, 6);
  const selfHealApprovalPayloads = new Map(
    selfHealApprovalCases.map(requestCase => [
      requestCase.fixtureName,
      expectedNativePrPreviewResponseBody(requestCase, {
        commitSha: COMMIT_SHA,
        prNumber: PR_NUMBER,
      }),
    ])
  );
  assert.equal(
    selfHealApprovalPayloads.get('deniedOutcomes').policy
      .allReactiveEffectsDenied,
    true
  );
  assert.equal(
    selfHealApprovalPayloads.get('validCompleted').policy
      .confirmedPredictiveExecution,
    true
  );
  assert.equal(
    selfHealApprovalPayloads.get('incoherentCompleted').policy
      .allCompletedStatesRejected,
    true
  );
  assert.equal(
    selfHealApprovalPayloads.get('disabledLegacy').policy
      .legacyReactivePolicyPreserved,
    true
  );
  assert.equal(
    selfHealApprovalPayloads.get('manualIndependence').policy
      .manualAuthorityIndependent,
    true
  );
  assert.equal(
    selfHealApprovalPayloads.get('productionDebugDenial').policy
      .productionDebugDenied,
    true
  );
  const mock = buildMockFetch(
    requestPlan,
    undefined,
    undefined,
    (requestCase) => {
      const contract = NATIVE_PR_PREVIEW_E2E_CONTRACT.backstageGeneration;
      if (requestCase.fixtureName === 'routeBudget') {
        return {
          [contract.proofHeaders.queueWaitPolicyVersion]:
            'backstage-booker-queue-wait-policy/v1',
        };
      }
      if (requestCase.fixtureName === 'managedAsyncContinuation') {
        return {
          [contract.proofHeaders.managedAsyncContinuationVersion]:
            'backstage-booker-managed-async-continuation/v1',
        };
      }
      return undefined;
    }
  );

  const result = await runNativePrPreviewE2e({
    args: validArguments('--execute', '--allow-network'),
    expectedBackstageBookerOpenApiDocument:
      EXPECTED_BACKSTAGE_BOOKER_OPENAPI_DOCUMENT,
    fetchImpl: mock.fetchImpl,
    localGitState: LOCAL_GIT_STATE,
    monotonicNow: mock.monotonicNow,
  });

  assert.equal(result.executed, true);
  assert.equal(result.networkAttempted, true);
  assert.equal(result.summary.status, 'PASS');
  assert.equal(result.summary.requestsMade, 173);
  assert.equal(result.summary.simulatedAuthRequests, 25);
  assert.equal(result.checks.length, 173);
  assert.equal(
    result.checks.filter(({ simulatedAuth }) => simulatedAuth).length,
    25
  );
  assert.equal(mock.requestCount, 173);
  assert.equal(result.limits.maxRequests, 173);
  assert.deepEqual(result.checks.filter(check => check.finalOutputIntegrityVerified).map(check => check.caseId),
    ['web-readiness-initial', 'web-readiness-head', 'web-readiness-final']);
  assert.deepEqual(result.checks.filter(check => check.generativeModelPolicyVerified)
    .map(check => check.caseId), ['web-readiness-initial', 'web-generative-model-policy',
      'web-readiness-head', 'web-readiness-final']);
  assert.equal(result.checks.find(check => check.caseId === 'worker-generative-model-policy-denied').httpStatus, 404);
  assert.equal(result.checks.filter(check => check.chatGptTutorMockVerified).length, 10);
  const migrationChecks = result.checks.filter(check => check.pluginMigrationPackageCoreVerified);
  assert.equal(migrationChecks.length, 1);
  assert.equal(migrationChecks[0].caseId, 'web-chatgpt-tutor-tools-call');
  assert.equal(migrationChecks[0].pluginMigrationPackageCoreProofVersion,
    'plugin-migration-package-core/v1');
  for (const caseId of ['web-readiness-initial', 'web-readiness-final']) {
    assert.equal(result.checks.find(check => check.caseId === caseId)?.iosDevicePolicyVerified, true);
    assert.equal(result.checks.find(check => check.caseId === caseId)?.dagMetricsRetentionVerified, true);
    assert.equal(result.checks.find(check => check.caseId === caseId)?.dagMetricsRetentionProofVersion,
      'dag-metrics-retention/v1');
    assert.equal(result.checks.find(check => check.caseId === caseId)?.dagTokenAccountingVerified, true);
    assert.equal(result.checks.find(check => check.caseId === caseId)?.dagTokenAccountingProofVersion,
      'dag-token-accounting/v1');
    assert.equal(result.checks.find(check => check.caseId === caseId)?.sessionContextVerified, true);
    assert.equal(result.checks.find(check => check.caseId === caseId)?.sessionContextProofVersion,
      'session-context/v1');
  }
  assert.deepEqual(result.checks.filter(check => check.dagMetricsRetentionVerified)
    .map(check => check.caseId), ['web-readiness-initial', 'web-readiness-final']);
  assert.deepEqual(result.checks.filter(check => check.dagTokenAccountingVerified)
    .map(check => check.caseId), ['web-readiness-initial', 'web-readiness-final']);
  assert.deepEqual(result.checks.filter(check => check.sessionContextVerified)
    .map(check => check.caseId), ['web-readiness-initial', 'web-readiness-final']);
  assert.deepEqual(result.checks.filter(check => check.sessionScopeContractVerified)
    .map(check => check.caseId), ['web-readiness-initial', 'web-session-scope-contract',
      'web-readiness-head', 'web-readiness-final']);
  for (const check of result.checks.filter(check => check.sessionScopeContractVerified)) {
    assert.equal(check.sessionScopeProofVersion, 'session-scope-contract/v1');
  }
  for (const caseId of ['worker-session-scope-contract-denied',
    'web-session-scope-query-denied', 'web-session-scope-post-denied']) {
    const check = result.checks.find(item => item.caseId === caseId);
    assert.equal(check.httpStatus, 404);
    assert.equal(check.sessionScopeContractVerified, undefined);
  }
  assert.deepEqual(
    result.checks.filter(({ gamingArchiveGuideEvidenceVerified }) =>
      gamingArchiveGuideEvidenceVerified === true
    ).map(({ caseId }) => caseId),
    ['gaming-query-guide']
  );
  assert.deepEqual(
    result.checks.filter(({ gamingGuideResponseVerified }) =>
      gamingGuideResponseVerified === true
    ).map(({ caseId }) => caseId),
    ['gaming-query-guide']
  );
  assert.deepEqual(
    result.checks.filter(({ gamingDocumentIngestionVerified }) =>
      gamingDocumentIngestionVerified === true
    ).map(({ caseId }) => caseId),
    ['gaming-query-guide']
  );
  assert.deepEqual(
    result.checks.filter(({ gamingDurableRagVerified }) =>
      gamingDurableRagVerified === true
    ).map(({ caseId }) => caseId),
    ['gaming-query-guide']
  );
  assert.deepEqual(
    result.checks.filter(({ gamingGuideAssistanceVerified }) =>
      gamingGuideAssistanceVerified === true
    ).map(({ caseId }) => caseId),
    ['gaming-query-guide']
  );
  assert.deepEqual(
    result.checks.filter(({ gamingProgressRecoveryVerified }) =>
      gamingProgressRecoveryVerified === true
    ).map(({ caseId }) => caseId),
    ['gaming-query-guide']
  );
  assert.deepEqual(
    result.checks.filter(({ gamingHybridKnowledgeVerified }) =>
      gamingHybridKnowledgeVerified === true
    ).map(({ caseId }) => caseId),
    ['gaming-query-guide']
  );
  assert.deepEqual(
    result.checks.filter(({ gamingClearVerified }) =>
      gamingClearVerified === true
    ).map(({ caseId }) => caseId),
    ['gaming-query-guide']
  );
  assert.deepEqual(
    result.checks.filter(({ gamingSourceAcquisitionVerified }) =>
      gamingSourceAcquisitionVerified === true
    ).map(({ caseId }) => caseId),
    ['gaming-query-guide']
  );
  assert.deepEqual(
    result.checks.filter(({ gamingStructuredEvidenceVerified }) =>
      gamingStructuredEvidenceVerified === true
    ).map(({ caseId }) => caseId),
    ['gaming-query-guide']
  );
  assert.deepEqual(
    result.checks.filter(({ gamingBaseGameScopeVerified }) =>
      gamingBaseGameScopeVerified === true
    ).map(({ caseId, gamingBaseGameScopeProofVersion }) => ({ caseId, gamingBaseGameScopeProofVersion })),
    [{ caseId: 'gaming-query-guide', gamingBaseGameScopeProofVersion: 'gaming-base-game-scope/v1' }]
  );
  assert.deepEqual(
    result.checks.filter(({ gamingCurrentnessVerified }) =>
      gamingCurrentnessVerified === true
    ).map(({ caseId }) => caseId),
    ['gaming-query-guide']
  );
  assert.deepEqual(
    result.checks.filter(({ gamingCurrentnessContinuationVerified }) =>
      gamingCurrentnessContinuationVerified === true
    ).map(({ caseId }) => caseId),
    ['gaming-query-guide']
  );
  assert.deepEqual(
    result.checks.filter(({ gamingAdvisoryFreshnessVerified }) =>
      gamingAdvisoryFreshnessVerified === true
    ).map(({ caseId, gamingAdvisoryFreshnessProofVersion }) => ({ caseId, gamingAdvisoryFreshnessProofVersion })),
    [{ caseId: 'gaming-query-guide', gamingAdvisoryFreshnessProofVersion: 'gaming-advisory-freshness/v1' }]
  );
  assert.deepEqual(
    result.checks.filter(({ gamingGenerationBudgetVerified }) =>
      gamingGenerationBudgetVerified === true
    ).map(({ caseId, gamingGenerationBudgetProofVersion }) => ({ caseId, gamingGenerationBudgetProofVersion })),
    [{ caseId: 'gaming-query-guide', gamingGenerationBudgetProofVersion: 'gaming-generation-budget/v1' }]
  );
  assert.deepEqual(
    result.checks.filter(({ gamingExecutionBudgetVerified }) =>
      gamingExecutionBudgetVerified === true
    ).map(({ caseId, gamingExecutionBudgetProofVersion, gamingExecutionBudgetProofScope }) =>
      ({ caseId, gamingExecutionBudgetProofVersion, gamingExecutionBudgetProofScope })),
    [{ caseId: 'gaming-query-guide', gamingExecutionBudgetProofVersion: 'gaming-execution-budget/v1',
      gamingExecutionBudgetProofScope: 'pure-policy-virtual-trace' }]
  );
  assert.equal(
    result.checks.find(({ caseId }) =>
      caseId === 'worker-readiness-initial'
    )?.workerBudgetReadinessVerified,
    true
  );
  assert.equal(
    result.checks.find(({ caseId }) =>
      caseId === 'worker-readiness-final'
    )?.workerBudgetReadinessVerified,
    true
  );
  const backstageBookerOpenApiCheck = result.checks.find(({ caseId }) =>
    caseId === 'web-backstage-booker-openapi'
  );
  assert.deepEqual(backstageBookerOpenApiCheck, {
    backstageBookerOpenApiVerified: true,
    bodySha256: backstageBookerOpenApiCheck.bodySha256,
    caseId: 'web-backstage-booker-openapi',
    httpStatus: 200,
    method: 'GET',
    pathTemplate: '/contracts/backstage_booker.openapi.v1.json',
    responseBytes: Buffer.byteLength(JSON.stringify(
      NATIVE_PR_PREVIEW_E2E_CONTRACT.backstageBookerOpenApi.document
    )),
    role: 'web',
    simulatedAuth: false,
  });
  assert.deepEqual(
    result.checks.find(({ caseId }) =>
      caseId === 'status-auth-before-parser'
    ),
    {
      bodySha256: result.checks.find(({ caseId }) =>
        caseId === 'status-auth-before-parser'
      ).bodySha256,
      caseId: 'status-auth-before-parser',
      httpStatus: 200,
      method: 'POST',
      pathTemplate: '/status/auth-before-parser-contract',
      responseBytes: Buffer.byteLength(JSON.stringify(
        statusAuthBoundaryPayload
      )),
      role: 'web',
      simulatedAuth: true,
      statusAuthBoundaryVerified: true,
    }
  );
  assert.deepEqual(result.checks.filter(({ heartbeatIngressVerified }) =>
    heartbeatIngressVerified === true
  ).map(({ caseId, heartbeatIngressProofVersion }) => ({ caseId, heartbeatIngressProofVersion })), [
    { caseId: 'heartbeat-ingress-auth-parser-quota', heartbeatIngressProofVersion: 'heartbeat-http-boundary/v1' },
  ]);
  const managedAsyncContinuationCheck = result.checks.find(({ caseId }) =>
    caseId === 'backstage-generation-managed-async-continuation'
  );
  assert.deepEqual(managedAsyncContinuationCheck, {
    bodySha256: managedAsyncContinuationCheck.bodySha256,
    caseId: 'backstage-generation-managed-async-continuation',
    clearPolicyVersionVerified: true,
    httpStatus: 200,
    managedAsyncContinuationVerified: true,
    method: 'POST',
    pathTemplate: '/backstage/generation-contract',
    responseBytes: Buffer.byteLength(JSON.stringify(
      expectedNativePrPreviewResponseBody(managedAsyncContinuationCase, {
        commitSha: COMMIT_SHA,
        prNumber: PR_NUMBER,
      })
    )),
    role: 'web',
    simulatedAuth: true,
  });
  const protectedFailureNoFallbackCheck = result.checks.find(({ caseId }) =>
    caseId === 'backstage-generation-protected-failure-no-fallback'
  );
  assert.deepEqual(protectedFailureNoFallbackCheck, {
    bodySha256: protectedFailureNoFallbackCheck.bodySha256,
    caseId: 'backstage-generation-protected-failure-no-fallback',
    clearPolicyVersionVerified: true,
    httpStatus: 200,
    method: 'POST',
    pathTemplate: '/backstage/generation-contract',
    protectedFailureNoFallbackVerified: true,
    responseBytes: Buffer.byteLength(JSON.stringify(
      expectedNativePrPreviewResponseBody(protectedFailureNoFallbackCase, {
        commitSha: COMMIT_SHA,
        prNumber: PR_NUMBER,
      })
    )),
    role: 'web',
    simulatedAuth: true,
  });
  const gptClientIdentityCheck = result.checks.find(({ caseId }) =>
    caseId === 'backstage-generation-gpt-client-identity'
  );
  assert.deepEqual(gptClientIdentityCheck, {
    bodySha256: gptClientIdentityCheck.bodySha256,
    caseId: 'backstage-generation-gpt-client-identity',
    clearPolicyVersionVerified: true,
    gptClientIdentityVerified: true,
    httpStatus: 200,
    method: 'POST',
    pathTemplate: '/backstage/generation-contract',
    responseBytes: Buffer.byteLength(JSON.stringify(
      expectedNativePrPreviewResponseBody(gptClientIdentityCase, {
        commitSha: COMMIT_SHA,
        prNumber: PR_NUMBER,
      })
    )),
    role: 'web',
    simulatedAuth: true,
  });
  const productionOutputContractsCheck = result.checks.find(({ caseId }) =>
    caseId === 'backstage-generation-production-output-contracts'
  );
  assert.deepEqual(productionOutputContractsCheck, {
    bodySha256: productionOutputContractsCheck.bodySha256,
    caseId: 'backstage-generation-production-output-contracts',
    clearPolicyVersionVerified: true,
    httpStatus: 200,
    method: 'POST',
    outputCapacityPresentationVerified: true,
    pathTemplate: '/backstage/generation-contract',
    responseBytes: Buffer.byteLength(JSON.stringify(
      productionOutputContractsPayload
    )),
    role: 'web',
    simulatedAuth: false,
  });
  const outputAdmissionCheck = result.checks.find(({ caseId }) =>
    caseId === 'backstage-generation-output-admission'
  );
  assert.deepEqual(outputAdmissionCheck, {
    bodySha256: outputAdmissionCheck.bodySha256,
    caseId: 'backstage-generation-output-admission',
    clearPolicyVersionVerified: true,
    httpStatus: 200,
    method: 'POST',
    outputAdmissionVerified: true,
    pathTemplate: '/backstage/generation-contract',
    responseBytes: Buffer.byteLength(JSON.stringify(outputAdmissionPayload)),
    role: 'web',
    simulatedAuth: false,
  });
  const notionSyncPhaseACheck = result.checks.find(({ caseId }) =>
    caseId === 'backstage-generation-notion-sync-phase-a'
  );
  assert.deepEqual(notionSyncPhaseACheck, {
    bodySha256: notionSyncPhaseACheck.bodySha256,
    caseId: 'backstage-generation-notion-sync-phase-a',
    clearPolicyVersionVerified: true,
    httpStatus: 200,
    method: 'POST',
    notionSyncPhaseAVerified: true,
    notionWriterCapacityReleaseVerified: true,
    pathTemplate: '/backstage/generation-contract',
    responseBytes: Buffer.byteLength(JSON.stringify(notionSyncPhaseAPayload)),
    role: 'web',
    simulatedAuth: false,
  });
  const authorityReadinessCheck = result.checks.find(({ caseId }) =>
    caseId === 'backstage-generation-authority-readiness'
  );
  assert.deepEqual(authorityReadinessCheck, {
    authorityReadinessVerified: true,
    bodySha256: authorityReadinessCheck.bodySha256,
    caseId: 'backstage-generation-authority-readiness',
    clearPolicyVersionVerified: true,
    httpStatus: 200,
    method: 'POST',
    pathTemplate: '/backstage/generation-contract',
    responseBytes: Buffer.byteLength(JSON.stringify(authorityReadinessPayload)),
    role: 'web',
    simulatedAuth: false,
  });
  assert.deepEqual(
    result.checks.find(({ caseId }) =>
      caseId === 'backstage-generation-route-budget'
    ),
    {
      bodySha256: result.checks.find(({ caseId }) =>
        caseId === 'backstage-generation-route-budget'
      ).bodySha256,
      caseId: 'backstage-generation-route-budget',
      clearPolicyVersionVerified: true,
      httpStatus: 200,
      method: 'POST',
      minimumResponseMs: 13_000,
      minimumResponseMsVerified: true,
      pathTemplate: '/backstage/generation-contract',
      queueWaitPolicyVerified: true,
      trinityReasoningPolicyVerified: true,
      gpt6ReasoningPolicyVerified: true,
      responseBytes: Buffer.byteLength(JSON.stringify(
        expectedNativePrPreviewResponseBody(routeBudgetCase, {
          commitSha: COMMIT_SHA,
          prNumber: PR_NUMBER,
        })
      )),
      role: 'web',
      simulatedAuth: false,
    }
  );
  const partitionProofCase = requestPlan.find(({ caseId }) =>
    caseId === 'backstage-generation-notion-authority-rag'
  );
  assert.ok(partitionProofCase);
  assert.deepEqual(
    result.checks.find(({ caseId }) =>
      caseId === 'backstage-generation-notion-authority-rag'
    ),
    {
      bodySha256: result.checks.find(({ caseId }) =>
        caseId === 'backstage-generation-notion-authority-rag'
      ).bodySha256,
      caseId: 'backstage-generation-notion-authority-rag',
      clearPolicyVersionVerified: true,
      httpStatus: 200,
      method: 'POST',
      notionDatabaseAuthorityVerified: true,
      notionParentCompatibilityVerified: true,
      notionReadDiagnosticsVerified: true,
      partitionCutoverRepairVerified: true,
      partitionedAuthorityVerified: true,
      pathTemplate: '/backstage/generation-contract',
      responseBytes: Buffer.byteLength(JSON.stringify(
        expectedNativePrPreviewResponseBody(partitionProofCase, {
          commitSha: COMMIT_SHA,
          prNumber: PR_NUMBER,
        })
      )),
      role: 'web',
      simulatedAuth: false,
    }
  );
  const telemetryProofCase = requestPlan.find(({ caseId }) =>
    caseId === 'backstage-generation-partition-failure-telemetry'
  );
  assert.ok(telemetryProofCase);
  assert.deepEqual(
    result.checks.find(({ caseId }) =>
      caseId === 'backstage-generation-partition-failure-telemetry'
    ),
    {
      bodySha256: result.checks.find(({ caseId }) =>
        caseId === 'backstage-generation-partition-failure-telemetry'
      ).bodySha256,
      caseId: 'backstage-generation-partition-failure-telemetry',
      clearPolicyVersionVerified: true,
      failedShardTelemetryVerified: true,
      httpStatus: 200,
      method: 'POST',
      pathTemplate: '/backstage/generation-contract',
      responseBytes: Buffer.byteLength(JSON.stringify(
        expectedNativePrPreviewResponseBody(telemetryProofCase, {
          commitSha: COMMIT_SHA,
          prNumber: PR_NUMBER,
        })
      )),
      role: 'web',
      simulatedAuth: false,
    }
  );
  const researchCalls = mock.calls.filter(({ url }) =>
    url.endsWith('/research/contract')
  );
  assert.equal(researchCalls.length, 12);
  assert.equal(
    researchCalls.filter(({ url }) => url.startsWith(WEB_BASE_URL)).length,
    11
  );
  assert.equal(
    researchCalls.filter(({ url }) => url.startsWith(WORKER_BASE_URL)).length,
    1
  );
  for (const { init } of researchCalls) {
    assert.deepEqual(Object.keys(JSON.parse(init.body)), ['fixture']);
    assert.equal(init.body.includes('https://'), false);
    assert.equal(
      /authorization|cookie|credential|secret|session|token/iu.test(init.body),
      false
    );
  }
  const backstageStorylineCalls = mock.calls.filter(({ url }) =>
    url.endsWith('/backstage/storyline-contract')
  );
  assert.equal(backstageStorylineCalls.length, 7);
  assert.equal(
    backstageStorylineCalls.filter(({ url }) =>
      url.startsWith(WEB_BASE_URL)
    ).length,
    6
  );
  assert.equal(
    backstageStorylineCalls.filter(({ url }) =>
      url.startsWith(WORKER_BASE_URL)
    ).length,
    1
  );
  for (const { init } of backstageStorylineCalls) {
    assert.deepEqual(Object.keys(JSON.parse(init.body)), ['fixture']);
    assert.equal(init.body.includes('https://'), false);
    assert.equal(
      /authorization|cookie|credential|secret|session|token/iu.test(init.body),
      false
    );
  }
  const backstageGenerationCalls = mock.calls.filter(({ url }) =>
    url.endsWith('/backstage/generation-contract')
  );
  assert.equal(backstageGenerationCalls.length, 16);
  assert.equal(
    backstageGenerationCalls.filter(({ url }) =>
      url.startsWith(WEB_BASE_URL)
    ).length,
    15
  );
  assert.equal(
    backstageGenerationCalls.filter(({ url }) =>
      url.startsWith(WORKER_BASE_URL)
    ).length,
    1
  );
  for (const { init } of backstageGenerationCalls) {
    assert.deepEqual(Object.keys(JSON.parse(init.body)), ['fixture']);
    assert.equal(init.body.includes('https://'), false);
    assert.equal(
      /authorization|cookie|credential|secret|session|token/iu.test(init.body),
      false
    );
  }
  const mcpBodyCapCalls = mock.calls.filter(({ url }) =>
    url.endsWith('/mcp/body-cap-contract')
  );
  assert.equal(mcpBodyCapCalls.length, 2);
  assert.equal(
    mcpBodyCapCalls.filter(({ url }) => url.startsWith(WEB_BASE_URL)).length,
    1
  );
  assert.equal(
    mcpBodyCapCalls.filter(({ url }) => url.startsWith(WORKER_BASE_URL)).length,
    1
  );
  for (const { init } of mcpBodyCapCalls) {
    assert.deepEqual(Object.keys(JSON.parse(init.body)), ['fixture']);
    assert.equal(init.body.includes('https://'), false);
    assert.equal(
      /authorization|cookie|credential|secret|session|token/iu.test(init.body),
      false
    );
  }
  const dispatchGptIdentifierCalls = mock.calls.filter(({ url }) =>
    url.endsWith('/dispatch/gpt-identifier-contract')
  );
  assert.equal(dispatchGptIdentifierCalls.length, 3);
  assert.equal(
    dispatchGptIdentifierCalls.filter(({ url }) =>
      url.startsWith(WEB_BASE_URL)
    ).length,
    2
  );
  assert.equal(
    dispatchGptIdentifierCalls.filter(({ url }) =>
      url.startsWith(WORKER_BASE_URL)
    ).length,
    1
  );
  for (const { init } of dispatchGptIdentifierCalls) {
    assert.deepEqual(Object.keys(JSON.parse(init.body)), ['fixture']);
    assert.equal(
      init.body.includes(
        NATIVE_PR_PREVIEW_E2E_CONTRACT.dispatchGptIdentifier.actionMarker
      ),
      false
    );
    assert.equal(
      /authorization|cookie|credential|secret|session|token/iu.test(init.body),
      false
    );
  }
  const statusAuthBoundaryCalls = mock.calls.filter(({ url }) =>
    url.endsWith('/status/auth-before-parser-contract')
  );
  assert.equal(statusAuthBoundaryCalls.length, 2);
  assert.equal(
    statusAuthBoundaryCalls.filter(({ url }) =>
      url.startsWith(WEB_BASE_URL)
    ).length,
    1
  );
  assert.equal(
    statusAuthBoundaryCalls.filter(({ url }) =>
      url.startsWith(WORKER_BASE_URL)
    ).length,
    1
  );
  for (const { init } of statusAuthBoundaryCalls) {
    assert.deepEqual(JSON.parse(init.body), {
      fixture: 'auth-before-parser',
    });
    assert.equal(
      /authorization|cookie|credential|secret|session|token/iu.test(init.body),
      false
    );
  }
  const selfHealApprovalCalls = mock.calls.filter(({ url }) =>
    url.endsWith('/self-heal/approval-contract')
  );
  assert.equal(selfHealApprovalCalls.length, 7);
  assert.equal(
    selfHealApprovalCalls.filter(({ url }) => url.startsWith(WEB_BASE_URL)).length,
    6
  );
  assert.equal(
    selfHealApprovalCalls.filter(({ url }) => url.startsWith(WORKER_BASE_URL)).length,
    1
  );
  for (const { init } of selfHealApprovalCalls) {
    assert.deepEqual(Object.keys(JSON.parse(init.body)), ['fixture']);
    assert.equal(
      /authorization|cookie|credential|secret|session|token/iu.test(init.body),
      false
    );
  }
  const simulatedSourceCalls = mock.calls.filter(({ init }) =>
    init.headers[
      NATIVE_PR_PREVIEW_E2E_CONTRACT.gamingSources.fixtureHeader
    ] !== undefined
  );
  assert.equal(simulatedSourceCalls.length, 20);
  for (const { init, url } of simulatedSourceCalls) {
    assert.equal(init.headers.authorization, undefined);
    assert.equal(init.headers.cookie, undefined);
    assert.equal(url.startsWith(WEB_BASE_URL), true);
    if (typeof init.body === 'string' && init.body.includes('sourceUrls')) {
      assert.equal(
        init.body.includes('https://example.invalid/palworld/guide'),
        true
      );
    }
  }
  const unauthenticatedParserBoundaryCalls = mock.calls.filter(({ url }) =>
    url.endsWith(
      NATIVE_PR_PREVIEW_E2E_CONTRACT.gamingSources.ingestionPath
    )
  ).filter(({ init }) =>
    init.headers[
      NATIVE_PR_PREVIEW_E2E_CONTRACT.gamingSources.fixtureHeader
    ] === undefined
    && (init.body === '{"action":' || init.body === 'x'.repeat(16_385))
  );
  assert.equal(unauthenticatedParserBoundaryCalls.length, 2);
  assert.equal(
    unauthenticatedParserBoundaryCalls.every(({ init }) =>
      init.headers.authorization === undefined
      && init.headers.cookie === undefined
    ),
    true
  );
  assert.equal(
    mock.calls.filter((_call, index) => ![
      'web-chatgpt-tutor-authorization-denied',
      'web-heartbeat-ingress-authorization-denied',
      'web-chatgpt-tutor-cookie-denied',
      'web-chatgpt-tutor-session-denied',
    ].includes(requestPlan[index].caseId)).some(({ init }) =>
      Object.keys(init.headers).some((headerName) =>
        /authorization|cookie|session|token|secret/iu.test(headerName)
      )
    ),
    false
  );
});

test('plans the finite Tutor MCP exchange and denied credential, session, OAuth and worker boundaries', () => {
  const contract = NATIVE_PR_PREVIEW_E2E_CONTRACT.chatGptTutor;
  const cases = buildNativePrPreviewRequestPlan().filter(requestCase => requestCase.chatGptTutorAdmission);
  assert.equal(cases.length, 19);
  assert.deepEqual(cases.slice(0, 4).map(({ body }) => body.method), [
    'initialize', 'notifications/initialized', 'tools/list', 'tools/call',
  ]);
  assert.deepEqual(cases.slice(0, 4).map(({ expectedStatus }) => expectedStatus), [200, 202, 200, 200]);
  assert.deepEqual(cases[3].body.params.arguments, { prompt: contract.prompt });
  assert.equal(cases[3].body.params.name, contract.toolName);
  const oversized = cases.find(({ fixtureName }) => fixtureName === 'oversized-body');
  assert.equal(oversized.expectedStatus, 404);
  assert.equal(oversized.expectedType, 'not-found');
  assert.equal(oversized.chatGptTutorAdmission, 'admitted');
  assert.equal(Buffer.byteLength(oversized.rawBody, 'utf8'), 4_097);
  assert.deepEqual(JSON.parse(oversized.rawBody), cases[3].body);
  assert.deepEqual(cases.filter(({ chatGptTutorAdmission }) => chatGptTutorAdmission === 'denied')
    .map(({ caseId }) => caseId), [
    'web-chatgpt-tutor-authorization-denied',
    'web-chatgpt-tutor-cookie-denied',
    'web-chatgpt-tutor-session-denied',
    'web-chatgpt-tutor-query-denied',
    'web-chatgpt-tutor-protocol-denied',
    'worker-chatgpt-tutor-denied',
    'web-chatgpt-tutor-oauth-metadata-denied',
    'worker-chatgpt-tutor-oauth-metadata-denied',
  ]);
  assert.equal(cases.every(requestCase => requestCase.simulatedAuth !== true), true);
  assert.equal(cases.every(({ role, path }) => ['web', 'worker'].includes(role)
    && [contract.path, `${contract.path}?synthetic_preview=invalid`, contract.metadataPath].includes(path)), true);
});

test('requires model-policy proof and exact bounded report, suppressing proof on denials', async () => {
  const requestPlan = buildNativePrPreviewRequestPlan();
  const contract = NATIVE_PR_PREVIEW_E2E_CONTRACT.generativeModelPolicy;
  const proofCode = 'NATIVE_PR_PREVIEW_GENERATIVE_MODEL_POLICY_PROOF_INVALID';
  const bodyCode = 'NATIVE_PR_PREVIEW_BODY_MISMATCH';
  const mutations = [
    ...['web-readiness-initial', 'web-readiness-final', 'web-readiness-head',
      'web-generative-model-policy'].flatMap(caseId => [undefined, 'shared-generative-model-policy/v0']
      .map(version => ({ caseId, code: proofCode, mutate(value) {
        if (version === undefined) delete value.headers[contract.proofHeader];
        else value.headers[contract.proofHeader] = version;
      } }))),
    ...['worker-readiness-initial', 'worker-generative-model-policy-denied',
      'web-generative-model-policy-query-denied', 'web-generative-model-policy-post-denied']
      .map(caseId => ({ caseId, code: proofCode, mutate(value) {
        value.headers[contract.proofHeader] = contract.proofVersion;
      } })),
    { caseId: 'web-generative-model-policy', code: bodyCode,
      mutate(value) { value.body.roleModels.final = 'gpt-6.1-sol'; } },
    { caseId: 'web-generative-model-policy', code: bodyCode,
      mutate(value) { value.body.roleModels['final-escalation'] = 'ft:synthetic:other'; } },
    { caseId: 'web-generative-model-policy', code: bodyCode,
      mutate(value) { value.body.checks.deniedSyntheticTransportCalls = 1; } },
    { caseId: 'web-generative-model-policy', code: bodyCode,
      mutate(value) { value.body.checks.rejectedReplyIdentity = 0; } },
    { caseId: 'web-generative-model-policy', code: bodyCode,
      mutate(value) { value.body.sourceCommit = 'b'.repeat(40); } },
    { caseId: 'web-generative-model-policy', code: 'NATIVE_PR_PREVIEW_SYNTHETIC_MARKER_MISSING',
      mutate(value) { delete value.headers[NATIVE_PR_PREVIEW_E2E_CONTRACT.syntheticResponseHeader.name]; } },
    { caseId: 'web-generative-model-policy', code: 'NATIVE_PR_PREVIEW_GENERATIVE_MODEL_POLICY_RESPONSE_LIMIT',
      mutate(value) { value.body = JSON.stringify(value.body).padEnd(contract.maxResponseBytes + 1, ' '); } },
  ];
  for (const mutation of mutations) {
    const mock = buildMockFetch(requestPlan, requestCase => {
      if (requestCase.caseId !== mutation.caseId) return undefined;
      const original = responseBodyForCase(requestCase);
      const value = {
        body: original && expectedNativePrPreviewContentType(requestCase)?.startsWith('application/json')
          ? JSON.parse(original) : original,
        headers: responseHeadersForCase(requestCase, Buffer.byteLength(original ?? '')),
      };
      mutation.mutate(value);
      const body = typeof value.body === 'string' ? value.body : JSON.stringify(value.body);
      if (requestCase.boundedResponse) value.headers['x-response-bytes'] = String(Buffer.byteLength(body));
      const response = new Response(body, { headers: value.headers, status: requestCase.expectedStatus });
      Object.defineProperty(response, 'url', {
        value: `${requestCase.role === 'web' ? WEB_BASE_URL : WORKER_BASE_URL}${requestCase.path}`,
      });
      return response;
    });
    await assert.rejects(runNativePrPreviewE2e({
      args: validArguments('--execute', '--allow-network'),
      expectedBackstageBookerOpenApiDocument: EXPECTED_BACKSTAGE_BOOKER_OPENAPI_DOCUMENT,
      fetchImpl: mock.fetchImpl, localGitState: LOCAL_GIT_STATE, monotonicNow: mock.monotonicNow,
    }), error => error instanceof NativePrPreviewE2eError
      && error.code === mutation.code && error.caseId === mutation.caseId,
    `${mutation.caseId}: ${mutation.code}`);
  }
});

test('preserves frozen Gaming images without claiming absent final-output proof while the full scope still requires it', async () => {
  const contract = NATIVE_PR_PREVIEW_E2E_CONTRACT.finalOutputIntegrity;
  const frozenHeaders = (plan, requestScope = 'full') => buildMockFetch(plan, requestCase => {
    if (requestCase.expectedType !== 'web-readiness'
      && !(requestCase.role === 'web' && requestCase.expectedType === 'head' && requestCase.path === '/readyz')) return undefined;
    const body = responseBodyForCase(requestCase);
    const headers = responseHeadersForCase(requestCase, Buffer.byteLength(body ?? ''));
    // The immutable pre-1568 image never offered either additive proof header.
    delete headers[contract.proofHeader];
    delete headers[contract.reportHeader];
    const response = new Response(body, { status: requestCase.expectedStatus, headers });
    Object.defineProperty(response, 'url', { value: `${WEB_BASE_URL}${requestCase.path}` });
    return response;
  }, undefined, requestCase => requestScope === GAMING_SCOPED_PREVIEW_SCOPE && requestCase.caseId === 'gaming-query-guide'
    ? { [GAMING_SCOPED_PREVIEW_SECURITY_PROOF.header]: GAMING_SCOPED_PREVIEW_SECURITY_PROOF.version } : undefined);
  for (const [requestScope, plan] of [
    [GAMING_SCOPED_PREVIEW_SCOPE, buildGamingScopedPreviewRequestPlan()],
    ['stacked-draft-gaming-synthetic', buildStackedDraftGamingRequestPlan()],
  ]) {
    const mock = frozenHeaders(plan, requestScope);
    const result = await runNativePrPreviewE2e({ args: validArguments('--execute', '--allow-network'), requestScope,
      expectedBackstageBookerOpenApiDocument: EXPECTED_BACKSTAGE_BOOKER_OPENAPI_DOCUMENT,
      fetchImpl: mock.fetchImpl, localGitState: LOCAL_GIT_STATE, monotonicNow: mock.monotonicNow });
    assert.equal(result.summary.status, 'PASS');
    assert.equal(result.summary.requestsMade, plan.length);
    for (const check of result.checks) {
      for (const field of ['finalOutputIntegrityVerified', 'finalOutputIntegrityProofVersion', 'finalOutputIntegrityReport']) {
        assert.equal(Object.hasOwn(check, field), false);
      }
    }
  }
  const full = frozenHeaders(buildNativePrPreviewRequestPlan());
  await assert.rejects(runNativePrPreviewE2e({ args: validArguments('--execute', '--allow-network'),
    expectedBackstageBookerOpenApiDocument: EXPECTED_BACKSTAGE_BOOKER_OPENAPI_DOCUMENT,
    fetchImpl: full.fetchImpl, localGitState: LOCAL_GIT_STATE, monotonicNow: full.monotonicNow }),
  error => error.code === 'NATIVE_PR_PREVIEW_FINAL_OUTPUT_PROOF_INVALID' && error.caseId === 'web-readiness-initial');
});

test('requires full-scope final-output proof and validates any scoped offer without expanding the plan', async () => {
  const contract = NATIVE_PR_PREVIEW_E2E_CONTRACT.finalOutputIntegrity;
  assert.equal(buildNativePrPreviewRequestPlan().length, 173);
  const proofCode = 'NATIVE_PR_PREVIEW_FINAL_OUTPUT_PROOF_INVALID';
  const reportCode = 'NATIVE_PR_PREVIEW_FINAL_OUTPUT_REPORT_INVALID';
  const mutations = [
    ...['web-readiness-initial', 'web-readiness-final', 'web-readiness-head'].flatMap(caseId => [
      { caseId, code: proofCode, mutate(headers) { delete headers[contract.proofHeader]; } },
      { caseId, code: proofCode, mutate(headers) { headers[contract.proofHeader] = 'shared-final-output-integrity/v0'; } },
      { caseId, code: reportCode, mutate(headers) { delete headers[contract.reportHeader]; } },
    ]),
    ...['web-health-get', 'worker-readiness-initial', 'worker-readiness-final', 'worker-gaming-canary-denied',
      'worker-generative-model-policy-denied',
      'web-generative-model-policy-query-denied', 'web-generative-model-policy-post-denied'].flatMap(caseId => [
      { caseId, code: proofCode, mutate(headers) { headers[contract.proofHeader] = contract.proofVersion; } },
      { caseId, code: proofCode, mutate(headers) { headers[contract.reportHeader] = '{}'; } },
    ]),
    ...[
      report => { report.delivered.pop(); },
      report => { report.rejected['invalid-json'] = 'accepted'; },
      report => { report.rejected['affirmative-flag'] = 'accepted'; },
      report => { report.sourceCommit = 'b'.repeat(40); },
      report => { report.prNumber += 1; },
      report => { report.synthetic = false; },
      report => { report.proseUnchanged = false; },
      report => { report.listUnchanged = false; },
      report => { report.unreviewed = true; },
    ].map(change => ({ caseId: 'web-readiness-initial', code: reportCode, mutate(headers) {
      const report = JSON.parse(headers[contract.reportHeader]); change(report);
      headers[contract.reportHeader] = JSON.stringify(report);
    } })),
    { caseId: 'web-readiness-initial', code: reportCode, mutate(headers) { headers[contract.reportHeader] = '{'; } },
    { caseId: 'web-readiness-initial', code: reportCode, mutate(headers) { headers[contract.reportHeader] = 'x'.repeat(contract.maxReportChars + 1); } },
  ];
  for (const [requestScope, plan] of [
    ['full', buildNativePrPreviewRequestPlan()],
    [GAMING_SCOPED_PREVIEW_SCOPE, buildGamingScopedPreviewRequestPlan()],
    ['stacked-draft-gaming-synthetic', buildStackedDraftGamingRequestPlan()],
  ]) {
    const selected = new Set(plan.map(item => item.caseId));
    for (const mutation of mutations.filter(item => selected.has(item.caseId))) {
      const mock = buildMockFetch(plan, requestCase => {
        if (requestCase.caseId !== mutation.caseId) return undefined;
        const body = responseBodyForCase(requestCase);
        const headers = responseHeadersForCase(requestCase, Buffer.byteLength(body ?? ''));
        mutation.mutate(headers);
        const response = new Response(body, { status: requestCase.expectedStatus, headers });
        Object.defineProperty(response, 'url', { value: `${requestCase.role === 'web' ? WEB_BASE_URL : WORKER_BASE_URL}${requestCase.path}` });
        return response;
      }, undefined, requestCase => requestScope === GAMING_SCOPED_PREVIEW_SCOPE && requestCase.caseId === 'gaming-query-guide'
        ? { [GAMING_SCOPED_PREVIEW_SECURITY_PROOF.header]: GAMING_SCOPED_PREVIEW_SECURITY_PROOF.version } : undefined);
      await assert.rejects(runNativePrPreviewE2e({ args: validArguments('--execute', '--allow-network'), requestScope,
        expectedBackstageBookerOpenApiDocument: EXPECTED_BACKSTAGE_BOOKER_OPENAPI_DOCUMENT,
        fetchImpl: mock.fetchImpl, localGitState: LOCAL_GIT_STATE, monotonicNow: mock.monotonicNow,
      }), error => error instanceof NativePrPreviewE2eError && error.code === mutation.code && error.caseId === mutation.caseId,
      `${requestScope}: ${mutation.caseId}: ${mutation.code}`);
    }
  }
});

test('compiled model-policy and final-output graphs reject SDK, credential and dynamic edges', () => {
  for (const contract of [...GENERATIVE_MODEL_POLICY_PREVIEW_DIST_IMPORT_CONTRACT,
    ...FINAL_OUTPUT_INTEGRITY_PREVIEW_DIST_IMPORT_CONTRACT]) {
    const source = Object.entries(contract.imports).map(([specifier, bindings]) =>
      `import { ${bindings.map(binding => binding.split(':')[0]).join(', ')} } from ${JSON.stringify(specifier)};`
    ).join('\n');
    assert.deepEqual(findTutorHonestyPreviewDistImportSourceViolations(contract, source), []);
    for (const effect of ['import OpenAI from "openai";',
      'import "../../services/openai/credentialProvider.js";',
      'import("node:fs");', 'export * from "../../core/logic/trinity.js";']) {
      assert.ok(findTutorHonestyPreviewDistImportSourceViolations(contract, `${source}\n${effect}`).length > 0);
    }
  }
});

test('rejects Tutor schema, output, provenance, empty-notification and denial drift', async () => {
  const requestPlan = buildNativePrPreviewRequestPlan();
  const contract = NATIVE_PR_PREVIEW_E2E_CONTRACT.chatGptTutor;
  const proofCode = 'NATIVE_PR_PREVIEW_CHATGPT_TUTOR_PROOF_INVALID';
  const bodyCode = 'NATIVE_PR_PREVIEW_BODY_MISMATCH';
  const cases = [
    ...[undefined, 'plugin-migration-package-core/v0'].map(version => ({
      caseId: 'web-chatgpt-tutor-tools-call', code: 'NATIVE_PR_PREVIEW_PLUGIN_MIGRATION_PROOF_INVALID',
      mutate({ headers }) {
        const migration = NATIVE_PR_PREVIEW_E2E_CONTRACT.pluginMigration;
        if (version === undefined) delete headers[migration.proofHeader];
        else headers[migration.proofHeader] = version;
      },
    })),
    ...requestPlan.filter(requestCase => requestCase.caseId !== 'web-chatgpt-tutor-tools-call'
      && (requestCase.chatGptTutorAdmission !== undefined || requestCase.role === 'worker'))
      .map(({ caseId }) => ({
        caseId, code: 'NATIVE_PR_PREVIEW_PLUGIN_MIGRATION_PROOF_INVALID',
        mutate({ headers }) {
          const migration = NATIVE_PR_PREVIEW_E2E_CONTRACT.pluginMigration;
          headers[migration.proofHeader] = migration.proofVersion;
        },
      })),
    ...[undefined, 'tutor-honesty-composition/v0'].map(version => ({
      caseId: 'web-chatgpt-tutor-tools-call', code: 'NATIVE_PR_PREVIEW_TUTOR_HONESTY_PROOF_INVALID',
      mutate({ headers }) {
        if (version === undefined) delete headers[contract.honestyProofHeader];
        else headers[contract.honestyProofHeader] = version;
      },
    })),
    ...['web-chatgpt-tutor-tools-list', 'web-chatgpt-tutor-wrong-prompt',
      'web-chatgpt-tutor-malformed-json', 'web-chatgpt-tutor-oversized-body',
      'worker-chatgpt-tutor-denied', 'web-chatgpt-tutor-authorization-denied'].map(caseId => ({
      caseId, code: 'NATIVE_PR_PREVIEW_TUTOR_HONESTY_PROOF_INVALID',
      mutate({ headers }) { headers[contract.honestyProofHeader] = contract.honestyProofVersion; },
    })),
    ...['initialize', 'initialized', 'tools-list', 'tools-call'].flatMap(fixtureName =>
      [undefined, 'chatgpt-tutor-mock/v0'].map(version => ({
        caseId: `web-chatgpt-tutor-${fixtureName}`, code: proofCode,
        mutate({ headers }) {
          if (version === undefined) delete headers[contract.proofHeader];
          else headers[contract.proofHeader] = version;
        },
      }))),
    {
      caseId: 'web-chatgpt-tutor-tools-list', code: bodyCode,
      mutate(value) { value.body.result.tools[0].inputSchema.additionalProperties = true; },
    },
    {
      caseId: 'web-chatgpt-tutor-tools-list', code: bodyCode,
      mutate(value) { delete value.body.result.tools[0].outputSchema; },
    },
    {
      caseId: 'web-chatgpt-tutor-tools-list', code: bodyCode,
      mutate(value) { value.body.result.tools.push({ name: 'unexpected_tool' }); },
    },
    {
      caseId: 'web-chatgpt-tutor-tools-list', code: bodyCode,
      mutate(value) { value.body.result.tools[0].securitySchemes = [{ type: 'oauth2' }]; },
    },
    {
      caseId: 'web-chatgpt-tutor-tools-call', code: bodyCode,
      mutate(value) { value.body.result.structuredContent.answer = 'Unrelated constant answer.'; },
    },
    ...['memory', 'generation'].map(key => ({
      caseId: 'web-chatgpt-tutor-tools-call', code: bodyCode,
      mutate(value) { value.body.result.structuredContent.metadata[key] = 'live'; },
    })),
    {
      caseId: 'web-chatgpt-tutor-tools-call', code: bodyCode,
      mutate(value) { value.body.result.content[0].text = 'Mismatched text fallback'; },
    },
    {
      caseId: 'web-chatgpt-tutor-tools-call', code: 'NATIVE_PR_PREVIEW_SYNTHETIC_MARKER_MISSING',
      mutate({ headers }) { delete headers[NATIVE_PR_PREVIEW_E2E_CONTRACT.syntheticResponseHeader.name]; },
    },
    {
      caseId: 'web-chatgpt-tutor-oversized-body', code: 'NATIVE_PR_PREVIEW_SYNTHETIC_MARKER_MISSING',
      mutate({ headers }) { delete headers[NATIVE_PR_PREVIEW_E2E_CONTRACT.syntheticResponseHeader.name]; },
    },
    {
      caseId: 'web-chatgpt-tutor-oversized-body', code: proofCode,
      mutate({ headers }) { delete headers[contract.proofHeader]; },
    },
    {
      caseId: 'web-chatgpt-tutor-tools-call', code: proofCode,
      mutate({ headers }) { headers['mcp-session-id'] = 'unexpected-synthetic-session'; },
    },
    {
      caseId: 'web-chatgpt-tutor-initialized', code: bodyCode,
      mutate(value) { value.body = 'unexpected notification response'; },
    },
    {
      caseId: 'web-chatgpt-tutor-get', code: proofCode,
      mutate({ headers }) { headers.allow = 'GET, POST'; },
    },
    ...['wrong-prompt', 'wrong-tool', 'extra-arguments'].map(fixtureName => ({
      caseId: `web-chatgpt-tutor-${fixtureName}`, code: bodyCode,
      mutate(value) { delete value.body.result.isError; },
    })),
    {
      caseId: 'web-chatgpt-tutor-tools-call', code: 'NATIVE_PR_PREVIEW_CHATGPT_TUTOR_RESPONSE_TOO_LARGE',
      mutate(value) { value.body = 'x'.repeat(16_385); },
    },
    ...['web-chatgpt-tutor-session-denied', 'worker-chatgpt-tutor-denied',
      'web-chatgpt-tutor-oauth-metadata-denied', 'worker-chatgpt-tutor-oauth-metadata-denied']
      .map(caseId => ({
        caseId, code: proofCode,
        mutate({ headers }) { headers[contract.proofHeader] = contract.proofVersion; },
      })),
  ];
  for (const mutation of cases) {
    const mock = buildMockFetch(requestPlan, requestCase => {
      if (requestCase.caseId !== mutation.caseId) return undefined;
      const original = responseBodyForCase(requestCase);
      const value = {
        body: original && expectedNativePrPreviewContentType(requestCase)?.startsWith('application/json')
          ? JSON.parse(original) : original,
        headers: responseHeadersForCase(requestCase, Buffer.byteLength(original ?? '')),
      };
      mutation.mutate(value);
      const body = typeof value.body === 'string' ? value.body : JSON.stringify(value.body);
      if (requestCase.boundedResponse) value.headers['x-response-bytes'] = String(Buffer.byteLength(body));
      const response = new Response(Buffer.from(body), { headers: value.headers, status: requestCase.expectedStatus });
      const baseUrl = requestCase.role === 'web' ? WEB_BASE_URL : WORKER_BASE_URL;
      Object.defineProperty(response, 'url', { value: `${baseUrl}${requestCase.path}` });
      return response;
    });
    await assert.rejects(runNativePrPreviewE2e({
      args: validArguments('--execute', '--allow-network'),
      expectedBackstageBookerOpenApiDocument: EXPECTED_BACKSTAGE_BOOKER_OPENAPI_DOCUMENT,
      fetchImpl: mock.fetchImpl, localGitState: LOCAL_GIT_STATE, monotonicNow: mock.monotonicNow,
    }), error => error instanceof NativePrPreviewE2eError
      && error.code === mutation.code && error.caseId === mutation.caseId,
    `${mutation.caseId}: ${mutation.code}`);
  }
});

test('pins the emitted preview imports to the built request-abort runtime', () => {
  const applicationContract = NATIVE_PR_PREVIEW_DIST_IMPORT_CONTRACT.find(
    contract => contract.filePath === 'dist/nativePrPreviewApplication.js'
  );
  const drainContract = NATIVE_PR_PREVIEW_DIST_IMPORT_CONTRACT.find(
    contract => contract.filePath === 'dist/routes/_core/researchAbortDrain.js'
  );
  assert.ok(applicationContract);
  assert.ok(drainContract);
  const applicationSource = [
    'import {',
    '  getRequestAbortContext,',
    '  runWithRequestAbortTimeout,',
    `} from '${applicationContract.specifier}';`,
  ].join('\n');
  const drainSource = [
    'import {',
    '  createAbortError,',
    '  createLinkedAbortController,',
    '  runWithRequestAbortContext,',
    `} from '${drainContract.specifier}';`,
  ].join('\n');

  assert.deepEqual(
    findNativePrPreviewDistImportSourceViolations(
      applicationContract,
      applicationSource
    ),
    []
  );
  assert.deepEqual(
    findNativePrPreviewDistImportSourceViolations(
      drainContract,
      drainSource
    ),
    []
  );
  assert.deepEqual(
    findNativePrPreviewDistImportSourceViolations(
      applicationContract,
      applicationSource.replace('requestAbort.js', 'unreviewed.js')
    ),
    [
      `${applicationContract.filePath}: runtime package import must target ${applicationContract.specifier}`,
    ]
  );
  assert.deepEqual(
    findNativePrPreviewDistImportSourceViolations(
      applicationContract,
      applicationSource.replace(
        'runWithRequestAbortTimeout,',
        'runWithRequestAbortTimeout, createAbortError,'
      )
    ),
    [
      `${applicationContract.filePath}: runtime package import bindings must match the reviewed surface`,
    ]
  );
});

test('rejects a cancellation proof that returns before its drain window', async () => {
  const requestPlan = buildNativePrPreviewRequestPlan();
  const mock = buildMockFetch(requestPlan, (requestCase) => {
    if (requestCase.caseId !== 'research-workflow-cancellation-drain') {
      return undefined;
    }
    const body = responseBodyForCase(requestCase);
    const response = new Response(body, {
      headers: responseHeadersForCase(
        requestCase,
        Buffer.byteLength(body)
      ),
      status: requestCase.expectedStatus,
    });
    Object.defineProperty(response, 'url', {
      value: `${WEB_BASE_URL}${requestCase.path}`,
    });
    return response;
  });

  await assert.rejects(
    runNativePrPreviewE2e({
      args: validArguments('--execute', '--allow-network'),
      expectedBackstageBookerOpenApiDocument:
        EXPECTED_BACKSTAGE_BOOKER_OPENAPI_DOCUMENT,
      fetchImpl: mock.fetchImpl,
      localGitState: LOCAL_GIT_STATE,
      monotonicNow: mock.monotonicNow,
    }),
    (error) =>
      error instanceof NativePrPreviewE2eError
      && error.code === 'NATIVE_PR_PREVIEW_CANCELLATION_DRAIN_TOO_EARLY'
      && error.caseId === 'research-workflow-cancellation-drain'
  );
});

test('rejects a Backstage generation proof that returns before the former direct-answer boundary', async () => {
  const requestPlan = buildNativePrPreviewRequestPlan();
  const mock = buildMockFetch(requestPlan, (requestCase) => {
    if (requestCase.caseId !== 'backstage-generation-route-budget') {
      return undefined;
    }
    const body = responseBodyForCase(requestCase);
    const response = new Response(body, {
      headers: responseHeadersForCase(
        requestCase,
        Buffer.byteLength(body)
      ),
      status: requestCase.expectedStatus,
    });
    Object.defineProperty(response, 'url', {
      value: `${WEB_BASE_URL}${requestCase.path}`,
    });
    return response;
  });

  await assert.rejects(
    runNativePrPreviewE2e({
      args: validArguments('--execute', '--allow-network'),
      expectedBackstageBookerOpenApiDocument:
        EXPECTED_BACKSTAGE_BOOKER_OPENAPI_DOCUMENT,
      fetchImpl: mock.fetchImpl,
      localGitState: LOCAL_GIT_STATE,
      monotonicNow: mock.monotonicNow,
    }),
    (error) =>
      error instanceof NativePrPreviewE2eError
      && error.code === 'NATIVE_PR_PREVIEW_BACKSTAGE_GENERATION_TOO_EARLY'
      && error.caseId === 'backstage-generation-route-budget'
  );
});

test('rejects Backstage Booker contract semantic drift at the deployed endpoint', async () => {
  const mutationCases = [
    [
      'version',
      (document) => {
        document.info.version = '1.5.0';
      },
    ],
    [
      'managed result path',
      (document) => {
        delete document.paths[
          '/gpt-access/capabilities/v1/backstage-booker/jobs/{jobId}/result'
        ];
      },
    ],
    [
      'managed bearer security',
      (document) => {
        document.paths[
          '/gpt-access/capabilities/v1/backstage-booker/jobs/{jobId}/result'
        ].get.security = [];
      },
    ],
    [
      'managed job identifier format',
      (document) => {
        document.paths[
          '/gpt-access/capabilities/v1/backstage-booker/jobs/{jobId}/result'
        ].get.parameters[0].schema.format = 'opaque';
      },
    ],
    [
      'managed wait bounds',
      (document) => {
        document.paths[
          '/gpt-access/capabilities/v1/backstage-booker/jobs/{jobId}/result'
        ].get.parameters[1].schema.maximum = 60_000;
      },
    ],
    [
      'legacy result path',
      (document) => {
        document.paths['/jobs/{jobId}/result'] = { get: {} };
      },
    ],
    [
      'legacy job token',
      (document) => {
        document.jobReadToken = 'forbidden';
      },
    ],
    [
      'legacy job token header',
      (document) => {
        document.jobReadTokenHeader = 'forbidden';
      },
    ],
    [
      'legacy stream field',
      (document) => {
        document.stream = true;
      },
    ],
  ];

  for (const [name, mutate] of mutationCases) {
    const requestPlan = buildNativePrPreviewRequestPlan();
    const mock = buildMockFetch(requestPlan, (requestCase) => {
      if (requestCase.caseId !== 'web-backstage-booker-openapi') {
        return undefined;
      }
      const document = structuredClone(
        NATIVE_PR_PREVIEW_E2E_CONTRACT.backstageBookerOpenApi.document
      );
      mutate(document);
      const body = JSON.stringify(document);
      const response = new Response(body, {
        headers: responseHeadersForCase(
          requestCase,
          Buffer.byteLength(body)
        ),
        status: requestCase.expectedStatus,
      });
      Object.defineProperty(response, 'url', {
        value: `${WEB_BASE_URL}${requestCase.path}`,
      });
      return response;
    });

    await assert.rejects(
      runNativePrPreviewE2e({
        args: validArguments('--execute', '--allow-network'),
        expectedBackstageBookerOpenApiDocument:
          EXPECTED_BACKSTAGE_BOOKER_OPENAPI_DOCUMENT,
        fetchImpl: mock.fetchImpl,
        localGitState: LOCAL_GIT_STATE,
        monotonicNow: mock.monotonicNow,
      }),
      (error) =>
        error instanceof NativePrPreviewE2eError
        && error.code === 'NATIVE_PR_PREVIEW_BACKSTAGE_BOOKER_OPENAPI_INVALID'
        && error.caseId === 'web-backstage-booker-openapi',
      name
    );
  }
});

test('rejects extra response fields and an incorrect media type', async () => {
  const requestPlan = buildNativePrPreviewRequestPlan();
  const bodyMismatchMock = buildMockFetch(
    requestPlan,
    (requestCase, _requestIndex) => {
      if (requestCase.caseId !== 'completed-status') {
        return undefined;
      }
      const expectedBody = expectedNativePrPreviewResponseBody(
        requestCase,
        { commitSha: COMMIT_SHA, prNumber: PR_NUMBER }
      );
      const body = JSON.stringify({
        ...expectedBody,
        unexpected: true,
      });
      const response = new Response(body, {
        headers: responseHeadersForCase(
          requestCase,
          Buffer.byteLength(body)
        ),
        status: requestCase.expectedStatus,
      });
      Object.defineProperty(response, 'url', {
        value: `${WEB_BASE_URL}${requestCase.path}`,
      });
      return response;
    }
  );
  await assert.rejects(
    runNativePrPreviewE2e({
      args: validArguments('--execute', '--allow-network'),
      expectedBackstageBookerOpenApiDocument:
        EXPECTED_BACKSTAGE_BOOKER_OPENAPI_DOCUMENT,
      fetchImpl: bodyMismatchMock.fetchImpl,
      localGitState: LOCAL_GIT_STATE,
      monotonicNow: bodyMismatchMock.monotonicNow,
    }),
    (error) =>
      error instanceof NativePrPreviewE2eError
      && error.code === 'NATIVE_PR_PREVIEW_BODY_MISMATCH'
      && error.caseId === 'completed-status'
  );

  const contentTypeMock = buildMockFetch(
    requestPlan,
    (requestCase) => {
      if (requestCase.caseId !== 'web-readiness-initial') {
        return undefined;
      }
      const body = JSON.stringify(expectedNativePrPreviewResponseBody(
        requestCase,
        { commitSha: COMMIT_SHA, prNumber: PR_NUMBER }
      ));
      const response = new Response(body, {
        headers: responseHeadersForCase(
          requestCase,
          Buffer.byteLength(body),
          { 'content-type': 'text/plain; charset=utf-8' }
        ),
        status: requestCase.expectedStatus,
      });
      Object.defineProperty(response, 'url', {
        value: `${WEB_BASE_URL}${requestCase.path}`,
      });
      return response;
    }
  );
  await assert.rejects(
    runNativePrPreviewE2e({
      args: validArguments('--execute', '--allow-network'),
      expectedBackstageBookerOpenApiDocument:
        EXPECTED_BACKSTAGE_BOOKER_OPENAPI_DOCUMENT,
      fetchImpl: contentTypeMock.fetchImpl,
      localGitState: LOCAL_GIT_STATE,
      monotonicNow: contentTypeMock.monotonicNow,
    }),
    (error) =>
      error instanceof NativePrPreviewE2eError
      && error.code === 'NATIVE_PR_PREVIEW_CONTENT_TYPE_INVALID'
      && error.caseId === 'web-readiness-initial'
  );
});

test('rejects absent, unknown, and stale DAG metrics proof at both readiness checkpoints', async () => {
  const requestPlan = buildNativePrPreviewRequestPlan();
  for (const caseId of ['web-readiness-initial', 'web-readiness-final']) {
    for (const proofVersion of [undefined, 'dag-metrics-retention/unknown', 'dag-metrics-retention/v0']) {
      const mock = buildMockFetch(requestPlan, requestCase => {
        if (requestCase.caseId !== caseId) return undefined;
        const body = responseBodyForCase(requestCase);
        const headers = responseHeadersForCase(requestCase, Buffer.byteLength(body));
        const proofHeader = NATIVE_PR_PREVIEW_E2E_CONTRACT.dagMetricsRetention.proofHeader;
        if (proofVersion === undefined) delete headers[proofHeader];
        else headers[proofHeader] = proofVersion;
        const response = new Response(body, { headers, status: 200 });
        Object.defineProperty(response, 'url', { value: `${WEB_BASE_URL}${requestCase.path}` });
        return response;
      });
      await assert.rejects(runNativePrPreviewE2e({
        args: validArguments('--execute', '--allow-network'),
        expectedBackstageBookerOpenApiDocument: EXPECTED_BACKSTAGE_BOOKER_OPENAPI_DOCUMENT,
        fetchImpl: mock.fetchImpl, localGitState: LOCAL_GIT_STATE,
        monotonicNow: mock.monotonicNow,
      }), error => error instanceof NativePrPreviewE2eError
        && error.code === 'NATIVE_PR_PREVIEW_DAG_METRICS_RETENTION_PROOF_INVALID'
        && error.caseId === caseId);
    }
  }
});

test('rejects absent, unknown, and stale DAG token accounting proof at both readiness checkpoints', async () => {
  const requestPlan = buildNativePrPreviewRequestPlan();
  for (const caseId of ['web-readiness-initial', 'web-readiness-final']) {
    for (const proofVersion of [undefined, 'dag-token-accounting/unknown', 'dag-token-accounting/v0']) {
      const mock = buildMockFetch(requestPlan, requestCase => {
        if (requestCase.caseId !== caseId) return undefined;
        const body = responseBodyForCase(requestCase);
        const headers = responseHeadersForCase(requestCase, Buffer.byteLength(body));
        const proofHeader = NATIVE_PR_PREVIEW_E2E_CONTRACT.dagTokenAccounting.proofHeader;
        if (proofVersion === undefined) delete headers[proofHeader];
        else headers[proofHeader] = proofVersion;
        const response = new Response(body, { headers, status: 200 });
        Object.defineProperty(response, 'url', { value: `${WEB_BASE_URL}${requestCase.path}` });
        return response;
      });
      await assert.rejects(runNativePrPreviewE2e({
        args: validArguments('--execute', '--allow-network'),
        expectedBackstageBookerOpenApiDocument: EXPECTED_BACKSTAGE_BOOKER_OPENAPI_DOCUMENT,
        fetchImpl: mock.fetchImpl, localGitState: LOCAL_GIT_STATE,
        monotonicNow: mock.monotonicNow,
      }), error => error instanceof NativePrPreviewE2eError
        && error.code === 'NATIVE_PR_PREVIEW_DAG_TOKEN_ACCOUNTING_PROOF_INVALID'
        && error.caseId === caseId);
    }
  }
});

test('rejects absent, unknown, and stale session context proof at both readiness checkpoints', async () => {
  const requestPlan = buildNativePrPreviewRequestPlan();
  for (const caseId of ['web-readiness-initial', 'web-readiness-final']) {
    for (const proofVersion of [undefined, 'session-context/unknown', 'session-context/v0']) {
      const mock = buildMockFetch(requestPlan, requestCase => {
        if (requestCase.caseId !== caseId) return undefined;
        const body = responseBodyForCase(requestCase);
        const headers = responseHeadersForCase(requestCase, Buffer.byteLength(body));
        const proofHeader = NATIVE_PR_PREVIEW_E2E_CONTRACT.sessionContext.proofHeader;
        if (proofVersion === undefined) delete headers[proofHeader];
        else headers[proofHeader] = proofVersion;
        const response = new Response(body, { headers, status: 200 });
        Object.defineProperty(response, 'url', { value: `${WEB_BASE_URL}${requestCase.path}` });
        return response;
      });
      await assert.rejects(runNativePrPreviewE2e({
        args: validArguments('--execute', '--allow-network'),
        expectedBackstageBookerOpenApiDocument: EXPECTED_BACKSTAGE_BOOKER_OPENAPI_DOCUMENT,
        fetchImpl: mock.fetchImpl, localGitState: LOCAL_GIT_STATE,
        monotonicNow: mock.monotonicNow,
      }), error => error instanceof NativePrPreviewE2eError
        && error.code === 'NATIVE_PR_PREVIEW_SESSION_CONTEXT_PROOF_INVALID'
        && error.caseId === caseId);
    }
  }
});

test('readiness component proofs do not override an unavailable or unready application', async () => {
  const requestPlan = buildNativePrPreviewRequestPlan();
  for (const caseId of ['web-readiness-initial', 'web-readiness-final']) {
    for (const status of [200, 503]) {
      const mock = buildMockFetch(requestPlan, requestCase => {
        if (requestCase.caseId !== caseId) return undefined;
        const body = JSON.stringify({ ...JSON.parse(responseBodyForCase(requestCase)), ready: false });
        const headers = responseHeadersForCase(requestCase, Buffer.byteLength(body));
        const response = new Response(body, { headers, status });
        Object.defineProperty(response, 'url', { value: `${WEB_BASE_URL}${requestCase.path}` });
        return response;
      });
      await assert.rejects(runNativePrPreviewE2e({
        args: validArguments('--execute', '--allow-network'),
        expectedBackstageBookerOpenApiDocument: EXPECTED_BACKSTAGE_BOOKER_OPENAPI_DOCUMENT,
        fetchImpl: mock.fetchImpl, localGitState: LOCAL_GIT_STATE,
        monotonicNow: mock.monotonicNow,
      }), error => error instanceof NativePrPreviewE2eError
        && error.code === (status === 503
          ? 'NATIVE_PR_PREVIEW_HTTP_STATUS_MISMATCH' : 'NATIVE_PR_PREVIEW_BODY_MISMATCH')
        && error.caseId === caseId);
    }
  }
});

test('requires edition-context regression proof only on the fixed guide selector within the bounded request plan', async () => {
  const requestPlan = buildNativePrPreviewRequestPlan();
  const contract = NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming;
  const run = mock => runNativePrPreviewE2e({
    args: validArguments('--execute', '--allow-network'),
    expectedBackstageBookerOpenApiDocument: EXPECTED_BACKSTAGE_BOOKER_OPENAPI_DOCUMENT,
    fetchImpl: mock.fetchImpl, localGitState: LOCAL_GIT_STATE,
    monotonicNow: mock.monotonicNow,
  });
  const result = await run(buildMockFetch(requestPlan));
  const editionChecks = result.checks.filter(check => check.gamingEditionContextRegressionsVerified);
  assert.equal(editionChecks.length, 1);
  assert.equal(editionChecks[0].caseId, 'gaming-query-guide');
  assert.equal(editionChecks[0].gamingEditionContextRegressionsProofVersion,
    'gaming-edition-context-regressions/v1');
  assert.equal(editionChecks[0].gamingEditionContextRegressionsProofScope,
    'pure-request-source-identity-applicability');
  assert.deepEqual(editionChecks[0].gamingEditionContextRegressionsCases, [
    'ordinary-no-edition-samurai', 'attributed-source-edition', 'negated-named-expansion',
    'equipment-vs-online-maintenance', 'acquired-available-only-dlc', 'platform-alias-applicability',
  ]);
  assert.equal(editionChecks[0].gamingHybridKnowledgeVerified, true);
  assert.equal(result.summary.requestsMade, 173);
  assert.equal(result.limits.maxRequests, 173);
  assert.equal(result.limits.maxResponseBytes, 65_536);
  assert.equal(result.limits.maxAggregateResponseBytes, 524_288);
  assert.equal(result.limits.totalTimeoutMs, 60_000);
  const controls = [
    ...[undefined, 'gaming-edition-context-regressions/v0', 'gaming-edition-context-regressions/unknown']
      .map(proof => ({ caseId: 'gaming-query-guide', proof })),
    ...['gaming-query-build', 'gaming-query-meta', 'gaming-query-mode-required',
      'gaming-query-operational-guard', 'worker-gaming-canary-denied', 'web-readiness-initial']
      .map(caseId => ({ caseId, proof: contract.editionContextRegressionsProofVersion })),
  ];
  for (const control of controls) {
    const mock = buildMockFetch(requestPlan, requestCase => {
      if (requestCase.caseId !== control.caseId) return undefined;
      const body = responseBodyForCase(requestCase);
      const headers = responseHeadersForCase(requestCase, Buffer.byteLength(body));
      if (control.proof === undefined) delete headers[contract.editionContextRegressionsProofHeader];
      else headers[contract.editionContextRegressionsProofHeader] = control.proof;
      const response = new Response(body, { headers, status: requestCase.expectedStatus });
      Object.defineProperty(response, 'url', { value: `${requestCase.role === 'worker' ? WORKER_BASE_URL : WEB_BASE_URL}${requestCase.path}` });
      return response;
    });
    await assert.rejects(run(mock), error => error instanceof NativePrPreviewE2eError
      && error.code === 'NATIVE_PR_PREVIEW_GAMING_EDITION_CONTEXT_REGRESSIONS_PROOF_INVALID'
      && error.caseId === control.caseId);
  }
});

test('requires v2 discovery protocol and evidence proofs only on the fixed guide selector', async () => {
  const requestPlan = buildNativePrPreviewRequestPlan();
  const contract = NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming;
  const run = mock => runNativePrPreviewE2e({
    args: validArguments('--execute', '--allow-network'),
    expectedBackstageBookerOpenApiDocument: EXPECTED_BACKSTAGE_BOOKER_OPENAPI_DOCUMENT,
    fetchImpl: mock.fetchImpl, localGitState: LOCAL_GIT_STATE,
    monotonicNow: mock.monotonicNow,
  });
  const result = await run(buildMockFetch(requestPlan));
  const guide = result.checks.find(check => check.caseId === 'gaming-query-guide');
  assert.equal(guide.gamingDiscoveryRecoveryProtocolVerified, true);
  assert.equal(guide.gamingDiscoveryRecoveryProtocolProofVersion, contract.discoveryRecoveryProtocolProofVersion);
  assert.equal(guide.gamingDiscoveryRecoveryProtocolProofScope, 'pure-v2-schema-attempt-policy');
  assert.equal(guide.gamingDiscoveryRecoveryEvidenceVerified, true);
  assert.equal(guide.gamingDiscoveryRecoveryEvidenceProofVersion, contract.discoveryRecoveryEvidenceProofVersion);
  assert.equal(guide.gamingDiscoveryRecoveryEvidenceProofScope, 'pure-v2-requirement-structural-evidence');
  assert.equal(result.checks.length, 173);
  for (const [header, version, code] of [
    [contract.discoveryRecoveryProtocolProofHeader, contract.discoveryRecoveryProtocolProofVersion,
      'NATIVE_PR_PREVIEW_GAMING_DISCOVERY_RECOVERY_PROTOCOL_PROOF_INVALID'],
    [contract.discoveryRecoveryEvidenceProofHeader, contract.discoveryRecoveryEvidenceProofVersion,
      'NATIVE_PR_PREVIEW_GAMING_DISCOVERY_RECOVERY_EVIDENCE_PROOF_INVALID'],
  ]) {
    const controls = [
      ...[undefined, 'gaming-discovery-recovery/stale', 'gaming-discovery-recovery/unknown']
        .map(proof => ({ caseId: 'gaming-query-guide', proof })),
      ...['gaming-query-build', 'gaming-query-meta', 'gaming-query-mode-required',
        'gaming-query-operational-guard', 'worker-gaming-canary-denied', 'web-readiness-initial']
        .map(caseId => ({ caseId, proof: version })),
    ];
    for (const control of controls) {
      const mock = buildMockFetch(requestPlan, requestCase => {
        if (requestCase.caseId !== control.caseId) return undefined;
        const body = responseBodyForCase(requestCase);
        const headers = responseHeadersForCase(requestCase, Buffer.byteLength(body));
        if (control.proof === undefined) delete headers[header];
        else headers[header] = control.proof;
        const response = new Response(body, { headers, status: requestCase.expectedStatus });
        Object.defineProperty(response, 'url', { value: `${requestCase.role === 'worker' ? WORKER_BASE_URL : WEB_BASE_URL}${requestCase.path}` });
        return response;
      });
      await assert.rejects(run(mock), error => error instanceof NativePrPreviewE2eError
        && error.code === code && error.caseId === control.caseId);
    }
  }
});

test('requires large-source execution proof only on the fixed guide selector without changing its response', async () => {
  const requestPlan = buildNativePrPreviewRequestPlan();
  const contract = NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming;
  const run = mock => runNativePrPreviewE2e({
    args: validArguments('--execute', '--allow-network'),
    expectedBackstageBookerOpenApiDocument: EXPECTED_BACKSTAGE_BOOKER_OPENAPI_DOCUMENT,
    fetchImpl: mock.fetchImpl, localGitState: LOCAL_GIT_STATE, monotonicNow: mock.monotonicNow,
  });
  const result = await run(buildMockFetch(requestPlan));
  const guide = result.checks.find(check => check.caseId === 'gaming-query-guide');
  assert.equal(guide.gamingLargeSourceVerified, true);
  assert.equal(guide.gamingLargeSourceProofVersion, 'gaming-large-source/v1');
  assert.equal(guide.gamingLargeSourceProofScope, 'pure-synthetic-large-source-selection-coverage-artifact');
  assert.deepEqual(guide.gamingLargeSourceCases, [...contract.largeSourceCases]);
  assert.equal(result.checks.filter(check => check.gamingLargeSourceVerified).length, 1);
  const controls = [
    ...[undefined, 'gaming-large-source/v0', 'gaming-large-source/unknown']
      .map(proof => ({ caseId: 'gaming-query-guide', proof })),
    ...['gaming-query-build', 'gaming-query-meta', 'gaming-query-closed-schema',
      'gaming-query-unsupported-action', 'gaming-query-mode-required',
      'gaming-query-operational-guard', 'worker-gaming-canary-denied', 'web-readiness-initial']
      .map(caseId => ({ caseId, proof: contract.largeSourceProofVersion })),
  ];
  for (const control of controls) {
    const mock = buildMockFetch(requestPlan, requestCase => {
      if (requestCase.caseId !== control.caseId) return undefined;
      const body = responseBodyForCase(requestCase);
      const headers = responseHeadersForCase(requestCase, Buffer.byteLength(body));
      if (control.proof === undefined) delete headers[contract.largeSourceProofHeader];
      else headers[contract.largeSourceProofHeader] = control.proof;
      const response = new Response(body, { headers, status: requestCase.expectedStatus });
      Object.defineProperty(response, 'url', { value: `${requestCase.role === 'worker' ? WORKER_BASE_URL : WEB_BASE_URL}${requestCase.path}` });
      return response;
    });
    await assert.rejects(run(mock), error => error instanceof NativePrPreviewE2eError
      && error.code === 'NATIVE_PR_PREVIEW_GAMING_LARGE_SOURCE_PROOF_INVALID'
      && error.caseId === control.caseId);
    assert.equal(mock.requestCount, requestPlan.findIndex(item => item.caseId === control.caseId) + 1);
  }
});

test('requires live-source regression execution proof only on the fixed guide selector', async () => {
  const requestPlan = buildNativePrPreviewRequestPlan();
  const contract = NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming;
  const run = mock => runNativePrPreviewE2e({
    args: validArguments('--execute', '--allow-network'),
    expectedBackstageBookerOpenApiDocument: EXPECTED_BACKSTAGE_BOOKER_OPENAPI_DOCUMENT,
    fetchImpl: mock.fetchImpl, localGitState: LOCAL_GIT_STATE, monotonicNow: mock.monotonicNow,
  });
  const result = await run(buildMockFetch(requestPlan));
  const guide = result.checks.find(check => check.caseId === 'gaming-query-guide');
  assert.equal(guide.gamingLiveSourceValidationVerified, true);
  assert.equal(guide.gamingLiveSourceValidationProofVersion, 'gaming-live-source-validation/v1');
  assert.equal(guide.gamingLiveSourceValidationProofScope, 'pure-synthetic-identity-structural-extraction');
  assert.deepEqual(guide.gamingLiveSourceValidationCases, [...contract.liveSourceValidationCases]);
  assert.equal(result.checks.filter(check => check.gamingLiveSourceValidationVerified).length, 1);
  const controls = [
    ...[undefined, 'gaming-live-source-validation/v0', 'gaming-live-source-validation/unknown']
      .map(proof => ({ caseId: 'gaming-query-guide', proof })),
    ...['gaming-query-build', 'gaming-query-meta', 'worker-gaming-canary-denied', 'web-readiness-initial']
      .map(caseId => ({ caseId, proof: contract.liveSourceValidationProofVersion })),
  ];
  for (const control of controls) {
    const mock = buildMockFetch(requestPlan, requestCase => {
      if (requestCase.caseId !== control.caseId) return undefined;
      const body = responseBodyForCase(requestCase);
      const headers = responseHeadersForCase(requestCase, Buffer.byteLength(body));
      if (control.proof === undefined) delete headers[contract.liveSourceValidationProofHeader];
      else headers[contract.liveSourceValidationProofHeader] = control.proof;
      const response = new Response(body, { headers, status: requestCase.expectedStatus });
      Object.defineProperty(response, 'url', { value: `${requestCase.role === 'worker' ? WORKER_BASE_URL : WEB_BASE_URL}${requestCase.path}` });
      return response;
    });
    await assert.rejects(run(mock), error => error instanceof NativePrPreviewE2eError
      && error.code === 'NATIVE_PR_PREVIEW_GAMING_LIVE_SOURCE_VALIDATION_PROOF_INVALID'
      && error.caseId === control.caseId);
    assert.equal(mock.requestCount, requestPlan.findIndex(item => item.caseId === control.caseId) + 1);
  }
});

test('requires Gaming execution-budget proof only on the fixed guide selector and retains its exact safe body', async () => {
  const requestPlan = buildNativePrPreviewRequestPlan();
  const contract = NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming;
  const proofCode = 'NATIVE_PR_PREVIEW_GAMING_EXECUTION_BUDGET_PROOF_INVALID';
  const mutations = [
    ...[undefined, 'gaming-execution-budget/v0', 'gaming-execution-budget/unknown']
      .map(version => ({ caseId: 'gaming-query-guide', code: proofCode, mutate(value) {
        if (version === undefined) delete value.headers[contract.executionBudgetProofHeader];
        else value.headers[contract.executionBudgetProofHeader] = version;
      } })),
    ...['gaming-query-build', 'gaming-query-meta', 'gaming-query-mode-required',
      'gaming-query-operational-guard', 'worker-gaming-canary-denied', 'web-readiness-initial']
      .map(caseId => ({ caseId, code: proofCode, mutate(value) {
        value.headers[contract.executionBudgetProofHeader] = contract.executionBudgetProofVersion;
      } })),
    { caseId: 'gaming-query-guide', code: 'NATIVE_PR_PREVIEW_BODY_MISMATCH', mutate(value) {
      value.body.executionBudget = { mcpOperationTimeoutMs: 60_000, pipelineTimeoutMs: 50_000 };
    } },
    { caseId: 'gaming-query-guide', code: 'NATIVE_PR_PREVIEW_BODY_MISMATCH', mutate(value) {
      value.body.result.data.sources = [{ url: 'https://unapproved.example.invalid/guide' }];
    } },
  ];
  for (const mutation of mutations) {
    const mock = buildMockFetch(requestPlan, requestCase => {
      if (requestCase.caseId !== mutation.caseId) return undefined;
      const originalBody = responseBodyForCase(requestCase);
      const value = {
        body: requestCase.expectedType === 'not-found' ? originalBody : JSON.parse(originalBody),
        headers: responseHeadersForCase(requestCase, Buffer.byteLength(originalBody)),
      };
      mutation.mutate(value);
      const body = typeof value.body === 'string' ? value.body : JSON.stringify(value.body);
      if (requestCase.boundedResponse) value.headers['x-response-bytes'] = String(Buffer.byteLength(body));
      const response = new Response(body, { headers: value.headers, status: requestCase.expectedStatus });
      Object.defineProperty(response, 'url', { value: `${requestCase.role === 'worker' ? WORKER_BASE_URL : WEB_BASE_URL}${requestCase.path}` });
      return response;
    });
    await assert.rejects(runNativePrPreviewE2e({
      args: validArguments('--execute', '--allow-network'),
      expectedBackstageBookerOpenApiDocument: EXPECTED_BACKSTAGE_BOOKER_OPENAPI_DOCUMENT,
      fetchImpl: mock.fetchImpl, localGitState: LOCAL_GIT_STATE, monotonicNow: mock.monotonicNow,
    }), error => error instanceof NativePrPreviewE2eError
      && error.code === mutation.code && error.caseId === mutation.caseId,
    `${mutation.caseId}: ${mutation.code}`);
    // Verification stops on the failed response without retrying or making later requests.
    assert.equal(mock.requestCount, requestPlan.findIndex(item => item.caseId === mutation.caseId) + 1);
  }
});

test('rejects missing synthetic provenance and correlation or security header drift', async () => {
  const requestPlan = buildNativePrPreviewRequestPlan();
  const cases = [
    {
      caseId: 'web-readiness-initial',
      code: 'NATIVE_PR_PREVIEW_IOS_DEVICE_POLICY_PROOF_INVALID',
      mutate(headers) {
        delete headers[NATIVE_PR_PREVIEW_E2E_CONTRACT.iosDevicePolicy.proofHeader];
      },
    },
    {
      caseId: 'web-readiness-final',
      code: 'NATIVE_PR_PREVIEW_IOS_DEVICE_POLICY_PROOF_INVALID',
      mutate(headers) {
        headers[NATIVE_PR_PREVIEW_E2E_CONTRACT.iosDevicePolicy.proofHeader] = 'ios-device-policy/unverified';
      },
    },
    {
      caseId: 'worker-readiness-initial',
      code: 'NATIVE_PR_PREVIEW_WORKER_BUDGET_READINESS_PROOF_INVALID',
      mutate(headers) {
        delete headers[
          NATIVE_PR_PREVIEW_E2E_CONTRACT.workerBudgetReadiness.proofHeader
        ];
      },
    },
    {
      caseId: 'gaming-canary-success',
      code: 'NATIVE_PR_PREVIEW_SYNTHETIC_MARKER_MISSING',
      mutate(headers) {
        delete headers[
          NATIVE_PR_PREVIEW_E2E_CONTRACT.syntheticResponseHeader.name
        ];
      },
    },
    {
      caseId: 'gaming-query-guide',
      code: 'NATIVE_PR_PREVIEW_GAMING_ARCHIVE_GROUNDING_PROOF_INVALID',
      mutate(headers) {
        delete headers[NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming.proofHeader];
      },
    },
    {
      caseId: 'gaming-query-guide',
      code: 'NATIVE_PR_PREVIEW_GAMING_ARCHIVE_GROUNDING_PROOF_INVALID',
      mutate(headers) {
        headers[NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming.proofHeader] =
          'gaming-archive-grounding/drifted';
      },
    },
    {
      caseId: 'gaming-query-guide',
      code: 'NATIVE_PR_PREVIEW_GAMING_DOCUMENT_INGESTION_PROOF_INVALID',
      mutate(headers) {
        delete headers[NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming.documentProofHeader];
      },
    },
    {
      caseId: 'gaming-query-guide',
      code: 'NATIVE_PR_PREVIEW_GAMING_DURABLE_RAG_PROOF_INVALID',
      mutate(headers) {
        delete headers[NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming.durableRagProofHeader];
      },
    },
    {
      caseId: 'gaming-query-guide',
      code: 'NATIVE_PR_PREVIEW_GAMING_DURABLE_RAG_PROOF_INVALID',
      mutate(headers) {
        headers[NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming.durableRagProofHeader] = 'gaming-durable-rag/drifted';
      },
    },
    {
      caseId: 'gaming-query-guide',
      code: 'NATIVE_PR_PREVIEW_GAMING_GUIDE_ASSISTANCE_PROOF_INVALID',
      mutate(headers) {
        delete headers[NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming.guideAssistanceProofHeader];
      },
    },
    {
      caseId: 'gaming-query-guide',
      code: 'NATIVE_PR_PREVIEW_GAMING_GUIDE_ASSISTANCE_PROOF_INVALID',
      mutate(headers) {
        headers[NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming.guideAssistanceProofHeader] = 'gaming-guide-assistance/drifted';
      },
    },
    {
      caseId: 'gaming-query-guide',
      code: 'NATIVE_PR_PREVIEW_GAMING_PROGRESS_RECOVERY_PROOF_INVALID',
      mutate(headers) {
        delete headers[NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming.progressRecoveryProofHeader];
      },
    },
    {
      caseId: 'gaming-query-guide',
      code: 'NATIVE_PR_PREVIEW_GAMING_PROGRESS_RECOVERY_PROOF_INVALID',
      mutate(headers) {
        headers[NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming.progressRecoveryProofHeader] = 'gaming-progress-recovery/drifted';
      },
    },
    {
      caseId: 'gaming-query-guide',
      code: 'NATIVE_PR_PREVIEW_GAMING_HYBRID_KNOWLEDGE_PROOF_INVALID',
      mutate(headers) {
        delete headers[NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming.hybridKnowledgeProofHeader];
      },
    },
    {
      caseId: 'gaming-query-guide',
      code: 'NATIVE_PR_PREVIEW_GAMING_HYBRID_KNOWLEDGE_PROOF_INVALID',
      mutate(headers) {
        headers[NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming.hybridKnowledgeProofHeader] = 'gaming-hybrid-knowledge/drifted';
      },
    },
    {
      caseId: 'gaming-query-guide',
      code: 'NATIVE_PR_PREVIEW_GAMING_SOURCE_ACQUISITION_PROOF_INVALID',
      mutate(headers) {
        delete headers[NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming.sourceAcquisitionProofHeader];
      },
    },
    {
      caseId: 'gaming-query-guide',
      code: 'NATIVE_PR_PREVIEW_GAMING_SOURCE_ACQUISITION_PROOF_INVALID',
      mutate(headers) {
        headers[NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming.sourceAcquisitionProofHeader] = 'gaming-source-acquisition/drifted';
      },
    },
    {
      caseId: 'gaming-query-guide',
      code: 'NATIVE_PR_PREVIEW_GAMING_STRUCTURED_EVIDENCE_PROOF_INVALID',
      mutate(headers) {
        delete headers[NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming.structuredEvidenceProofHeader];
      },
    },
    {
      caseId: 'gaming-query-guide',
      code: 'NATIVE_PR_PREVIEW_GAMING_STRUCTURED_EVIDENCE_PROOF_INVALID',
      mutate(headers) {
        headers[NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming.structuredEvidenceProofHeader] = 'gaming-structured-evidence/drifted';
      },
    },
    {
      caseId: 'gaming-query-guide',
      code: 'NATIVE_PR_PREVIEW_GAMING_BASE_GAME_SCOPE_PROOF_INVALID',
      mutate(headers) {
        delete headers[NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming.baseGameScopeProofHeader];
      },
    },
    {
      caseId: 'gaming-query-guide',
      code: 'NATIVE_PR_PREVIEW_GAMING_BASE_GAME_SCOPE_PROOF_INVALID',
      mutate(headers) {
        headers[NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming.baseGameScopeProofHeader] = 'gaming-base-game-scope/drifted';
      },
    },
    ...['gaming-query-build', 'gaming-query-meta', 'gaming-query-mode-required',
      'worker-gaming-canary-denied', 'web-readiness-initial'].map(caseId => ({
      caseId,
      code: 'NATIVE_PR_PREVIEW_GAMING_BASE_GAME_SCOPE_PROOF_INVALID',
      mutate(headers) {
        headers[NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming.baseGameScopeProofHeader] = 'gaming-base-game-scope/v1';
      },
    })),
    {
      caseId: 'gaming-query-guide',
      code: 'NATIVE_PR_PREVIEW_GAMING_CURRENTNESS_PROOF_INVALID',
      mutate(headers) {
        delete headers[NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming.currentnessProofHeader];
      },
    },
    {
      caseId: 'gaming-query-guide',
      code: 'NATIVE_PR_PREVIEW_GAMING_CURRENTNESS_PROOF_INVALID',
      mutate(headers) {
        headers[NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming.currentnessProofHeader] = 'gaming-currentness/drifted';
      },
    },
    {
      caseId: 'gaming-query-guide',
      code: 'NATIVE_PR_PREVIEW_GAMING_CURRENTNESS_CONTINUATION_PROOF_INVALID',
      mutate(headers) {
        delete headers[NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming.currentnessContinuationProofHeader];
      },
    },
    {
      caseId: 'gaming-query-guide',
      code: 'NATIVE_PR_PREVIEW_GAMING_CURRENTNESS_CONTINUATION_PROOF_INVALID',
      mutate(headers) {
        headers[NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming.currentnessContinuationProofHeader] = 'gaming-currentness-continuation/drifted';
      },
    },
    {
      caseId: 'gaming-query-guide',
      code: 'NATIVE_PR_PREVIEW_GAMING_ADVISORY_FRESHNESS_PROOF_INVALID',
      mutate(headers) {
        delete headers[NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming.advisoryFreshnessProofHeader];
      },
    },
    {
      caseId: 'gaming-query-guide',
      code: 'NATIVE_PR_PREVIEW_GAMING_ADVISORY_FRESHNESS_PROOF_INVALID',
      mutate(headers) {
        headers[NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming.advisoryFreshnessProofHeader] = 'gaming-advisory-freshness/drifted';
      },
    },
    {
      caseId: 'gaming-query-guide',
      code: 'NATIVE_PR_PREVIEW_GAMING_CLEAR_PROOF_INVALID',
      mutate(headers) {
        delete headers[NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming.clearProofHeader];
      },
    },
    {
      caseId: 'gaming-query-guide',
      code: 'NATIVE_PR_PREVIEW_GAMING_GENERATION_BUDGET_PROOF_INVALID',
      mutate(headers) {
        delete headers[NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming.generationBudgetProofHeader];
      },
    },
    {
      caseId: 'gaming-query-guide',
      code: 'NATIVE_PR_PREVIEW_GAMING_GENERATION_BUDGET_PROOF_INVALID',
      mutate(headers) {
        headers[NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming.generationBudgetProofHeader] = 'gaming-generation-budget/drifted';
      },
    },
    {
      caseId: 'gaming-query-guide',
      code: 'NATIVE_PR_PREVIEW_GAMING_CLEAR_PROOF_INVALID',
      mutate(headers) {
        headers[NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming.clearProofHeader] = 'gaming-clear/drifted';
      },
    },
    {
      caseId: 'gaming-query-guide',
      code: 'NATIVE_PR_PREVIEW_GAMING_DOCUMENT_INGESTION_PROOF_INVALID',
      mutate(headers) {
        headers[NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming.documentProofHeader] =
          'gaming-document-ingestion/drifted';
      },
    },
    {
      caseId: 'gaming-query-guide',
      code: 'NATIVE_PR_PREVIEW_GAMING_GUIDE_RESPONSE_PROOF_INVALID',
      mutate(headers) {
        delete headers[NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming.responseProofHeader];
      },
    },
    {
      caseId: 'gaming-query-guide',
      code: 'NATIVE_PR_PREVIEW_GAMING_GUIDE_RESPONSE_PROOF_INVALID',
      mutate(headers) {
        headers[NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming.responseProofHeader] =
          'gaming-guide-response/drifted';
      },
    },
    {
      caseId: 'self-heal-approval-denied-outcomes',
      code: 'NATIVE_PR_PREVIEW_SYNTHETIC_MARKER_MISSING',
      mutate(headers) {
        delete headers[
          NATIVE_PR_PREVIEW_E2E_CONTRACT.syntheticResponseHeader.name
        ];
      },
    },
    {
      caseId: 'backstage-saved-storyline-projection',
      code: 'NATIVE_PR_PREVIEW_SYNTHETIC_MARKER_MISSING',
      mutate(headers) {
        delete headers[
          NATIVE_PR_PREVIEW_E2E_CONTRACT.syntheticResponseHeader.name
        ];
      },
    },
    {
      caseId: 'backstage-generation-route-budget',
      code: 'NATIVE_PR_PREVIEW_BACKSTAGE_QUEUE_WAIT_POLICY_PROOF_INVALID',
      mutate(headers) {
        delete headers[
          NATIVE_PR_PREVIEW_E2E_CONTRACT.backstageGeneration.proofHeaders
            .queueWaitPolicyVersion
        ];
      },
    },
    {
      caseId: 'backstage-generation-route-budget',
      code: 'NATIVE_PR_PREVIEW_BACKSTAGE_QUEUE_WAIT_POLICY_PROOF_INVALID',
      mutate(headers) {
        headers[
          NATIVE_PR_PREVIEW_E2E_CONTRACT.backstageGeneration.proofHeaders
            .queueWaitPolicyVersion
        ] = 'backstage-booker-queue-wait-policy/drifted';
      },
    },
    {
      caseId: 'backstage-generation-route-budget',
      code: 'NATIVE_PR_PREVIEW_TRINITY_REASONING_POLICY_PROOF_INVALID',
      mutate(headers) {
        delete headers[
          NATIVE_PR_PREVIEW_E2E_CONTRACT.backstageGeneration.proofHeaders
            .trinityReasoningPolicyVersion
        ];
      },
    },
    {
      caseId: 'backstage-generation-route-budget',
      code: 'NATIVE_PR_PREVIEW_TRINITY_REASONING_POLICY_PROOF_INVALID',
      mutate(headers) {
        headers[
          NATIVE_PR_PREVIEW_E2E_CONTRACT.backstageGeneration.proofHeaders
            .trinityReasoningPolicyVersion
        ] = 'trinity-reasoning-provider-policy/drifted';
      },
    },
    {
      caseId: 'backstage-generation-route-budget',
      code: 'NATIVE_PR_PREVIEW_GPT6_REASONING_POLICY_PROOF_INVALID',
      mutate(headers) {
        delete headers[
          NATIVE_PR_PREVIEW_E2E_CONTRACT.backstageGeneration.proofHeaders
            .gpt6ReasoningPolicyVersion
        ];
      },
    },
    {
      caseId: 'backstage-generation-route-budget',
      code: 'NATIVE_PR_PREVIEW_GPT6_REASONING_POLICY_PROOF_INVALID',
      mutate(headers) {
        headers[
          NATIVE_PR_PREVIEW_E2E_CONTRACT.backstageGeneration.proofHeaders
            .gpt6ReasoningPolicyVersion
        ] = 'gpt6-reasoning-policy/drifted';
      },
    },
    {
      caseId: 'backstage-generation-review-completion',
      code: 'NATIVE_PR_PREVIEW_BACKSTAGE_CLEAR_POLICY_PROOF_INVALID',
      mutate(headers) {
        delete headers[
          NATIVE_PR_PREVIEW_E2E_CONTRACT.backstageGeneration.proofHeaders
            .clearPolicyVersion
        ];
      },
    },
    {
      caseId: 'backstage-generation-compact-retry',
      code: 'NATIVE_PR_PREVIEW_BACKSTAGE_CLEAR_POLICY_PROOF_INVALID',
      mutate(headers) {
        headers[
          NATIVE_PR_PREVIEW_E2E_CONTRACT.backstageGeneration.proofHeaders
            .clearPolicyVersion
        ] = 'backstage-booker-clear-generation/drifted';
      },
    },
    {
      caseId: 'backstage-generation-compact-retry',
      code:
        'NATIVE_PR_PREVIEW_BACKSTAGE_OUTPUT_CAPACITY_PRESENTATION_PROOF_INVALID',
      mutate(headers) {
        delete headers[
          NATIVE_PR_PREVIEW_E2E_CONTRACT.backstageGeneration.proofHeaders
            .outputCapacityPresentationVersion
        ];
      },
    },
    {
      caseId: 'backstage-generation-production-output-contracts',
      code:
        'NATIVE_PR_PREVIEW_BACKSTAGE_OUTPUT_CAPACITY_PRESENTATION_PROOF_INVALID',
      mutate(headers) {
        headers[
          NATIVE_PR_PREVIEW_E2E_CONTRACT.backstageGeneration.proofHeaders
            .outputCapacityPresentationVersion
        ] = 'backstage-booker-output-capacity-presentation/drifted';
      },
    },
    {
      caseId: 'backstage-generation-output-admission',
      code: 'NATIVE_PR_PREVIEW_BACKSTAGE_OUTPUT_ADMISSION_PROOF_INVALID',
      mutate(headers) {
        delete headers[
          NATIVE_PR_PREVIEW_E2E_CONTRACT.backstageGeneration.proofHeaders
            .outputAdmissionVersion
        ];
      },
    },
    {
      caseId: 'backstage-generation-output-admission',
      code: 'NATIVE_PR_PREVIEW_BACKSTAGE_OUTPUT_ADMISSION_PROOF_INVALID',
      mutate(headers) {
        headers[
          NATIVE_PR_PREVIEW_E2E_CONTRACT.backstageGeneration.proofHeaders
            .outputAdmissionVersion
        ] = 'backstage-booker-output-admission/drifted';
      },
    },
    {
      caseId: 'backstage-generation-notion-sync-phase-a',
      code:
        'NATIVE_PR_PREVIEW_BACKSTAGE_NOTION_SYNC_PHASE_A_PROOF_INVALID',
      mutate(headers) {
        delete headers[
          NATIVE_PR_PREVIEW_E2E_CONTRACT.backstageGeneration.proofHeaders
            .notionSyncPhaseAVersion
        ];
      },
    },
    {
      caseId: 'backstage-generation-notion-sync-phase-a',
      code:
        'NATIVE_PR_PREVIEW_BACKSTAGE_NOTION_SYNC_PHASE_A_PROOF_INVALID',
      mutate(headers) {
        headers[
          NATIVE_PR_PREVIEW_E2E_CONTRACT.backstageGeneration.proofHeaders
            .notionSyncPhaseAVersion
        ] = 'backstage-notion-sync-phase-a/drifted';
      },
    },
    {
      caseId: 'backstage-generation-notion-sync-phase-a',
      code:
        'NATIVE_PR_PREVIEW_BACKSTAGE_NOTION_WRITER_CAPACITY_RELEASE_PROOF_INVALID',
      mutate(headers) {
        delete headers[
          NATIVE_PR_PREVIEW_E2E_CONTRACT.backstageGeneration.proofHeaders
            .notionWriterCapacityReleaseVersion
        ];
      },
    },
    {
      caseId: 'backstage-generation-notion-sync-phase-a',
      code:
        'NATIVE_PR_PREVIEW_BACKSTAGE_NOTION_WRITER_CAPACITY_RELEASE_PROOF_INVALID',
      mutate(headers) {
        headers[
          NATIVE_PR_PREVIEW_E2E_CONTRACT.backstageGeneration.proofHeaders
            .notionWriterCapacityReleaseVersion
        ] = 'backstage-notion-writer-capacity-release/drifted';
      },
    },
    {
      caseId: 'backstage-generation-authority-readiness',
      code: 'NATIVE_PR_PREVIEW_BACKSTAGE_AUTHORITY_READINESS_PROOF_INVALID',
      mutate(headers) {
        delete headers[
          NATIVE_PR_PREVIEW_E2E_CONTRACT.backstageGeneration.proofHeaders
            .authorityReadinessVersion
        ];
      },
    },
    {
      caseId: 'backstage-generation-authority-readiness',
      code: 'NATIVE_PR_PREVIEW_BACKSTAGE_AUTHORITY_READINESS_PROOF_INVALID',
      mutate(headers) {
        headers[
          NATIVE_PR_PREVIEW_E2E_CONTRACT.backstageGeneration.proofHeaders
            .authorityReadinessVersion
        ] = 'backstage-notion-authority-readiness/drifted';
      },
    },
    {
      caseId: 'backstage-generation-notion-authority-rag',
      code: 'NATIVE_PR_PREVIEW_BACKSTAGE_PARTITION_PROOF_INVALID',
      mutate(headers) {
        delete headers[
          NATIVE_PR_PREVIEW_E2E_CONTRACT.backstageGeneration.proofHeaders
            .partitionedAuthorityVersion
        ];
      },
    },
    {
      caseId: 'backstage-generation-notion-authority-rag',
      code: 'NATIVE_PR_PREVIEW_BACKSTAGE_PARTITION_PROOF_INVALID',
      mutate(headers) {
        headers[
          NATIVE_PR_PREVIEW_E2E_CONTRACT.backstageGeneration.proofHeaders
            .partitionedAuthorityVersion
        ] = 'backstage-notion-partitioned-authority/drifted';
      },
    },
    {
      caseId: 'backstage-generation-notion-authority-rag',
      code:
        'NATIVE_PR_PREVIEW_BACKSTAGE_PARTITION_CUTOVER_REPAIR_PROOF_INVALID',
      mutate(headers) {
        delete headers[
          NATIVE_PR_PREVIEW_E2E_CONTRACT.backstageGeneration.proofHeaders
            .partitionCutoverRepairVersion
        ];
      },
    },
    {
      caseId: 'backstage-generation-notion-authority-rag',
      code:
        'NATIVE_PR_PREVIEW_BACKSTAGE_PARTITION_CUTOVER_REPAIR_PROOF_INVALID',
      mutate(headers) {
        headers[
          NATIVE_PR_PREVIEW_E2E_CONTRACT.backstageGeneration.proofHeaders
            .partitionCutoverRepairVersion
        ] = 'backstage-notion-partition-cutover-repair/drifted';
      },
    },
    {
      caseId: 'backstage-generation-notion-authority-rag',
      code:
        'NATIVE_PR_PREVIEW_BACKSTAGE_NOTION_READ_DIAGNOSTICS_PROOF_INVALID',
      mutate(headers) {
        delete headers[
          NATIVE_PR_PREVIEW_E2E_CONTRACT.backstageGeneration.proofHeaders
            .notionReadDiagnosticsVersion
        ];
      },
    },
    {
      caseId: 'backstage-generation-notion-authority-rag',
      code:
        'NATIVE_PR_PREVIEW_BACKSTAGE_NOTION_READ_DIAGNOSTICS_PROOF_INVALID',
      mutate(headers) {
        headers[
          NATIVE_PR_PREVIEW_E2E_CONTRACT.backstageGeneration.proofHeaders
            .notionReadDiagnosticsVersion
        ] = 'backstage-notion-read-diagnostics/drifted';
      },
    },
    {
      caseId: 'backstage-generation-notion-authority-rag',
      code:
        'NATIVE_PR_PREVIEW_BACKSTAGE_NOTION_DATABASE_AUTHORITY_PROOF_INVALID',
      mutate(headers) {
        delete headers[
          NATIVE_PR_PREVIEW_E2E_CONTRACT.backstageGeneration.proofHeaders
            .notionDatabaseAuthorityVersion
        ];
      },
    },
    {
      caseId: 'backstage-generation-notion-authority-rag',
      code:
        'NATIVE_PR_PREVIEW_BACKSTAGE_NOTION_DATABASE_AUTHORITY_PROOF_INVALID',
      mutate(headers) {
        headers[
          NATIVE_PR_PREVIEW_E2E_CONTRACT.backstageGeneration.proofHeaders
            .notionDatabaseAuthorityVersion
        ] = 'backstage-notion-database-authority/drifted';
      },
    },
    {
      caseId: 'backstage-generation-notion-authority-rag',
      code:
        'NATIVE_PR_PREVIEW_BACKSTAGE_NOTION_PARENT_COMPATIBILITY_PROOF_INVALID',
      mutate(headers) {
        delete headers[
          NATIVE_PR_PREVIEW_E2E_CONTRACT.backstageGeneration.proofHeaders
            .notionParentCompatibilityVersion
        ];
      },
    },
    {
      caseId: 'backstage-generation-notion-authority-rag',
      code:
        'NATIVE_PR_PREVIEW_BACKSTAGE_NOTION_PARENT_COMPATIBILITY_PROOF_INVALID',
      mutate(headers) {
        headers[
          NATIVE_PR_PREVIEW_E2E_CONTRACT.backstageGeneration.proofHeaders
            .notionParentCompatibilityVersion
        ] = 'backstage-notion-parent-compatibility/drifted';
      },
    },
    {
      caseId: 'backstage-generation-partition-failure-telemetry',
      code:
        'NATIVE_PR_PREVIEW_BACKSTAGE_PARTITION_FAILURE_TELEMETRY_PROOF_INVALID',
      mutate(headers) {
        delete headers[
          NATIVE_PR_PREVIEW_E2E_CONTRACT.backstageGeneration.proofHeaders
            .partitionFailureTelemetryVersion
        ];
      },
    },
    {
      caseId: 'backstage-generation-managed-async-continuation',
      code: 'NATIVE_PR_PREVIEW_BACKSTAGE_MANAGED_ASYNC_PROOF_INVALID',
      mutate(headers) {
        delete headers[
          NATIVE_PR_PREVIEW_E2E_CONTRACT.backstageGeneration.proofHeaders
            .managedAsyncContinuationVersion
        ];
      },
    },
    {
      caseId: 'backstage-generation-protected-failure-no-fallback',
      code: 'NATIVE_PR_PREVIEW_BACKSTAGE_PROTECTED_NO_FALLBACK_PROOF_INVALID',
      mutate(headers) {
        delete headers[
          NATIVE_PR_PREVIEW_E2E_CONTRACT.backstageGeneration.proofHeaders
            .protectedFailureNoFallbackVersion
        ];
      },
    },
    {
      caseId: 'backstage-generation-protected-failure-no-fallback',
      code: 'NATIVE_PR_PREVIEW_BACKSTAGE_PROTECTED_NO_FALLBACK_PROOF_INVALID',
      mutate(headers) {
        headers[
          NATIVE_PR_PREVIEW_E2E_CONTRACT.backstageGeneration.proofHeaders
            .protectedFailureNoFallbackVersion
        ] = 'backstage-protected-failure-no-fallback/drifted';
      },
    },
    {
      caseId: 'backstage-generation-gpt-client-identity',
      code: 'NATIVE_PR_PREVIEW_BACKSTAGE_GPT_CLIENT_IDENTITY_PROOF_INVALID',
      mutate(headers) {
        delete headers[
          NATIVE_PR_PREVIEW_E2E_CONTRACT.backstageGeneration.proofHeaders
            .gptClientIdentityVersion
        ];
      },
    },
    {
      caseId: 'backstage-generation-gpt-client-identity',
      code: 'NATIVE_PR_PREVIEW_BACKSTAGE_GPT_CLIENT_IDENTITY_PROOF_INVALID',
      mutate(headers) {
        headers[
          NATIVE_PR_PREVIEW_E2E_CONTRACT.backstageGeneration.proofHeaders
            .gptClientIdentityVersion
        ] = 'backstage-booker-gpt-client-identity/drifted';
      },
    },
    {
      caseId: 'backstage-generation-managed-async-continuation',
      code: 'NATIVE_PR_PREVIEW_BACKSTAGE_MANAGED_ASYNC_PROOF_INVALID',
      mutate(headers) {
        headers[
          NATIVE_PR_PREVIEW_E2E_CONTRACT.backstageGeneration.proofHeaders
            .managedAsyncContinuationVersion
        ] = 'backstage-booker-managed-async-continuation/drifted';
      },
    },
    {
      caseId: 'dispatch-gpt-identifier-oversized',
      code: 'NATIVE_PR_PREVIEW_SYNTHETIC_MARKER_MISSING',
      mutate(headers) {
        delete headers[
          NATIVE_PR_PREVIEW_E2E_CONTRACT.syntheticResponseHeader.name
        ];
      },
    },
    {
      caseId: 'dispatch-gpt-identifier-oversized',
      code: 'NATIVE_PR_PREVIEW_NO_CACHE_MISSING',
      mutate(headers) {
        delete headers.pragma;
      },
    },
    {
      caseId: 'dispatch-gpt-identifier-oversized',
      code: 'NATIVE_PR_PREVIEW_DISPATCH_GPT_IDENTIFIER_PROOF_INVALID',
      mutate(headers) {
        delete headers[
          NATIVE_PR_PREVIEW_E2E_CONTRACT.dispatchGptIdentifier.proofHeaders
            .nextCalls
        ];
      },
    },
    {
      caseId: 'status-auth-before-parser',
      code: 'NATIVE_PR_PREVIEW_SYNTHETIC_MARKER_MISSING',
      mutate(headers) {
        delete headers[
          NATIVE_PR_PREVIEW_E2E_CONTRACT.syntheticResponseHeader.name
        ];
      },
    },
    {
      caseId: 'status-auth-before-parser',
      code: 'NATIVE_PR_PREVIEW_NO_CACHE_MISSING',
      mutate(headers) {
        delete headers.pragma;
      },
    },
    {
      caseId: 'status-auth-before-parser',
      code: 'NATIVE_PR_PREVIEW_STATUS_AUTH_BOUNDARY_PROOF_INVALID',
      mutate(headers) {
        delete headers[
          NATIVE_PR_PREVIEW_E2E_CONTRACT.statusAuthBoundary.proofHeaders
            .downstreamCalls
        ];
      },
    },
    {
      caseId: 'status-auth-before-parser',
      code: 'NATIVE_PR_PREVIEW_STATUS_AUTH_BOUNDARY_PROOF_INVALID',
      mutate(headers) {
        headers[
          NATIVE_PR_PREVIEW_E2E_CONTRACT.statusAuthBoundary.proofHeaders
            .authBeforeParser
        ] = 'false';
      },
    },
    {
      caseId: 'web-readiness-initial',
      code: 'NATIVE_PR_PREVIEW_CORRELATION_INVALID',
      mutate(headers) {
        headers['x-request-id'] = 'wrong-request-id';
      },
    },
    {
      caseId: 'web-readiness-initial',
      code: 'NATIVE_PR_PREVIEW_SECURITY_HEADERS_INVALID',
      mutate(headers) {
        delete headers['x-frame-options'];
      },
    },
    {
      caseId: 'gaming-source-ingestion-unauthorized',
      code: 'NATIVE_PR_PREVIEW_NO_CACHE_MISSING',
      mutate(headers) {
        delete headers.pragma;
      },
    },
  ];

  for (const testCase of cases) {
    const mock = buildMockFetch(requestPlan, (requestCase) => {
      if (requestCase.caseId !== testCase.caseId) {
        return undefined;
      }
      const body = responseBodyForCase(requestCase);
      const headers = responseHeadersForCase(
        requestCase,
        Buffer.byteLength(body ?? '')
      );
      testCase.mutate(headers);
      const response = new Response(body, {
        headers,
        status: requestCase.expectedStatus,
      });
      Object.defineProperty(response, 'url', {
        value: `${
          requestCase.role === 'worker' ? WORKER_BASE_URL : WEB_BASE_URL
        }${requestCase.path}`,
      });
      return response;
    });

    await assert.rejects(
      runNativePrPreviewE2e({
        args: validArguments('--execute', '--allow-network'),
        expectedBackstageBookerOpenApiDocument:
          EXPECTED_BACKSTAGE_BOOKER_OPENAPI_DOCUMENT,
        fetchImpl: mock.fetchImpl,
        localGitState: LOCAL_GIT_STATE,
        monotonicNow: mock.monotonicNow,
      }),
      (error) =>
        error instanceof NativePrPreviewE2eError
        && error.code === testCase.code
        && error.caseId === testCase.caseId
    );
  }
});

test('rejects a padded Backstage generation response beyond the contained app ceiling', async () => {
  const requestPlan = buildNativePrPreviewRequestPlan();
  const caseId = 'backstage-generation-output-admission';
  const mock = buildMockFetch(requestPlan, (requestCase) => {
    if (requestCase.caseId !== caseId) {
      return undefined;
    }
    const exactBody = responseBodyForCase(requestCase);
    const paddingLength =
      NATIVE_PR_PREVIEW_E2E_CONTRACT.backstageGeneration.maxResponseBytes
      - Buffer.byteLength(exactBody)
      + 1;
    const body = `${exactBody}${' '.repeat(paddingLength)}`;
    const response = new Response(body, {
      headers: responseHeadersForCase(requestCase, Buffer.byteLength(body)),
      status: requestCase.expectedStatus,
    });
    Object.defineProperty(response, 'url', {
      value: `${WEB_BASE_URL}${requestCase.path}`,
    });
    return response;
  });

  await assert.rejects(
    runNativePrPreviewE2e({
      args: validArguments('--execute', '--allow-network'),
      expectedBackstageBookerOpenApiDocument:
        EXPECTED_BACKSTAGE_BOOKER_OPENAPI_DOCUMENT,
      fetchImpl: mock.fetchImpl,
      localGitState: LOCAL_GIT_STATE,
      monotonicNow: mock.monotonicNow,
    }),
    (error) =>
      error instanceof NativePrPreviewE2eError
      && error.code
        === 'NATIVE_PR_PREVIEW_BACKSTAGE_GENERATION_RESPONSE_TOO_LARGE'
      && error.caseId === caseId
  );
});

test('rejects dispatch identifier reflection and invalid timestamp evidence', async () => {
  const requestPlan = buildNativePrPreviewRequestPlan();
  for (const testCase of [
    {
      code: 'NATIVE_PR_PREVIEW_DISPATCH_GPT_IDENTIFIER_REFLECTION',
      mutate(body) {
        body.action =
          NATIVE_PR_PREVIEW_E2E_CONTRACT.dispatchGptIdentifier.actionMarker;
      },
    },
    {
      code: 'NATIVE_PR_PREVIEW_DISPATCH_GPT_IDENTIFIER_TIMESTAMP_INVALID',
      mutate(body) {
        body._route.timestamp = 'not-a-timestamp';
      },
    },
  ]) {
    const mock = buildMockFetch(requestPlan, (requestCase) => {
      if (requestCase.caseId !== 'dispatch-gpt-identifier-oversized') {
        return undefined;
      }
      const parsedBody = JSON.parse(responseBodyForCase(requestCase));
      testCase.mutate(parsedBody);
      const body = JSON.stringify(parsedBody);
      const response = new Response(body, {
        headers: responseHeadersForCase(requestCase, Buffer.byteLength(body)),
        status: requestCase.expectedStatus,
      });
      Object.defineProperty(response, 'url', {
        value: `${WEB_BASE_URL}${requestCase.path}`,
      });
      return response;
    });

    await assert.rejects(
      runNativePrPreviewE2e({
        args: validArguments('--execute', '--allow-network'),
        expectedBackstageBookerOpenApiDocument:
          EXPECTED_BACKSTAGE_BOOKER_OPENAPI_DOCUMENT,
        fetchImpl: mock.fetchImpl,
        localGitState: LOCAL_GIT_STATE,
        monotonicNow: mock.monotonicNow,
      }),
      (error) =>
        error instanceof NativePrPreviewE2eError
        && error.code === testCase.code
        && error.caseId === 'dispatch-gpt-identifier-oversized'
    );
  }
});

test('returns a stable case-scoped failure without consuming a mismatched body', async () => {
  const requestPlan = buildNativePrPreviewRequestPlan();
  const mock = buildMockFetch(requestPlan, (requestCase) => {
    if (requestCase.caseId !== 'web-readiness-initial') {
      return undefined;
    }
    const response = new Response('sensitive-sentinel', {
      headers: { 'cache-control': 'no-store' },
      status: 500,
    });
    Object.defineProperty(response, 'url', {
      value: `${WEB_BASE_URL}/readyz`,
    });
    return response;
  });

  await assert.rejects(
    runNativePrPreviewE2e({
      args: validArguments('--execute', '--allow-network'),
      expectedBackstageBookerOpenApiDocument:
        EXPECTED_BACKSTAGE_BOOKER_OPENAPI_DOCUMENT,
      fetchImpl: mock.fetchImpl,
      localGitState: LOCAL_GIT_STATE,
      monotonicNow: mock.monotonicNow,
    }),
    (error) =>
      error instanceof NativePrPreviewE2eError
      && error.code === 'NATIVE_PR_PREVIEW_HTTP_STATUS_MISMATCH'
      && error.caseId === 'web-readiness-initial'
      && !error.message.includes('sensitive-sentinel')
  );
});

async function assertSessionScopeVerifierRejects({
  caseId = 'web-session-scope-contract',
  code = 'NATIVE_PR_PREVIEW_BODY_MISMATCH',
  changeBody,
  changeHeaders,
  paddingBytes = 0,
  status,
}) {
  const requestPlan = buildNativePrPreviewRequestPlan();
  const mock = buildMockFetch(requestPlan, requestCase => {
    if (requestCase.caseId !== caseId) return undefined;
    let body = responseBodyForCase(requestCase);
    if (changeBody) {
      const parsed = JSON.parse(body);
      changeBody(parsed);
      body = JSON.stringify(parsed);
    }
    if (paddingBytes) body += ' '.repeat(paddingBytes);
    const headers = responseHeadersForCase(requestCase, Buffer.byteLength(body ?? ''));
    changeHeaders?.(headers);
    const response = new Response(body, {
      headers,
      status: status ?? requestCase.expectedStatus,
    });
    Object.defineProperty(response, 'url', {
      value: `${requestCase.role === 'web' ? WEB_BASE_URL : WORKER_BASE_URL}${requestCase.path}`,
    });
    return response;
  });
  await assert.rejects(runNativePrPreviewE2e({
    args: validArguments('--execute', '--allow-network'),
    expectedBackstageBookerOpenApiDocument: EXPECTED_BACKSTAGE_BOOKER_OPENAPI_DOCUMENT,
    fetchImpl: mock.fetchImpl,
    localGitState: LOCAL_GIT_STATE,
    monotonicNow: mock.monotonicNow,
  }), error => error instanceof NativePrPreviewE2eError
    && error.code === code && error.caseId === caseId);
}

test('pins the session-scope request surface and bounded component-only body', () => {
  const contract = NATIVE_PR_PREVIEW_E2E_CONTRACT.sessionContext;
  assert.equal(contract.contractPath, '/memory/session-context-contract');
  assert.equal(contract.contractProofHeader, 'x-arcanos-preview-session-scope-version');
  assert.equal(contract.contractProofVersion, 'session-scope-contract/v1');
  assert.equal(contract.maxResponseBytes, 4_096);
  const requestPlan = buildNativePrPreviewRequestPlan();
  assert.deepEqual(requestPlan.filter(item => item.caseId.includes('session-scope'))
    .map(({ caseId, role, method, path, expectedStatus }) => ({
      caseId, role, method, path, expectedStatus,
    })), [
    { caseId: 'web-session-scope-contract', role: 'web', method: 'GET',
      path: contract.contractPath, expectedStatus: 200 },
    { caseId: 'worker-session-scope-contract-denied', role: 'worker', method: 'GET',
      path: contract.contractPath, expectedStatus: 404 },
    { caseId: 'web-session-scope-query-denied', role: 'web', method: 'GET',
      path: `${contract.contractPath}?sessionId=synthetic-denied`, expectedStatus: 404 },
    { caseId: 'web-session-scope-post-denied', role: 'web', method: 'POST',
      path: contract.contractPath, expectedStatus: 404 },
  ]);
  const success = requestPlan.find(item => item.caseId === 'web-session-scope-contract');
  assert.equal(success.boundedResponse, true);
  assert.deepEqual(JSON.parse(responseBodyForCase(success)), {
    ok: true,
    scope: 'sealed-component',
    proofVersion: 'session-scope-contract/v1',
    payloadForwarding: true,
    scopePrecedence: true,
    scopeNonInference: true,
    escapedUserHistory: true,
    currentPromptPreserved: true,
    originalPayloadUnchanged: true,
    requestContextIsolated: true,
    runtimeBoundaries: {
      authentication: false, persistence: false, gatewayProducer: false,
      workerExecution: false, provider: false,
    },
    prNumber: PR_NUMBER,
    sourceCommit: COMMIT_SHA,
  });
});

test('rejects corrupted session-scope evidence, expanded boundaries, and wrong identity', async () => {
  const evidenceFields = ['payloadForwarding', 'scopePrecedence', 'scopeNonInference',
    'escapedUserHistory', 'currentPromptPreserved', 'originalPayloadUnchanged',
    'requestContextIsolated'];
  for (const field of evidenceFields) {
    await assertSessionScopeVerifierRejects({ changeBody(body) { body[field] = false; } });
  }
  for (const field of ['authentication', 'persistence', 'gatewayProducer', 'workerExecution', 'provider']) {
    await assertSessionScopeVerifierRejects({ changeBody(body) { body.runtimeBoundaries[field] = true; } });
  }
  for (const changeBody of [
    body => { body.ok = false; },
    body => { body.scope = 'live-service'; },
    body => { body.proofVersion = 'session-scope-contract/v0'; },
    body => { body.prNumber = PR_NUMBER + 1; },
    body => { body.sourceCommit = 'b'.repeat(40); },
    body => { delete body.scopeNonInference; },
    body => { delete body.runtimeBoundaries; },
    body => { body.runtimeBoundaries.database = false; },
    body => { body.transcript = 'synthetic-unexpected-reflection'; },
  ]) {
    await assertSessionScopeVerifierRejects({ changeBody });
  }
});

test('requires the supplemental scope marker on contract and web GET/HEAD readiness', async () => {
  const proofHeader = NATIVE_PR_PREVIEW_E2E_CONTRACT.sessionContext.contractProofHeader;
  for (const caseId of ['web-session-scope-contract', 'web-readiness-initial',
    'web-readiness-head', 'web-readiness-final']) {
    for (const value of [undefined, 'session-scope-contract/v0', 'session-scope-contract/unknown']) {
      await assertSessionScopeVerifierRejects({
        caseId, code: 'NATIVE_PR_PREVIEW_SESSION_SCOPE_PROOF_INVALID',
        changeHeaders(headers) {
          if (value === undefined) delete headers[proofHeader];
          else headers[proofHeader] = value;
        },
      });
    }
  }
});

test('rejects scope proof leakage outside the exact contract and web readiness surface', async () => {
  const contract = NATIVE_PR_PREVIEW_E2E_CONTRACT.sessionContext;
  const plan = buildNativePrPreviewRequestPlan();
  const representativeCases = [
    'worker-readiness-initial', 'worker-readiness-final', 'worker-readiness-head',
    'web-generative-model-policy', 'worker-session-scope-contract-denied',
    'web-session-scope-query-denied', 'web-session-scope-post-denied',
    plan.find(item => item.role === 'web' && item.expectedType === 'health').caseId,
  ];
  for (const caseId of representativeCases) {
    await assertSessionScopeVerifierRejects({
      caseId, code: 'NATIVE_PR_PREVIEW_SESSION_SCOPE_PROOF_INVALID',
      changeHeaders(headers) { headers[contract.contractProofHeader] = contract.contractProofVersion; },
    });
  }
  for (const caseId of ['worker-session-scope-contract-denied',
    'web-session-scope-query-denied', 'web-session-scope-post-denied']) {
    await assertSessionScopeVerifierRejects({
      caseId, code: 'NATIVE_PR_PREVIEW_HTTP_STATUS_MISMATCH', status: 200,
    });
  }
});

test('rejects session-scope responses over 4096 bytes even with valid JSON and declared length', async () => {
  const contract = NATIVE_PR_PREVIEW_E2E_CONTRACT.sessionContext;
  const success = buildNativePrPreviewRequestPlan()
    .find(item => item.caseId === 'web-session-scope-contract');
  const paddingBytes = contract.maxResponseBytes - Buffer.byteLength(responseBodyForCase(success)) + 1;
  assert.ok(paddingBytes > 0);
  await assertSessionScopeVerifierRejects({
    code: 'NATIVE_PR_PREVIEW_SESSION_SCOPE_RESPONSE_LIMIT', paddingBytes,
  });
  await assertSessionScopeVerifierRejects({
    code: 'NATIVE_PR_PREVIEW_BOUNDED_RESPONSE_INVALID',
    changeHeaders(headers) { headers['x-response-bytes'] = '1'; },
  });
});


test('rejects Gaming success markers without the actual served case reports', async () => {
  for (const [header, code] of [
    ['x-arcanos-preview-gaming-live-source-validation-report', 'NATIVE_PR_PREVIEW_GAMING_LIVE_SOURCE_VALIDATION_REPORT_INVALID'],
    ['x-arcanos-preview-gaming-large-source-report', 'NATIVE_PR_PREVIEW_GAMING_LARGE_SOURCE_REPORT_INVALID'],
  ]) {
    await assertSessionScopeVerifierRejects({ caseId: 'gaming-query-guide', code,
      changeHeaders(headers) { delete headers[header]; } });
  }
});


test('rejects missing, corrupt, skipped, mismatched or inconsistent served Gaming reports', async () => {
  const contract = NATIVE_PR_PREVIEW_E2E_CONTRACT.gaming;
  for (const prefix of ['largeSource', 'liveSourceValidation']) {
    const header = contract[`${prefix}ReportHeader`];
    const code = prefix === 'largeSource' ? 'NATIVE_PR_PREVIEW_GAMING_LARGE_SOURCE_REPORT_INVALID'
      : 'NATIVE_PR_PREVIEW_GAMING_LIVE_SOURCE_VALIDATION_REPORT_INVALID';
    const mutations = [
      report => { report.version = 'drifted/v1'; }, report => { report.scope = 'live-provider'; },
      report => { report.prNumber += 1; }, report => { report.sourceCommit = 'b'.repeat(40); },
      report => { report.cases.pop(); }, report => { report.cases.push(report.cases[0]); },
      report => { report.cases[1] = report.cases[0]; }, report => { report.cases.reverse(); },
      report => { report.cases[0].checks = 0; report.cases[0].passed = 0; },
      report => { report.cases[0].checks -= 1; report.cases[0].passed -= 1; },
      report => { report.cases[0].checks += 1; report.cases[0].passed += 1; },
      report => { report.cases[0].passed -= 1; }, report => { report.cases[0].skipped = true; },
      report => { report.cases[0].values = { unrelated: true }; },
      report => { delete report.cases[0].values[Object.keys(report.cases[0].values)[0]]; },
      report => { report.cases[0].values[Object.keys(report.cases[0].values)[0]] = false; },
    ];
    for (const mutate of mutations) {
      await assertSessionScopeVerifierRejects({ caseId: 'gaming-query-guide', code, changeHeaders(headers) {
        const report = JSON.parse(headers[header]); mutate(report); headers[header] = JSON.stringify(report);
      } });
    }
    for (const raw of ['{invalid', ' '.repeat(contract.caseReportMaxChars + 1), '{"cases":[]}',
      gamingCaseReportHeader(prefix).replace('{', '{"version":"duplicate",')]) {
      await assertSessionScopeVerifierRejects({ caseId: 'gaming-query-guide', code,
        changeHeaders(headers) { headers[header] = raw; } });
    }
    for (const caseId of ['gaming-query-build', 'gaming-query-meta', 'web-readiness-initial', 'worker-gaming-canary-denied']) {
      await assertSessionScopeVerifierRejects({ caseId, code,
        changeHeaders(headers) { headers[header] = gamingCaseReportHeader(prefix); } });
    }
  }
});
