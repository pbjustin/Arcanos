/** One exact-SHA validation service. Production launchers never import this entry point. */
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { assertValidationRoleCredentials, readValidationJson, requireValidation,
  validationHash, validationIdentity, validationJson, validationOpaqueEqual } from './live-validation-bootstrap.mjs';
import { validateLiveValidationTarget } from './live-validation-target.mjs';
import { createLiveValidationSourceGuard } from './live-validation-egress.mjs';
import { createLiveValidationProvider } from './live-validation-provider.mjs';
import { captureGamingFailure, gamingFailureTextFilter, isGamingFailureCase } from './live-validation-gaming-failure.mjs';
import { CORE_HONESTY_DIAGNOSTIC_PROFILE, matchesCoreHonestyDiagnosticCase,
  projectLiveValidationCoreHonestyEvidence } from './live-validation-core-honesty-evidence.mjs';
import { LIVE_VALIDATION_CONVERSATIONAL_CASE, LIVE_VALIDATION_TOKEN_LIMITS, SELECTABLE_GAMING_CASES, LIVE_VALIDATION_SEMANTIC_PROFILE, semanticGamingCaseLimits } from './live-validation-budget.mjs';
import { scopedLiveValidationSuite, isCoreLiveValidationSuite, isLiveValidationProfileSuite, isPairedLiveValidationSuite, isSemanticLiveValidationSuite,
  LIVE_VALIDATION_CONVERSATIONAL_CASE_ID, LIVE_VALIDATION_PROFILE_NAMES, readLiveValidationProfiles } from './live-validation-profiles.mjs';
import { assertLiveValidationCoreBudget, isLiveValidationCoreDiagnosticProfile, liveValidationCoreAuthorityModel,
  liveValidationCoreCaseIds, liveValidationCorePrNumber, liveValidationCoreStageModels, projectLiveValidationCoreDiagnostic, projectLiveValidationCoreFailure,
  projectLiveValidationCoreObservation, projectLiveValidationDaemonLongResponseEvidence, matchesLiveValidationDaemonApprovedAnswer,
  LIVE_VALIDATION_CORE_FAILURE_CODES,
  LIVE_VALIDATION_CORE_REGRESSION_PROFILE, LIVE_VALIDATION_CORE_REPLACEMENT_PROFILE, LIVE_VALIDATION_DAEMON_PR_NUMBER,
  LIVE_VALIDATION_DAEMON_PROFILE, LIVE_VALIDATION_DAEMON_RESILIENCE_PROFILE,
  isLiveValidationDaemonProfile,
  isLiveValidationSolAuthorityProfile } from './live-validation-core-policy.mjs';
import { createLivePreviewEvidence, LIVE_PREVIEW_CONVERSATIONAL_PROFILE, LIVE_PREVIEW_MODE, LIVE_PREVIEW_PRESENTATION_PROFILE,
  sanitizeLivePreviewPresentation,
  verifyDiscoveredGamingEvidence, verifyLivePreviewEvidence } from './live-pr-preview-verifier.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
export const LIVE_VALIDATION_ACCEPTANCE_WORK_TIMEOUT_MS = 300_000;
export const LIVE_VALIDATION_ACCEPTANCE_RESPONSE_GRACE_MS = 10_000;
const TOKEN = /^[A-Za-z0-9_-]{32,256}$/u;
const credentialBound = value => typeof value === 'string' && /^sk-[A-Za-z0-9_-]{29,4093}$/u.test(value)
  && !/^sk-(?:test|mock|example|placeholder|change[-_]?me|replace)(?:[-_]|$)/iu.test(value);

/** One exact authority fine-tune and the normal helper roles remain the Gaming model policy. */
export function resolveLiveValidationModels(models, constants) {
  const ids = Array.isArray(models) ? models.map(model => model?.id) : [];
  const authorities = ids.filter(id => typeof id === 'string' && /^ft:[^\s]+$/u.test(id));
  requireValidation(authorities.length === 1 && ids.includes(constants.MODEL_GPT_6_LUNA)
    && ids.includes(constants.MODEL_GPT_6_1_SOL), 'LIVE_VALIDATION_MODELS_INVALID');
  return authorities[0];
}

