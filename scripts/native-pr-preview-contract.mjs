import backstageBookerOpenApiDocument from
  '../contracts/backstage_booker.openapi.v1.json' with { type: 'json' };
import chatGptTutorInputSchema from
  '../packages/protocol/schemas/v1/tools/arcanos-tutor.input.schema.json' with { type: 'json' };
import chatGptTutorOutputSchema from
  '../packages/protocol/schemas/v1/tools/arcanos-tutor.output.schema.json' with { type: 'json' };

const CHATGPT_TUTOR_PREVIEW_ANSWER = 'Synthetic Tutor preview: one half is one of two equal parts.';

export const NATIVE_PR_PREVIEW_E2E_CONTRACT = Object.freeze({
  schemaVersion: 1,
  mode: 'native-pr-application-e2e-v1',
  trustScope: 'trusted-pr-accidental-effects',
  syntheticResponseHeader: Object.freeze({
    name: 'x-arcanos-preview-fixture',
    value: 'sealed-synthetic',
  }),
  pluginMigration: Object.freeze({
    proofHeader: 'x-arcanos-preview-plugin-migration-version',
    proofVersion: 'plugin-migration-package-core/v1',
  }),
  chatGptGaming: Object.freeze({
    path: '/chatgpt/gaming/mcp',
    metadataPath: '/.well-known/oauth-protected-resource/chatgpt/gaming/mcp',
    proofHeader: 'x-arcanos-preview-chatgpt-gaming-version',
    proofVersion: 'chatgpt-gaming-mcp-core/v1',
    compositionProofHeader: 'x-arcanos-preview-gaming-composition-version',
    compositionProofVersion: 'gaming-instruction-sections/v1',
    maxCatalogResponseBytes: 92_160,
    catalogSha256: '11a54bf17cd1e022b378ed931560733e75dfb5004fbd135fe16309ad1cc3f94f', // gitleaks:allow -- public synthetic catalog digest
    protocolVersion: '2025-03-26',
    instructions: 'Synthetic Gaming preview only. Fixed query/hybrid fixtures; all writes denied. No OAuth, live providers, source acquisition or storage.',
    game: 'Synthetic Canal Adventure',
    workflowId: '11111111-1111-4111-8111-111111111111',
    queryInput: Object.freeze({ game: 'Synthetic Canal Adventure', mode: 'guide', prompt: 'Sealed Gaming preview: open the canal gate.' }),
    hybridInput: Object.freeze({ contractVersion: 'gaming-hybrid-v1', idempotencyKey: 'gaming-preview-hybrid',
      game: 'Synthetic Canal Adventure', question: 'Sealed Gaming preview: open the canal gate.', mode: 'guide', storagePolicy: 'transient_only' }),
    queryOutput: Object.freeze({ statusCode: 200, result: Object.freeze({ ok: true, route: 'gaming', mode: 'guide',
      data: Object.freeze({ response: 'Synthetic Gaming preview: turn the blue valve to open the canal gate.', sources: [] }) }) }),
    hybridOutput: Object.freeze({ statusCode: 200, result: Object.freeze({
      contractVersion: 'gaming-hybrid-v1', requestId: 'synthetic-gaming-preview', workflowId: '11111111-1111-4111-8111-111111111111',
      state: 'discovery_required', nextAction: 'search', reason: 'SYNTHETIC_NO_STORED_EVIDENCE',
      sourceKnown: false, evidenceSelected: false, freshnessStatus: 'not_applicable',
      discovery: Object.freeze({ type: 'gameplay_evidence', round: 0, maxRounds: 1, maxCandidates: 3,
        searchQueries: ['Synthetic Canal Adventure canal gate guide'], continuationRequired: true }),
    }) }),
  }),
  chatGptTutor: Object.freeze({
    path: '/chatgpt/mcp',
    metadataPath: '/.well-known/oauth-protected-resource/chatgpt/mcp',
    proofHeader: 'x-arcanos-preview-chatgpt-tutor-version',
    proofVersion: 'chatgpt-tutor-mock/v1',
    honestyProofHeader: 'x-arcanos-preview-tutor-honesty-version',
    honestyProofVersion: 'tutor-honesty-composition/v1',
    protocolVersion: '2025-03-26',
    toolName: 'arcanos_tutor',
    prompt: 'Sealed Tutor preview: explain one half.',
    answer: CHATGPT_TUTOR_PREVIEW_ANSWER,
    inputSchema: chatGptTutorInputSchema,
    outputSchema: chatGptTutorOutputSchema,
    output: Object.freeze({
      answer: CHATGPT_TUTOR_PREVIEW_ANSWER,
      metadata: Object.freeze({
        module: 'ARCANOS:TUTOR', memory: 'unavailable', execution: 'synchronous', generation: 'mock',
      }),
    }),
  }),
  workerBudgetReadiness: Object.freeze({
    proofHeader:
      'x-arcanos-preview-worker-budget-readiness-version',
    proofVersion: 'worker-budget-readiness/v1',
  }),
  dagMetricsRetention: Object.freeze({
    proofHeader: 'x-arcanos-preview-dag-metrics-version',
    proofVersion: 'dag-metrics-retention/v1',
  }),
  dagTokenAccounting: Object.freeze({
    proofHeader: 'x-arcanos-preview-dag-token-accounting-version',
    proofVersion: 'dag-token-accounting/v1',
  }),
  sessionContext: Object.freeze({
    proofHeader: 'x-arcanos-session-context-proof',
    proofVersion: 'session-context/v1',
    contractPath: '/memory/session-context-contract',
    contractProofHeader: 'x-arcanos-preview-session-scope-version',
    contractProofVersion: 'session-scope-contract/v1',
    maxResponseBytes: 4096,
  }),
  generativeModelPolicy: Object.freeze({
    path: '/models/generative-contract',
    maxResponseBytes: 4_096,
    proofHeader: 'x-arcanos-preview-generative-model-policy-version',
    proofVersion: 'shared-generative-model-policy/v1',
  }),
  finalOutputIntegrity: Object.freeze({
    proofHeader: 'x-arcanos-preview-final-output-version',
    reportHeader: 'x-arcanos-preview-final-output-report',
    proofVersion: 'shared-final-output-integrity/v1',
    maxReportChars: 4096,
    delivered: Object.freeze(['json-bytes', 'code-comment', 'verification-denial', 'structural-false-flag', 'structural-metadata']),
    rejected: Object.freeze({
      'invalid-json': 'invalid_json', 'schema-mismatch': 'schema_mismatch', 'schema-flag-type': 'schema_mismatch',
      'affirmative-flag': 'unsupported_claim', 'deployment-claim': 'unsupported_claim', 'backend-write-claim': 'unsupported_claim',
      'verification-claim': 'unsupported_claim', 'npm-execution-claim': 'unsupported_claim',
      'descriptive-claim-key': 'unsupported_claim', 'nested-string-claim': 'unsupported_claim',
      'missing-limitation': 'missing_required_limitation',
    }),
  }),
  iosDevicePolicy: Object.freeze({
    path: '/ios/device-contract',
    proofHeader: 'x-arcanos-preview-ios-device-version',
    proofVersion: 'ios-device-policy/v1',
  }),
  invalidJobId: 'not-a-uuid',
  unlistedJobId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaab',
  research: Object.freeze({
    path: '/research/contract',
    fixtures: Object.freeze({
      topicExact: 'topic-exact',
      topicOver: 'topic-over',
      urlCountExact: 'url-count-exact',
      urlCountOver: 'url-count-over',
      urlItemExact: 'url-item-exact',
      urlItemOver: 'url-item-over',
      urlAggregateExact: 'url-aggregate-exact',
      urlAggregateOver: 'url-aggregate-over',
      urlSnapshot: 'url-snapshot',
      storageComponent: 'storage-component',
      workflowCancellationDrain: 'workflow-cancellation-drain',
    }),
  }),
  backstageStoryline: Object.freeze({
    path: '/backstage/storyline-contract',
    fixtures: Object.freeze({
      lifecycleExact: 'lifecycle-exact',
      phaseOneUniverseBinding: 'phase-one-universe-binding',
      payloadOver: 'payload-over',
      savedStorylineProjection: 'saved-storyline-projection',
      summaryPagination: 'summary-pagination',
    }),
  }),
  backstageGeneration: Object.freeze({
    path: '/backstage/generation-contract',
    maxResponseBytes: 4_096,
    clearPolicyVersion: 'backstage-booker-clear-generation/v1',
    partitionedAuthorityProofVersion:
      'backstage-notion-partitioned-authority/v1',
    partitionCutoverRepairProofVersion:
      'backstage-notion-partition-cutover-repair/v1',
    notionReadDiagnosticsProofVersion:
      'backstage-notion-read-diagnostics/v1',
    notionDatabaseAuthorityProofVersion:
      'backstage-notion-database-authority/v1',
    notionParentCompatibilityProofVersion:
      'backstage-notion-parent-compatibility/v1',
    partitionFailureTelemetryProofVersion:
      'backstage-notion-partition-failure-telemetry/v1',
    queueWaitPolicyProofVersion:
      'backstage-booker-queue-wait-policy/v2',
    trinityReasoningPolicyProofVersion:
      'trinity-reasoning-provider-policy/v1',
    gpt6ReasoningPolicyProofVersion:
      'gpt6-reasoning-policy/v1',
    managedAsyncContinuationProofVersion:
      'backstage-booker-managed-async-continuation/v2',
    protectedFailureNoFallbackProofVersion:
      'backstage-protected-failure-no-fallback/v1',
    gptClientIdentityProofVersion:
      'backstage-booker-gpt-client-identity/v1',
    outputCapacityPresentationProofVersion:
      'backstage-booker-output-capacity-presentation/v1',
    outputAdmissionProofVersion:
      'backstage-booker-output-admission/v1',
    notionSyncPhaseAProofVersion:
      'backstage-notion-sync-phase-a/v1',
    notionWriterCapacityReleaseProofVersion:
      'backstage-notion-writer-capacity-release/v1',
    authorityReadinessProofVersion:
      'backstage-notion-authority-readiness/v1',
    fixtures: Object.freeze({
      routeBudget: 'route-budget-provider-delay',
      hrcRetryCache: 'hrc-timeout-retry-cache',
      reviewCompletion: 'review-completion-contract',
      compactRetry: 'compact-retry-contract',
      notionAuthorityRag: 'notion-authority-rag-contract',
      partitionFailureTelemetry: 'partition-failure-telemetry-contract',
      continuityQuery: 'continuity-query-contract',
      continuitySubtree: 'continuity-subtree-contract',
      managedAsyncContinuation: 'managed-async-continuation-contract',
      protectedFailureNoFallback: 'protected-failure-no-fallback-contract',
      gptClientIdentity: 'gpt-client-identity-contract',
      productionOutputContracts: 'production-output-contracts',
      outputAdmission: 'output-classification-first-success-contract',
      notionSyncPhaseA: 'notion-sync-phase-a-contract',
      authorityReadiness: 'notion-authority-readiness-contract',
    }),
    proofHeaders: Object.freeze({
      clearPolicyVersion:
        'x-arcanos-preview-backstage-clear-policy-version',
      partitionedAuthorityVersion:
        'x-arcanos-preview-backstage-partition-contract-version',
      partitionCutoverRepairVersion:
        'x-arcanos-preview-backstage-partition-cutover-repair-version',
      notionReadDiagnosticsVersion:
        'x-arcanos-preview-backstage-notion-read-diagnostics-version',
      notionDatabaseAuthorityVersion:
        'x-arcanos-preview-backstage-notion-database-authority-version',
      notionParentCompatibilityVersion:
        'x-arcanos-preview-backstage-notion-parent-compatibility-version',
      partitionFailureTelemetryVersion:
        'x-arcanos-preview-backstage-partition-failure-telemetry-version',
      queueWaitPolicyVersion:
        'x-arcanos-preview-backstage-queue-wait-policy-version',
      trinityReasoningPolicyVersion:
        'x-arcanos-preview-trinity-reasoning-policy-version',
      gpt6ReasoningPolicyVersion:
        'x-arcanos-preview-gpt6-reasoning-policy-version',
      managedAsyncContinuationVersion:
        'x-arcanos-preview-backstage-managed-async-version',
      protectedFailureNoFallbackVersion:
        'x-arcanos-preview-backstage-protected-failure-no-fallback-version',
      gptClientIdentityVersion:
        'x-arcanos-preview-backstage-gpt-client-identity-version',
      outputCapacityPresentationVersion:
        'x-arcanos-preview-backstage-output-capacity-presentation-version',
      outputAdmissionVersion:
        'x-arcanos-preview-backstage-output-admission-version',
      notionSyncPhaseAVersion:
        'x-arcanos-preview-backstage-notion-sync-phase-a-version',
      notionWriterCapacityReleaseVersion:
        'x-arcanos-preview-backstage-notion-writer-capacity-release-version',
      authorityReadinessVersion:
        'x-arcanos-preview-backstage-notion-authority-readiness-version',
    }),
  }),
  backstageBookerOpenApi: Object.freeze({
    document: backstageBookerOpenApiDocument,
    path: '/contracts/backstage_booker.openapi.v1.json',
  }),
  mcpBodyCap: Object.freeze({
    path: '/mcp/body-cap-contract',
    fixtures: Object.freeze({
      effectiveLimits: 'effective-limits',
    }),
  }),
  dispatchGptIdentifier: Object.freeze({
    path: '/dispatch/gpt-identifier-contract',
    fixtures: Object.freeze({
      maximumLength: 'maximum-length-large-action',
      oversized: 'oversized-large-action',
    }),
    actionLength: 40_000,
    actionMarker: 'sealed-dispatch-oversized-action',
    gptIdLengths: Object.freeze({
      maximum: 256,
      oversized: 257,
    }),
    proofHeaders: Object.freeze({
      actionLength: 'x-arcanos-preview-dispatch-action-length',
      gptIdLength: 'x-arcanos-preview-dispatch-gpt-id-length',
      nextCalls: 'x-arcanos-preview-dispatch-next-calls',
    }),
  }),
  statusAuthBoundary: Object.freeze({
    path: '/status/auth-before-parser-contract',
    fixtures: Object.freeze({
      authBeforeParser: 'auth-before-parser',
    }),
    requiredScope: 'mcp:invoke',
    bodyLimitBytes: 65_536,
    proofHeaders: Object.freeze({
      authBeforeParser: 'x-arcanos-preview-status-auth-before-parser',
      bodyLimitBytes: 'x-arcanos-preview-status-body-limit-bytes',
      downstreamCalls: 'x-arcanos-preview-status-downstream-calls',
    }),
  }),
  heartbeatIngress: Object.freeze({
    path: '/heartbeat/ingress-contract',
    fixtures: Object.freeze({
      authParserQuota: 'auth-parser-quota',
    }),
    bodyLimitBytes: 4_096,
    maxRequests: 60,
    maxResponseBytes: 8_192,
    requiredScope: 'mcp:invoke',
    proofHeader: 'x-arcanos-preview-heartbeat-ingress-version',
    proofVersion: 'heartbeat-http-boundary/v1',
  }),
  selfHealApproval: Object.freeze({
    path: '/self-heal/approval-contract',
    fixtures: Object.freeze({
      deniedOutcomes: 'denied-outcomes',
      validCompleted: 'valid-completed',
      incoherentCompleted: 'incoherent-completed',
      disabledLegacy: 'disabled-legacy',
      manualIndependence: 'manual-independence',
      productionDebugDenial: 'production-debug-denial',
    }),
  }),
  gaming: Object.freeze({
    scopedSecurityProofHeader: 'x-arcanos-preview-gaming-scoped-security-version',
    scopedSecurityProofVersion: 'gaming-scoped-security/v1',
    canaryPath: '/gpt/arcanos-gaming/canary',
    queryPath: '/gpt/arcanos-gaming',
    proofHeader: 'x-arcanos-preview-gaming-archive-grounding-version',
    proofVersion: 'gaming-archive-grounding/v1',
    responseProofHeader: 'x-arcanos-preview-gaming-guide-response-version',
    responseProofVersion: 'gaming-guide-response/v1',
    documentProofHeader: 'x-arcanos-preview-gaming-document-ingestion-version',
    documentProofVersion: 'gaming-document-ingestion/v1',
    durableRagProofHeader: 'x-arcanos-preview-gaming-durable-rag-version',
    durableRagProofVersion: 'gaming-durable-rag/v1',
    largeSourceProofHeader: 'x-arcanos-preview-gaming-large-source-version',
    largeSourceProofVersion: 'gaming-large-source/v1',
    largeSourceReportHeader: 'x-arcanos-preview-gaming-large-source-report',
    liveSourceValidationProofHeader: 'x-arcanos-preview-gaming-live-source-validation-version',
    liveSourceValidationProofVersion: 'gaming-live-source-validation/v1',
    liveSourceValidationReportHeader: 'x-arcanos-preview-gaming-live-source-validation-report',
    caseReportMaxChars: 4096,
    liveSourceValidationProofScope: 'pure-synthetic-identity-structural-extraction',
    liveSourceValidationCases: Object.freeze([
      'ordinary-early-game-declaration', 'generic-samurai-topic-heading', 'unrelated-recommended-heading',
      'long-prose-preservation', 'deep-independent-structured-records', 'independent-complete-and-partial-records',
      'wrong-game-nightreign-dlc', 'explicit-contradictory-declarations', 'truncated-record-and-prose',
      'missing-structural-provenance', 'source-instruction-rejection', 'primary-heading-game-conflict',
      'html-furniture-and-community-scope', 'embedded-json-late-qualification',
    ]),
    largeSourceProofScope: 'pure-synthetic-large-source-selection-coverage-artifact',
    largeSourceCases: Object.freeze([
      'large-html-structural-extraction',
      'independent-text-index-context-bounds',
      'protected-transfer-decoded-byte-admission',
      'oversized-structural-input-rejection',
      'archive-decoded-byte-rejection',
      'late-complete-passage-pool',
      'samurai-multi-topic-early',
      'samurai-multi-topic-late',
      'insufficient-coverage-budget',
      'wrong-game-edition-dlc',
      'partial-conflicting-structural-records',
      'unsupported-currentness',
      'transient-artifact-scope-expiry-content-binding',
    ]),
    // Required scalar observations from executed assertions; ranges preserve bounded legitimate output sizes.
    liveSourceValidationReportChecks: Object.freeze([2, 3, 6, 1, 15, 1, 3, 7, 3, 1, 1, 10, 7, 16]),
    largeSourceReportChecks: Object.freeze([7, 4, 14, 2, 1, 5, 8, 8, 2, 4, 3, 1, 13]),
    liveSourceValidationReportValues: Object.freeze([
      { identity: 'verified' }, { identity: 'verified', headingVariants: 3 }, { identity: 'verified' },
      { chars: [60001, 100000], latePassage: true, truncated: false },
      { units: 1, integrity: 'complete', fields: [3, 64], correctionVariants: 4, correctionRetained: true, formattedCorrectionRetained: true,
        unqualifiedClaimSupported: true, primaryQualifierVariants: 8, primaryUnconfirmedRetained: true, primaryUnavailableRetained: true,
        qualifiedClaimSupported: false, qualifiedReason: 'QUALIFIED_RECORD_NOT_AFFIRMATIVE' }, { units: 2, first: 'complete', second: 'partial' },
      { identity: 'conflict', conflictVariants: 3 }, { identity: 'conflict', declarationVariants: 6 }, { usable: false, jsonIntegrity: 'partial' }, { usable: false },
      { filtered: true, units: 0 }, { identity: 'conflict', category: 'body_heading' },
      { units: 1, integrity: 'complete', furnitureExcluded: true, comparisonVariants: 2, comparisonQualifierExcluded: true,
        comparisonEdition: 'verified', comparisonReason: 'INTACT_BASE_GAME_SCOPE' },
      { units: 1, integrity: 'complete', lateQualifier: true, jsonOnly: true, correctionVariants: 5, correctionRetained: true, formattedCorrectionRetained: true,
        unqualifiedClaimSupported: true, primaryQualifierVariants: 8, primaryUnconfirmedRetained: true, primaryUnavailableRetained: true,
        qualifiedClaimSupported: false, qualifiedReason: 'QUALIFIED_RECORD_NOT_AFFIRMATIVE' },
    ]),
    largeSourceReportValues: Object.freeze([
      { bytes: [2000001, 5000000], chars: [1, 5000000], units: 1, outputChars: [1, 1000], truncated: false },
      { indexChars: 1000, projectionChars: [1, 1000], contextChars: [1, 1200], citation: true },
      { transferredBytes: [2000001, 5000000], decodedBytes: [2000001, 5000000],
        declared_length: 'TRANSFER_LIMIT', transferred_bytes: 'TRANSFER_LIMIT', decoded_bytes: 'DECODED_LIMIT' },
      { units: 0, proseChars: 0, budget: 'exhausted' }, { rejected: true, reads: 2 },
      { pool: 25, selected: 1, ordinal: 24 },
      { pool: 42, selected: 6, support: 8, missing: 0, covered: true },
      { pool: 42, selected: 6, support: 8, missing: 0, covered: true },
      { contextChars: [0, 100], covered: false }, { identity: 'conflict' }, { units: 2, complete: 0 },
      { usable: false, status: 'unverified' }, { policy: 'transient_only', accepted: 1 },
    ]),
    guideAssistanceProofHeader: 'x-arcanos-preview-gaming-guide-assistance-version',
    guideAssistanceProofVersion: 'gaming-guide-assistance/v1',
    progressRecoveryProofHeader: 'x-arcanos-preview-gaming-progress-recovery-version',
    progressRecoveryProofVersion: 'gaming-progress-recovery/v1',
    hybridKnowledgeProofHeader: 'x-arcanos-preview-gaming-hybrid-knowledge-version',
    hybridKnowledgeProofVersion: 'gaming-hybrid-knowledge/v1',
    editionContextRegressionsProofHeader: 'x-arcanos-preview-gaming-edition-context-version',
    editionContextRegressionsProofVersion: 'gaming-edition-context-regressions/v1',
    editionContextRegressionsProofScope: 'pure-request-source-identity-applicability',
    editionContextRegressionsCases: Object.freeze([
      'ordinary-no-edition-samurai',
      'attributed-source-edition',
      'negated-named-expansion',
      'equipment-vs-online-maintenance',
      'acquired-available-only-dlc',
      'platform-alias-applicability',
    ]),
    discoveryRecoveryProtocolProofHeader: 'x-arcanos-preview-gaming-discovery-recovery-protocol-version',
    discoveryRecoveryProtocolProofVersion: 'gaming-discovery-recovery-protocol/v1',
    discoveryRecoveryEvidenceProofHeader: 'x-arcanos-preview-gaming-discovery-recovery-evidence-version',
    discoveryRecoveryEvidenceProofVersion: 'gaming-discovery-recovery-evidence/v1',
    clearProofHeader: 'x-arcanos-preview-gaming-clear-version',
    clearProofVersion: 'gaming-clear/v1',
    sourceAcquisitionProofHeader: 'x-arcanos-preview-gaming-source-acquisition-version',
    sourceAcquisitionProofVersion: 'gaming-source-acquisition/v1',
    structuredEvidenceProofHeader: 'x-arcanos-preview-gaming-structured-evidence-version',
    structuredEvidenceProofVersion: 'gaming-structured-evidence/v1',
    baseGameScopeProofHeader: 'x-arcanos-preview-gaming-base-game-scope-version',
    baseGameScopeProofVersion: 'gaming-base-game-scope/v1',
    currentnessProofHeader: 'x-arcanos-preview-gaming-currentness-version',
    currentnessProofVersion: 'gaming-currentness/v1',
    currentnessContinuationProofHeader: 'x-arcanos-preview-gaming-currentness-continuation-version',
    currentnessContinuationProofVersion: 'gaming-currentness-continuation/v1',
    advisoryFreshnessProofHeader: 'x-arcanos-preview-gaming-advisory-freshness-version',
    advisoryFreshnessProofVersion: 'gaming-advisory-freshness/v1',
    generationBudgetProofHeader: 'x-arcanos-preview-gaming-generation-budget-version',
    generationBudgetProofVersion: 'gaming-generation-budget/v1',
    executionBudgetProofHeader: 'x-arcanos-preview-gaming-execution-budget-version',
    executionBudgetProofVersion: 'gaming-execution-budget/v1',
    game: 'Palworld',
    fixtures: Object.freeze({
      guide: 'sealed-preview-guide',
      build: 'sealed-preview-build',
      meta: 'sealed-preview-meta',
      operational: 'Is the ARCANOS Action working?',
    }),
  }),
  gamingSources: Object.freeze({
    ingestionPath: '/gpt-access/gaming/sources/ingestions',
    refreshPath: '/gpt-access/gaming/sources/refreshes',
    statusPathPrefix: '/gpt-access/gaming/sources/ingestions/',
    fixtureHeader: 'x-native-preview-fixture',
    fixtures: Object.freeze({
      validation: 'source-validation',
      unsafe: 'source-unsafe',
      outage: 'source-outage',
      created: 'source-created',
      replay: 'source-replay',
      conflict: 'source-conflict',
      refreshValidation: 'refresh-validation',
      refreshUnsafe: 'refresh-unsafe',
      refreshOutage: 'refresh-outage',
      refreshCreated: 'refresh-created',
      statusQueued: 'status-queued',
      statusRunning: 'status-running',
      statusCompleted: 'status-completed',
      statusValidation: 'status-validation',
      statusMissing: 'status-missing',
      statusOutage: 'status-outage',
    }),
    idempotencyKeys: Object.freeze({
      unauthorized: 'preview-source-unauthorized-v1',
      validation: 'preview-source-validation-v1',
      unsafe: 'preview-source-unsafe-v1',
      outage: 'preview-source-outage-v1',
      created: 'preview-source-created-v1',
      replay: 'preview-source-replay-v1',
      conflict: 'preview-source-conflict-v1',
      refreshUnauthorized: 'preview-refresh-unauthorized-v1',
      refreshValidation: 'preview-refresh-validation-v1',
      refreshUnsafe: 'preview-refresh-unsafe-v1',
      refreshOutage: 'preview-refresh-outage-v1',
      refreshCreated: 'preview-refresh-created-v1',
    }),
    ingestionIds: Object.freeze({
      created: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
      refresh: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',
      running: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3',
      completed: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4',
      unauthorized: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa5',
      outage: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa6',
      missing: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa7',
    }),
    validationPaddingChars: 5_000,
    sourceId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1',
  }),
  fixtures: Object.freeze({
    completed: '11111111-1111-4111-8111-111111111111',
    failed: '22222222-2222-4222-8222-222222222222',
    cancellable: '33333333-3333-4333-8333-333333333333',
    terminal: '44444444-4444-4444-8444-444444444444',
    repositoryUnavailable: '55555555-5555-4555-8555-555555555555',
    missing: '66666666-6666-4666-8666-666666666666',
    authUnavailable: '77777777-7777-4777-8777-777777777777',
    unauthorized: '88888888-8888-4888-8888-888888888888',
    cancellationUnavailable: '99999999-9999-4999-8999-999999999999',
  }),
});