/** Profile assertions require evidence admission and a bound presentation output. */
export function validationProfilePassed(profile, moduleResult, observation, providerDelta) {
  if (observation?.schemaVersion !== 2 || observation.outcome !== profile.expected.outcome
    || observation.semanticGap !== profile.expected.semanticGap || providerDelta.auditCalls !== 0) return false;
  if (profile.id === LIVE_VALIDATION_CONVERSATIONAL_CASE) return moduleResult.accepted === true
    && moduleResult.answerGrounding === 'model_knowledge'
    && sanitizeLivePreviewPresentation(moduleResult.presentation) !== null
    && sanitizeLivePreviewPresentation(observation.presentation) !== null
    && observation.selectedCandidateCount === 0 && observation.selectedEvidenceCount === 0
    && observation.candidates.length === 0 && observation.coverage.satisfied === false
    && providerDelta.generationCalls === 1 && providerDelta.providerCalls === 1;
  if (SELECTABLE_GAMING_CASES.includes(profile.id) && providerDelta.generationCalls !== 3) return false;
  if (profile.id === 'gaming-guide-positive' || SELECTABLE_GAMING_CASES.includes(profile.id)) return moduleResult.accepted === true
    && sanitizeLivePreviewPresentation(moduleResult.presentation) !== null
    && sanitizeLivePreviewPresentation(observation.presentation) !== null && observation.coverage.satisfied
    && observation.selectedEvidenceCount > 0 && providerDelta.generationCalls > 0
    && (!profile.expected.qualifiedUnknownPatch || observation.qualification.visible
      && !observation.qualification.claimsVerifiedCurrentness);
  return profile.id === 'gaming-guide-negative' && moduleResult.accepted === false && observation.presentation === null
    && observation.candidates.some(candidate => candidate.decision === 'rejected'
      && candidate.reasonCodes.some(code => /(?:MISMATCH|CONFLICT)/u.test(code)))
    && providerDelta.generationCalls === 0 && providerDelta.providerCalls === 0;
}

/** Authenticated readiness precedes one bounded paid run; no request can reset its budget. */
export function createValidationRuntimeApplication({ target, identity, gamingCase, profiles, profileSuites = [profiles], buildManifest, testToken, apiKey,
  createProvider = createLiveValidationProvider, createAdapter = realGamingAdapter, createCoreAdapter = realCoreAdapter,
  resolveGamingSanitizer = async () => {
    const { sanitizeCoreText } = await import('../dist/services/chatgptCorePrivacy.js');
    const marker = randomBytes(32);
    return text => sanitizeCoreText(text, marker);
  },
  resolveResponseModelIdentity = async () => (await import('../dist/shared/gpt/generativeModelPolicyCore.js')).assertGenerativeModelResponseIdentity,
  resolveReplacementProfileInstructions = async () => (await import('../dist/shared/gpt/arcanosBehavioralProfile.js')).ARCANOS_BEHAVIORAL_PROFILE.instructions,
  resolveCoreAuthorityOutputFormat = async () => {
    const { CORE_AUTHORITY_OUTPUT_FORMAT } = await import('../dist/core/logic/coreAuthorityOutput.js');
    return { type: CORE_AUTHORITY_OUTPUT_FORMAT.type, ...CORE_AUTHORITY_OUTPUT_FORMAT.json_schema };
  },
  runRequest = async (_options, work) => work(), getRemainingMs = () => null, now = Date.now }) {
  requireValidation(TOKEN.test(testToken ?? ''), 'LIVE_VALIDATION_TEST_TOKEN_REQUIRED');
  const coreTarget = Boolean(liveValidationCoreCaseIds(target.profile));
  const diagnostic = isLiveValidationCoreDiagnosticProfile(target.profile);
  const local = identity.target === 'local';
  const semantic = target.profile === LIVE_VALIDATION_SEMANTIC_PROFILE;
  const captureGamingFailures = target.captureGamingFailures === true;
  requireValidation(!captureGamingFailures || semantic && local && isGamingFailureCase(gamingCase),
    'LIVE_VALIDATION_GAMING_FAILURE_CAPTURE_NOT_AUTHORIZED');
  requireValidation(gamingCase === undefined || semantic && local, 'LIVE_VALIDATION_GAMING_CASE_INVALID');
  const runLimits = gamingCase === undefined ? target.limits : semanticGamingCaseLimits(gamingCase);
  if (semantic) {
    requireValidation(local, 'LIVE_VALIDATION_LOCAL_ONLY_PROFILE');
    validateLiveValidationTarget(target, { local: true });
  }
  const coreHonestyDiagnostic = target.profile === CORE_HONESTY_DIAGNOSTIC_PROFILE;
  requireValidation(!coreHonestyDiagnostic || local, 'LIVE_VALIDATION_CORE_HONESTY_LOCAL_ONLY');
  requireValidation(target.profile !== LIVE_VALIDATION_CORE_REGRESSION_PROFILE || local,
    'LIVE_VALIDATION_CORE_REGRESSION_LOCAL_ONLY');
  const solAuthority = isLiveValidationSolAuthorityProfile(target.profile);
  const checkOnly = target.profile === LIVE_VALIDATION_CORE_REPLACEMENT_PROFILE;
  const daemon = isLiveValidationDaemonProfile(target.profile);
  // Only the legacy isolated Railway daemon lane is bound to its original PR.
  const corePrNumber = target.profile === LIVE_VALIDATION_DAEMON_PROFILE && !local
    ? LIVE_VALIDATION_DAEMON_PR_NUMBER : liveValidationCorePrNumber(target.profile);
  const captureCoreFailures = target.captureCoreFailures === true;
  const coreBudget = coreTarget ? assertLiveValidationCoreBudget(target) : undefined;
  requireValidation(Array.isArray(profileSuites) && profileSuites.length > 0
    && profileSuites.length <= (coreTarget || semantic ? 1 : LIVE_VALIDATION_PROFILE_NAMES.length), 'LIVE_VALIDATION_PROFILE_INVALID');
  const profilesByHash = new Map(profileSuites.map(suite => {
    requireValidation(isLiveValidationProfileSuite(suite) && semantic === isSemanticLiveValidationSuite(suite)
      && (coreTarget ? isCoreLiveValidationSuite(suite, target.profile) : !isCoreLiveValidationSuite(suite)),
      'LIVE_VALIDATION_PROFILE_INVALID');
    const selected = scopedLiveValidationSuite(suite, gamingCase);
    return [validationHash(selected), coreTarget || semantic ? structuredClone(selected) : selected];
  }));
  requireValidation(profilesByHash.size === profileSuites.length, 'LIVE_VALIDATION_PROFILE_INVALID');
  let readinessObserved = false; let runClaimed = false; let admitting = false; let active = false; let admitted;
  const completed = new Set();
  const authorizeRequest = ({ method, path, headers, rawHeaders }) => {
    if (method === 'GET' && path === '/healthz') return true;
    if (Array.isArray(rawHeaders) && rawHeaders.filter((value, index) => index % 2 === 0
      && value.toLowerCase() === 'authorization').length !== 1) return false;
    if (!validationOpaqueEqual(headers.authorization, 'Bearer ' + testToken)) return false;
    if (method === 'GET' && path === '/ready') return true;
    return headers['x-arcanos-source-commit'] === identity.sourceCommit
      && headers['x-arcanos-deployment-id'] === identity.deploymentId
      && (method === 'POST' && ['/runs', '/acceptance', '/stop'].includes(path)
        || method === 'GET' && path === '/usage');
  };
  const handler = async (request, response) => {
    let ownsExecution = false; let ownsAdmission = false;
    let executionSettled = true; let responseSettled = false; let controller;
    const releaseExecution = () => { if (ownsExecution && executionSettled && responseSettled) active = false; };
    const disconnect = () => { if (!response.writableEnded) controller?.abort(); };
    try {
      if (!authorizeRequest({ method: request.method, path: request.url, headers: request.headers, rawHeaders: request.rawHeaders })) {
        return validationJson(response, { error: { code: 'LIVE_VALIDATION_IDENTITY_UNAUTHORIZED' } }, 401);
      }
      if (request.method === 'GET' && request.url === '/healthz') return validationJson(response,
        { ok: true, role: 'runtime', providerCallsEnabled: false });
      if (request.method === 'GET' && request.url === '/ready') {
        readinessObserved = true;
        return validationJson(response, { ...identity, buildManifest, readiness: { modelCredentialBound: credentialBound(apiKey),
          providerCallsEnabled: false, durableWritesEnabled: false, runtimeTimeMs: now(),
          ...(gamingCase ? { gamingCase, caseLimits: runLimits } : {}),
          ...(captureGamingFailures ? { captureGamingFailures, targetHash: validationHash(target) } : {}),
          ...(coreTarget ? { targetHash: validationHash(target), coreBudget } : {}) } });
      }
      if (request.method === 'POST' && request.url === '/runs') {
        requireValidation(readinessObserved && !runClaimed && !admitting, 'LIVE_VALIDATION_RUN_ALREADY_CLAIMED_OR_NOT_READY');
        admitting = true; ownsAdmission = true;
        const body = await readValidationJson(request, 8_192);
        const profileSuite = profilesByHash.get(body?.profileHash);
        requireValidation(body && !Array.isArray(body)
          && Object.keys(body).length === (captureCoreFailures || captureGamingFailures ? 8 : 7)
          && (captureGamingFailures ? Object.hasOwn(body, 'captureGamingFailures') && body.captureGamingFailures === true
            : !Object.hasOwn(body, 'captureGamingFailures'))
          && (captureCoreFailures ? Object.hasOwn(body, 'captureCoreFailures') && body.captureCoreFailures === true
            : !Object.hasOwn(body, 'captureCoreFailures'))
          && ['runId', 'prNumber', 'commitSha', 'runtimeDeploymentId', 'profileHash',
            'expiresAtMs', 'paidAuthorized'].every(key => Object.hasOwn(body, key))
          && /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/u.test(body.runId ?? '')
          && Number.isSafeInteger(body.prNumber) && body.prNumber > 0 && body.prNumber <= 1_000_000_000
          && (corePrNumber === undefined || body.prNumber === corePrNumber)
          && body.commitSha === identity.sourceCommit
          && body.runtimeDeploymentId === identity.deploymentId && profileSuite
          && body.paidAuthorized === true,
        'LIVE_VALIDATION_RUN_IDENTITY_MISMATCH');
        const admittedAtMs = now();
        requireValidation(Number.isSafeInteger(body.expiresAtMs) && body.expiresAtMs > admittedAtMs
          && body.expiresAtMs <= admittedAtMs + runLimits.durationMs, 'LIVE_VALIDATION_RUN_DEADLINE_INVALID');
        requireValidation(credentialBound(apiKey), 'LIVE_VALIDATION_OPENAI_KEY_REQUIRED');
        // Claim before importing the app or creating any provider transport. Failures consume the run.
        runClaimed = true;
        const observation = { moduleId: coreTarget ? 'core' : 'gaming', stage: 'generation', generationCalls: 0, auditCalls: 0 };
        const responseModelIdentity = await resolveResponseModelIdentity();
        const isSafeText = captureGamingFailures
          ? gamingFailureTextFilter(profileSuite.profiles[0], [testToken, apiKey], await resolveGamingSanitizer()) : undefined;
        const replacementProfileInstructions = solAuthority
          ? await resolveReplacementProfileInstructions() : undefined;
        const coreAuthorityOutputFormat = target.profile === LIVE_VALIDATION_CORE_REGRESSION_PROFILE
          ? await resolveCoreAuthorityOutputFormat() : undefined;
        requireValidation(body.expiresAtMs > now(), 'LIVE_VALIDATION_RUN_EXPIRED');
        const provider = createProvider({ target, identity, apiKey, gamingCase, now, expiresAtMs: body.expiresAtMs,
          observation: () => observation, getRemainingMs, responseModelIdentity, generationOnly: true,
          ...(replacementProfileInstructions ? { replacementProfileInstructions } : {}),
          ...(coreAuthorityOutputFormat ? { coreAuthorityOutputFormat } : {}),
          pairedGtaIv: isPairedLiveValidationSuite(profileSuite) });
        admitted = { ...body, profileSuite, provider, observation, isSafeText };
        try {
          const makeAdapter = coreTarget ? createCoreAdapter : createAdapter;
          admitted.adapter = await makeAdapter({ target, identity, provider,
            ...(semantic ? { currentUrls: () => profileSuite.profiles[completed.size - 1]?.input.candidateUrls ?? [] } : {}) });
          requireValidation(body.expiresAtMs > now(), 'LIVE_VALIDATION_RUN_EXPIRED');
        } catch (error) { provider.close(); throw error; }
        return validationJson(response, { admitted: true, runId: body.runId, expiresAtMs: body.expiresAtMs, identity });
      }
      requireValidation(admitted?.adapter, 'LIVE_VALIDATION_RUN_REQUIRED');
      if (request.method === 'POST' && request.url === '/stop') {
        admitted.provider.close(); return validationJson(response, { stopped: true, runId: admitted.runId });
      }
      if (request.method === 'GET' && request.url === '/usage') {
        const snapshot = admitted.provider.snapshot();
        return validationJson(response, { identity, runId: admitted.runId, commitSha: admitted.commitSha,
          prNumber: admitted.prNumber, runtimeDeploymentId: admitted.runtimeDeploymentId, profileHash: admitted.profileHash,
          status: snapshot.closed ? 'stopped' : 'active', ...snapshot });
      }
      requireValidation(request.method === 'POST' && request.url === '/acceptance', 'LIVE_VALIDATION_ROUTE_DENIED');
      requireValidation(!active, 'LIVE_VALIDATION_CONCURRENCY_LIMIT');
      const body = await readValidationJson(request, 32_768);
      const profile = admitted.profileSuite.profiles.find(item => item.id === body?.caseId);
      const paired = isPairedLiveValidationSuite(admitted.profileSuite);
      const conversational = profile?.caseId === LIVE_VALIDATION_CONVERSATIONAL_CASE_ID;
      requireValidation(profile && (!(paired || semantic || coreTarget) || profile === admitted.profileSuite.profiles[completed.size])
        && !admitted.provider.snapshot().closed && body.runId === admitted.runId && Object.keys(body).length === 3
        && !completed.has(profile.id) && !active && admitted.expiresAtMs > now()
        && validationHash(body.input) === validationHash(profile.input), 'LIVE_VALIDATION_PROFILE_OR_REPLAY_DENIED');
      // The Core adapter receives the already hash-bound fixture and validates it again.
      const parsed = coreTarget ? { ok: true, input: profile.input } : admitted.adapter.validateInput(body.input);
      requireValidation(parsed.ok, 'LIVE_VALIDATION_PROFILE_INVALID');
      const acceptanceDeadline = Math.min(now() + LIVE_VALIDATION_ACCEPTANCE_WORK_TIMEOUT_MS,
        admitted.expiresAtMs - LIVE_VALIDATION_ACCEPTANCE_RESPONSE_GRACE_MS);
      requireValidation(acceptanceDeadline > now(), 'LIVE_VALIDATION_ACCEPTANCE_DEADLINE_EXCEEDED');
      active = true; ownsExecution = true; completed.add(profile.id);
      admitted.observation.stage = 'generation';
      delete admitted.observation.timeoutStage; delete admitted.observation.budgetExhausted;
      admitted.provider.beginWorkflow(profile.id, diagnostic || solAuthority ? profile.input.prompt : undefined);
      const before = admitted.provider.snapshot();
      const stages = { source_acquisition: 'not_run', source_validation: 'not_run' };
      let moduleResult = { accepted: false }; let failed = false; let diagnosticWireStages;
      controller = new AbortController(); response.once?.('close', disconnect);
      try {
        moduleResult = await runRequest({ timeoutMs: acceptanceDeadline - now(), parentSignal: controller.signal,
          abortMessage: 'Live validation request deadline exceeded.' }, () => {
          executionSettled = false;
          const execution = Promise.resolve().then(() => coreTarget
            ? (diagnostic ? admitted.adapter.execute(parsed.input, profile.expected, { diagnostic: true, ...(checkOnly ? { checkOnly } : {}) })
              : captureCoreFailures ? admitted.adapter.execute(parsed.input, profile.expected, { captureCoreFailures: true })
                : coreHonestyDiagnostic && matchesCoreHonestyDiagnosticCase(profile)
                  ? admitted.adapter.execute(parsed.input, profile.expected, { captureCoreHonesty: true })
                  : admitted.adapter.execute(parsed.input, profile.expected))
            : admitted.adapter.execute(parsed.input, {
              onSourceAcquisition: status => { stages.source_acquisition = status; },
              onSourceValidation: status => { stages.source_validation = status; },
              onFailure: () => {},
            }, conversational ? 'model_knowledge' : undefined, ...(semantic ? [profile.id] : []),
            ...(captureGamingFailures ? [{ captureGamingFailures, isSafeText: admitted.isSafeText }] : [])));
          const settle = () => { executionSettled = true; releaseExecution(); };
          void execution.then(settle, settle); return execution;
        });
        diagnosticWireStages = admitted.provider.endWorkflow();
      } catch { failed = true; admitted.provider.close(); }
      const after = admitted.provider.snapshot();
      const delta = Object.fromEntries(['providerCalls', 'generationCalls', 'auditCalls'].map(key => [key, after.usage[key] - before.usage[key]]));
      if (coreTarget) {
        const localLong = target.profile === LIVE_VALIDATION_DAEMON_RESILIENCE_PROFILE;
        const observation = projectLiveValidationCoreObservation(moduleResult.observation, profile, target);
        const providerWorkflowPassed = !failed && !after.closed && after.counts.pendingRequests === 0
          && delta.auditCalls === 0 && delta.providerCalls === profile.expected.requiredModelStages.length
          && delta.generationCalls === delta.providerCalls
          && (!localLong || after.stages.length === 1 && after.stages[0].outcome === 'completed');
        const verifiedExecution = observation?.answerMode === profile.input.answerMode
          && observation.checks.authorityModel && observation.checks.requiredModelStages;
        const criteriaPassed = observation?.checks[profile.expected.criteria];
        const profilePassed = Boolean(providerWorkflowPassed && verifiedExecution && criteriaPassed && moduleResult.accepted === true);
        const approvedAnswerAvailable = Boolean(localLong && providerWorkflowPassed && verifiedExecution && moduleResult.accepted === true);
        const failureCode = profilePassed ? null : !providerWorkflowPassed ? 'CORE_VALIDATION_PROVIDER_WORKFLOW_FAILED'
          : approvedAnswerAvailable && criteriaPassed === false ? 'CORE_VALIDATION_CRITERIA_FAILED'
            : observation && LIVE_VALIDATION_CORE_FAILURE_CODES.includes(moduleResult.failureCode) ? moduleResult.failureCode
            : 'CORE_VALIDATION_OBSERVATION_INVALID';
        const completedSemanticRejection = providerWorkflowPassed && verifiedExecution && observation.criteriaChecks
          && criteriaPassed === false && moduleResult.accepted === false && failureCode === 'CORE_VALIDATION_CRITERIA_FAILED';
        if (!profilePassed && !completedSemanticRejection && !approvedAnswerAvailable) admitted.provider.close();
        const pairCompleted = diagnostic && (profilePassed || completedSemanticRejection);
        const diagnosticEvidence = pairCompleted && diagnosticWireStages
          ? projectLiveValidationCoreDiagnostic(moduleResult.diagnosticEvidence, profile, observation, diagnosticWireStages,
            { checkOnly, requireClearDimensions: checkOnly }) : null;
        if ((diagnostic && moduleResult.privateAnswer !== undefined)
          || (!diagnostic && moduleResult.diagnosticEvidence !== undefined) || (pairCompleted && !diagnosticEvidence)) {
          admitted.provider.close();
          requireValidation(false, 'LIVE_VALIDATION_CORE_DIAGNOSTIC_EVIDENCE_INVALID');
        }
        const failureCaptureAllowed = captureCoreFailures && completedSemanticRejection;
        const failureEvidence = failureCaptureAllowed
          ? projectLiveValidationCoreFailure(moduleResult.failureEvidence, profile, observation) : null;
        if (failureCaptureAllowed ? !failureEvidence : moduleResult.failureEvidence !== undefined) {
          admitted.provider.close();
          requireValidation(false, 'LIVE_VALIDATION_CORE_FAILURE_EVIDENCE_INVALID');
        }
        const honestyEvidence = coreHonestyDiagnostic && completedSemanticRejection
          ? projectLiveValidationCoreHonestyEvidence(moduleResult.honestyEvidence, profile, observation) : null;
        const longResponseEvidence = localLong && moduleResult.longResponseEvidence !== undefined
          ? projectLiveValidationDaemonLongResponseEvidence(moduleResult.longResponseEvidence) : null;
        if ((moduleResult.longResponseEvidence !== undefined && !longResponseEvidence)
          || (localLong && moduleResult.accepted === true && (!observation?.criteriaChecks || !longResponseEvidence?.approvedCriteriaChecks
            || (longResponseEvidence.criterion === 'PASSED') !== criteriaPassed
            || validationHash(longResponseEvidence.approvedCriteriaChecks) !== validationHash(observation.criteriaChecks)))
          || (localLong && moduleResult.accepted !== true && longResponseEvidence?.stage === 'case-criteria')) {
          admitted.provider.close();
          requireValidation(false, 'LIVE_VALIDATION_DAEMON_LONG_EVIDENCE_INVALID');
        }
        if (approvedAnswerAvailable && !matchesLiveValidationDaemonApprovedAnswer(longResponseEvidence, moduleResult.privateAnswer)) {
          admitted.provider.close();
          requireValidation(false, 'LIVE_VALIDATION_APPROVED_ANSWER_INTEGRITY_FAILED');
        }
        const coreValue = { identity, caseId: profile.id, profilePassed, providerDelta: delta, failureCode, providerWorkflowPassed,
          observation, durableWrites: 0, playerPersistence: 0, productionChanged: false,
          ...(localLong ? { approvedAnswerAvailable } : {}),
          ...(longResponseEvidence ? { longResponseEvidence } : {}),
          ...(diagnosticEvidence ? { diagnosticEvidence } : {}), ...(failureEvidence ? { failureEvidence } : {}),
          ...(honestyEvidence ? { honestyEvidence } : {}),
          ...(!diagnostic && (localLong ? approvedAnswerAvailable : profilePassed) && typeof moduleResult.privateAnswer === 'string'
            ? { privateAnswer: moduleResult.privateAnswer } : {}) };
        const serialized = JSON.stringify(coreValue);
        const containsPrivateDiagnostics = diagnostic || captureCoreFailures || localLong;
        const checkedEvidence = containsPrivateDiagnostics ? serialized.toLowerCase() : serialized;
        const checkedTestToken = containsPrivateDiagnostics ? testToken.toLowerCase() : testToken;
        const checkedApiKey = containsPrivateDiagnostics ? apiKey?.toLowerCase() : apiKey;
        if (checkedEvidence.includes(checkedTestToken) || (checkedApiKey && checkedEvidence.includes(checkedApiKey))) {
          admitted.provider.close();
          requireValidation(false, 'LIVE_VALIDATION_SECRET_IN_EVIDENCE');
        }
        return validationJson(response, coreValue);
      }
      const observation = admitted.adapter.getLastObservation(); const constructionStarted = now();
      const failureCode = admitted.observation.budgetExhausted ? 'BUDGET_EXHAUSTED'
        : admitted.observation.timeoutStage === 'generation' ? 'MODEL_TIMEOUT' : moduleResult.failureCode;
      const semanticPass = !failed && !after.closed && (!semantic || moduleResult.privateSemantic?.accepted === true)
        && validationProfilePassed(profile, moduleResult, observation, delta);
      // Evidence is a closed projection: raw provider bodies, source passages and answers never enter it.
      const evidence = createLivePreviewEvidence({ sourceCommit: identity.sourceCommit,
        approvedSourceCommit: identity.sourceCommit, deploymentId: identity.deploymentId, moduleId: 'gaming', mode: LIVE_PREVIEW_MODE }, {
        caseId: profile.caseId, result: moduleResult.result, presentation: moduleResult.presentation, failureCode,
        answerGrounding: moduleResult.answerGrounding,
        acceptanceProfile: conversational ? LIVE_PREVIEW_CONVERSATIONAL_PROFILE : LIVE_PREVIEW_PRESENTATION_PROFILE,
        usage: { ...after.usage, ...delta, limits: after.limits }, stages: {
          authorization: 'passed', budget: admitted.observation.budgetExhausted ? 'exhausted' : 'passed', ...stages,
          generation: failureCode === 'MODEL_TIMEOUT' ? 'timed_out'
            : observation?.stages.generation.status === 'passed' ? 'passed' : delta.generationCalls > 0 ? 'failed' : 'not_run',
          answer_audit: 'not_run', delivery: semanticPass && moduleResult.accepted ? 'passed' : 'rejected' } });
      const verify = semantic && !conversational ? verifyDiscoveredGamingEvidence : verifyLivePreviewEvidence;
      const verification = verify(evidence, { sourceCommit: identity.sourceCommit,
        approvedSourceCommit: identity.sourceCommit, deploymentId: identity.deploymentId, moduleId: 'gaming', mode: LIVE_PREVIEW_MODE });
      const profilePassed = semanticPass && verification.status === 'PASS';
      if ((paired || semantic) && !profilePassed) admitted.provider.close();
      if (observation) observation.stages.response = { status: 'passed', elapsedMs: Math.max(0, now() - constructionStarted) };
      let failure;
      if (captureGamingFailures && !profilePassed && !failed && !after.closed && !controller.signal.aborted
        && delta.providerCalls === 3 && delta.generationCalls === 3 && delta.auditCalls === 0) {
        try {
          failure = captureGamingFailure(moduleResult, { entry: profile, observation, evidence, identity,
            ledger: after, isSafeText: admitted.isSafeText });
        } catch { /* A malformed diagnostic is withheld. Preserve the original rejection and usage. */ }
      }
      // A rejected profile needs only the bounded replay verdicts. Do not echo the unfiltered
      // trace (including acquired text) alongside the separately screened private failure.
      const trace = moduleResult.privateSemantic;
      const privateSemantic = profilePassed ? trace : { checks: (trace?.checks ?? [])
        .filter(item => [2, 3, 4].includes(item.check) && ['FAIL', 'BLOCKED'].includes(item.status))
        .map(({ check, status }) => ({ check, status })) };
      const value = { identity, caseId: profile.id, evidence, observation, verification,
        profilePassed, providerDelta: delta,
        durableWrites: 0, playerPersistence: 0, productionChanged: false,
        ...(semantic && trace ? { privateSemantic } : {}), ...(failure ? { gamingFailure: failure } : {}),
        ...(profilePassed && moduleResult.privateAnswer
          ? { privateAnswer: moduleResult.privateAnswer } : {}) };
      const serialized = JSON.stringify(value).toLowerCase();
      requireValidation(!serialized.includes(testToken.toLowerCase()) && (!apiKey || !serialized.includes(apiKey.toLowerCase())),
        'LIVE_VALIDATION_SECRET_IN_EVIDENCE');
      return validationJson(response, value);
    } catch (error) {
      const code = /^[A-Z][A-Z0-9_]{0,100}$/u.test(error?.code ?? '') ? error.code : 'LIVE_VALIDATION_REQUEST_FAILED';
      validationJson(response, { error: { code } }, code === 'LIVE_VALIDATION_CONCURRENCY_LIMIT' ? 429 : 403);
    } finally {
      response.off?.('close', disconnect); responseSettled = true; releaseExecution();
      if (ownsAdmission) admitting = false;
    }
  };
  return { authorizeRequest, handler, close: () => admitted?.provider.close() };
}

/** Match the real Trinity allocation to the paid guard before importing its consumers. */
export function configureLiveValidationModelRuntime(authority, writeRuntimeEnv, replacementBehavioralProfile, profile) {
  if (replacementBehavioralProfile) {
    writeRuntimeEnv('ARCANOS_GPT61_AUTHORITY_MODEL', authority);
    writeRuntimeEnv('ARCANOS_BEHAVIORAL_PROFILE_ID', replacementBehavioralProfile);
    writeRuntimeEnv('TRINITY_PRIMARY_REASONING_MODEL', liveValidationCoreStageModels(authority, profile).reasoning);
    writeRuntimeEnv('ARCANOS_GPT61_AUTHORITY_ENABLED', 'true');
  } else {
    writeRuntimeEnv('AI_MODEL', authority);
  }
  writeRuntimeEnv('TRINITY_REASONING_MAX_OUTPUT_TOKENS', String(LIVE_VALIDATION_TOKEN_LIMITS.maxOutputTokensPerRequest));
}

/**
 * The Gaming live profiles budget generation requests only and refuse a review request.
 * They therefore measure the answer path without the semantic review, and their receipts are
 * no evidence for reviewed prose. A profile that budgets the review needs its own approval.
 */
export function configureLiveValidationGamingReview(writeRuntimeEnv) {
  writeRuntimeEnv('ARCANOS_GAMING_EVIDENCE_JUDGE', 'legacy');
}

async function realGamingAdapter({ target, provider, currentUrls }) {
  const { APPLICATION_CONSTANTS } = await import('../dist/shared/constants.js');
  const authority = resolveLiveValidationModels(target.models, APPLICATION_CONSTANTS);
  const { writeRuntimeEnv } = await import('../dist/platform/runtime/env.js');
  configureLiveValidationModelRuntime(authority, writeRuntimeEnv);
  configureLiveValidationGamingReview(writeRuntimeEnv);
  for (const [name, value] of [['RUN_WORKERS', 'false'], ['ALLOW_MOCK_OPENAI', 'false'],
    ['ARCANOS_GAMING_DISCOVERY_ENABLED', 'false'], ['LOG_LEVEL', 'error']]) writeRuntimeEnv(name, value);
  const { createOpenAIAdapter } = await import('../dist/core/adapters/openai.adapter.js');
  const { runGameplayPipeline } = await import('../dist/services/gamingPipeline.js');
  const { createLiveValidationGamingAdapter } = await import('../dist/liveValidationGamingAdapter.js');
  // A noncredential placeholder keeps only the direct guard responsible for the validation key.
  const client = createOpenAIAdapter({ apiKey: 'validation-provider-placeholder', maxRetries: 0, timeout: 120_000,
    fetch: provider.fetch }).getClient();
  const guard = createLiveValidationSourceGuard({ forbiddenOrigins: [target.publicOrigin],
    forbiddenHostnames: ['acranos-production.up.railway.app', 'arcanos-worker-production.up.railway.app'] });
  const sourceGuard = url => {
    const permitted = guard(url);
    // Check every redirect hop too. No search API or unpriced third-party provider.
    if (currentUrls) requireValidation(currentUrls().includes(permitted), 'LIVE_VALIDATION_SOURCE_URL_FORBIDDEN');
    return permitted;
  };
  return createLiveValidationGamingAdapter((input, prepared, hooks) => runGameplayPipeline(input, prepared,
    { client, skipStoredRetrieval: true, ...hooks }), { sourceGuard });
}

async function realCoreAdapter({ target, provider }) {
  const authorityModel = liveValidationCoreAuthorityModel(target);
  requireValidation(authorityModel, 'LIVE_VALIDATION_MODELS_INVALID');
  const replacementAuthority = isLiveValidationSolAuthorityProfile(target.profile);
  const replacementBehavioralProfile = replacementAuthority
    ? (await import('../dist/shared/gpt/arcanosBehavioralProfile.js')).ARCANOS_BEHAVIORAL_PROFILE_ID : undefined;
  const { writeRuntimeEnv } = await import('../dist/platform/runtime/env.js');
  configureLiveValidationModelRuntime(authorityModel, writeRuntimeEnv, replacementBehavioralProfile, target.profile);
  for (const [name, value] of [['RUN_WORKERS', 'false'], ['ALLOW_MOCK_OPENAI', 'false'], ['LOG_LEVEL', 'error']]) writeRuntimeEnv(name, value);
  const { createOpenAIAdapter } = await import('../dist/core/adapters/openai.adapter.js');
  const { runArcanosCoreQuery } = await import('../dist/services/arcanos-core.js');
  const { createLiveValidationCoreAdapter } = await import('../dist/liveValidationCoreAdapter.js');
  const client = createOpenAIAdapter({ apiKey: 'validation-provider-placeholder', maxRetries: 0, timeout: 120_000,
    fetch: provider.fetch }).getClient();
  return createLiveValidationCoreAdapter(params => runArcanosCoreQuery({ ...params, client }), {
    authorityModel, replacementAuthority,
    structuredCoreAuthority: target.profile === LIVE_VALIDATION_CORE_REGRESSION_PROFILE,
    deliverReplacementAnswer: isLiveValidationDaemonProfile(target.profile) || target.profile === LIVE_VALIDATION_CORE_REGRESSION_PROFILE
      || target.profile === CORE_HONESTY_DIAGNOSTIC_PROFILE,
    recordRegressionCriteria: target.profile === LIVE_VALIDATION_CORE_REGRESSION_PROFILE || target.profile === CORE_HONESTY_DIAGNOSTIC_PROFILE,
    longResponseFixture: target.profile === LIVE_VALIDATION_DAEMON_RESILIENCE_PROFILE
  });
}

export async function startValidationRuntime(environment = process.env) {
  assertValidationRoleCredentials('runtime', environment);
  requireValidation(readdirSync(process.cwd()).length === 0, 'LIVE_VALIDATION_EMPTY_RUNTIME_DIRECTORY_REQUIRED');
  const target = validateLiveValidationTarget(JSON.parse(environment.ARCANOS_LIVE_VALIDATION_TARGET_JSON ?? 'null'));
  const buildManifest = JSON.parse(readFileSync('/opt/validation/build.json', 'utf8'));
  const identity = validationIdentity({ target, role: 'runtime', environment, manifest: buildManifest, repositoryRoot: ROOT });
  const enabledProfiles = liveValidationCoreCaseIds(target.profile) ? [target.profile] : LIVE_VALIDATION_PROFILE_NAMES;
  const profileSuites = enabledProfiles.map(name => readLiveValidationProfiles(ROOT, name));
  const { runWithRequestAbortTimeout, getRequestRemainingMs } = await import('@arcanos/runtime');
  const application = createValidationRuntimeApplication({ target, identity, profileSuites, buildManifest,
    testToken: environment.ARCANOS_LIVE_VALIDATION_TEST_TOKEN, apiKey: environment.ARCANOS_LIVE_PREVIEW_OPENAI_API_KEY,
    runRequest: runWithRequestAbortTimeout, getRemainingMs: getRequestRemainingMs });
  const port = environment.PORT ?? '8080';
  requireValidation(/^[1-9][0-9]{0,4}$/u.test(String(port)) && Number(port) <= 65_535, 'LIVE_VALIDATION_PORT_INVALID');
  const server = createServer(application.handler);
  server.requestTimeout = 330_000; server.headersTimeout = 5_000; server.keepAliveTimeout = 1_000; server.maxHeadersCount = 32;
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(Number(port), '::', resolve); });
  const close = () => { application.close(); server.closeAllConnections(); server.close(); };
  process.once('SIGTERM', close); process.once('SIGINT', close);
  return { server, close };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  startValidationRuntime().catch(() => { console.error('LIVE_VALIDATION_RUNTIME_START_BLOCKED'); process.exitCode = 1; });
}
