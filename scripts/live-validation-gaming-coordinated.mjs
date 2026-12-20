/** Signed local Gaming workflows. Only the controller-owned child loads the application. */
import { randomBytes, randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { isDeepStrictEqual } from 'node:util';
import { requireValidation, validationHash } from './live-validation-bootstrap.mjs';
import { coordinatedLimits, coordinatedStageModels, coordinatedUsageComplete, COORDINATED_MODEL_POLICY, COORDINATED_BEHAVIOR,
  COORDINATED_CASES, COORDINATED_PROFILE, COORDINATED_SLOT, COORDINATED_STAGES, COORDINATED_SWTOR_CASE } from './live-validation-budget.mjs';
import { createLiveValidationSourceGuard } from './live-validation-egress.mjs';
import { createLiveValidationProvider } from './live-validation-provider.mjs';
import { validateLiveValidationTarget } from './live-validation-target.mjs';
import { configureLiveValidationModelRuntime } from './start-live-validation-runtime.mjs';
import { readLiveValidationProfiles, scopedLiveValidationSuite } from './live-validation-profiles.mjs';

const QUERY = 'arcanos_gaming_hybrid_query';
const CANDIDATES = 'arcanos_gaming_submit_candidates';
const denied = () => { throw new Error('Unexpected Gaming operation'); };
const cleanupReserveMs = 25_000;
const code = value => /^LIVE_VALIDATION_[A-Z0-9_]+$/u.test(value) ? value : 'LIVE_VALIDATION_COORDINATED_FAILED';
const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value) ? value : undefined;

export function projectCoordinatedPipelineStage(event, observed) {
  const { stage, phase, timedOut } = event;
  if (!['selection', 'intake', 'reasoning', 'final', 'generation'].includes(stage)
    || !['started', 'completed', 'failed'].includes(phase)) return;
  const status = timedOut ? 'timed_out' : phase;
  const elapsedMs = observed.liveValidationDuration(event.elapsedMs);
  const intakeFailure = stage === 'intake' && phase === 'failed'
    && observed.GAMING_INTAKE_FAILURES.includes(event.intakeFailure)
    && (event.intakeFailure === 'timeout') === Boolean(timedOut) ? event.intakeFailure : undefined;
  const generationFailure = stage === 'generation' && phase === 'failed' && !timedOut
    && observed.GAMING_GENERATION_FAILURES.includes(event.generationFailure) ? event.generationFailure : undefined;
  const citationResolution = stage === 'generation'
    && observed.projectGamingCitationResolution(event.citationResolution, phase === 'completed' ? 'passed' : status);
  const integrityFailure = stage === 'generation' && observed.gamingIntegrityFailure(event.integrityFailure, generationFailure);
  const claimCounts = stage === 'generation' && (integrityFailure || phase === 'completed')
    && observed.projectGamingClaimCounts(event.claimCounts);
  return { status, ...(elapsedMs !== null ? { elapsedMs } : {}),
    ...((intakeFailure || generationFailure) ? { failureKind: intakeFailure || generationFailure } : {}),
    ...(integrityFailure ? { integrityFailure } : {}), ...(citationResolution ? { citationResolution } : {}),
    ...(claimCounts ? { claimCounts } : {}) };
}

export function firstCoordinatedFailure(boundary, terminalCode, pipelineFailure, preflightFailure, providerStages) {
  if (preflightFailure) return preflightFailure;
  let completedGeneration = 0;
  for (const event of providerStages) {
    if (event.outcome === 'failed') {
      return { stage: event.stage === 'generation' ? COORDINATED_STAGES[completedGeneration]?.stage ?? 'generation' : event.stage,
        code: event.code ?? terminalCode };
    }
    if (event.stage === 'generation') completedGeneration++;
  }
  if (pipelineFailure) return { ...pipelineFailure, code: pipelineFailure.integrityFailure ?? pipelineFailure.failureKind
    ?? (pipelineFailure.status === 'timed_out' ? 'LIVE_VALIDATION_PROVIDER_TIMEOUT' : terminalCode) };
  if (terminalCode === 'LIVE_VALIDATION_GAMING_QUESTION_COVERAGE_INSUFFICIENT') return { stage: 'selection', code: terminalCode };
  if (terminalCode === 'LIVE_VALIDATION_GAMING_REQUIRED_SUPPLIED_GUIDE_UNAVAILABLE') return { stage: 'acquisition', code: terminalCode };
  return { stage: boundary, code: terminalCode };
}

// Evaluation only. The production presentation binding and evidence checks must pass independently.
export function matchesCoordinatedOracle(id, body) {
  const text = body.answer?.response ?? '';
  const passages = text.split(/\n+/u).filter(line => /\[\d+\]/u.test(line));
  if (!passages.length) return false;
  const cited = passages.join(' ');
  const denial = /\b(?:never|not|no|avoid|skip|without|cannot|can['’]t|don['’]t|doesn['’]t|instead of|rather than)\b/iu;
  const statements = passages.flatMap(line => line.split(/(?<=[.!?])\s+/u));
  const ventureDetail = () => statements.some(sentence => /\bVentures?\b/iu.test(sentence)
    && /\b(?:objectives?|stages?|difficulty|challenges?|progress|rewards?)\b/iu.test(sentence) && !denial.test(sentence));
  switch (id) {
    case 'swtor-ventures':
      return body.effectivePatch === '8.0' && body.applicabilityStatus === 'partially_verified'
        && /version 8\.0 only/iu.test(text) && ventureDetail();
    case 'swtorista-followup':
      return body.applicabilityStatus === 'unverified' && !body.effectivePatch && ventureDetail()
        && /pre-release/iu.test(text) && /8\.0 has not been independently verified/iu.test(text)
        && /(?:published|updated) on \d{4}-\d\d-\d\d/iu.test(text);
    case 'elden-ring-guard-counter':
      return !denial.test(cited) && !/\b(?:grants?|yields?|awards?|gives?|earns?)\s+(?:you\s+)?\d+\b/iu.test(cited)
        && passages.some(line =>
        /\bblock(?:ing|ed)?\b.{0,160}?\bimmediately\s+(?:use|perform|launch|follow (?:up )?with|press|do)\s+(?:a |the )?(?:heavy|strong) attack\b/iu.test(line)
        || /\b(?:use|perform|launch|press|do)\s+(?:a |the )?(?:heavy|strong) attack\b\s+(?:right|immediately) after blocking\b/iu.test(line));
    case 'gta-iv-pay-and-spray':
      return passages.some(line => /pay ['’]?n['’]? spray/iu.test(line) && /wanted level|lose the (?:police|cops)/iu.test(line)
        && /\b(?:only if|provided|as long as|make sure|ensure|if)\b.{0,60}\b(?:police|cops|officers) (?:cannot|can['’]t|must not|don['’]t|do not) see.{0,60}enter/iu.test(line))
        && !/\b(?:unless|even if|even when|regardless|without having to)\b/iu.test(cited)
        && !/\b(?:not|never|don['’]t|avoid)\s+(?:drive|driving|enter|entering|use|using)\b/iu.test(cited);
    case 'skyrim-transmute-iron':
      return !denial.test(cited) && passages.some(line =>
        /\biron ore (?:in)?to (?:a piece of )?silver ore\b/iu.test(line)
        && (/\bsilver ore (?:in)?to gold ore first\b/iu.test(line)
          || /\bsilver ore (?:takes priority|is (?:used|converted|transmuted) first)\b/iu.test(line)))
        && !/\biron ore (?:takes priority|is (?:used|converted|transmuted) first|(?:in)?to silver ore first)\b/iu.test(cited);
    case 'minecraft-spyglass-holdout': {
      // Score the recipe separately from adjacent setup advice. An extra
      // quantified ingredient invalidates the otherwise correct pair.
      const ingredients = statements.filter(sentence => /\b(?:copper|amethyst|ingredients?|requires?|needs?|add|use)\b/iu.test(sentence));
      return ingredients.some(line => /\bspyglass\b/iu.test(line)
        && /\b(?:craft\w*|needs?|requires?|ingredients?|recipe)\b/iu.test(line)
        && /\b(?:two|2) copper ingots\b/iu.test(line) && /\b(?:an|one|1) amethyst shard\b/iu.test(line))
        && [...cited.matchAll(/\b(\w+) (copper ingots?|amethyst shards?)\b/giu)].every(([, count, item]) =>
          /^copper/iu.test(item) ? /^(?:two|2)$/iu.test(count) : /^(?:an|one|1)$/iu.test(count))
        && ingredients.every(sentence => !denial.test(sentence)
          && !/\b(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s+\p{L}/iu.test(
            sentence.replace(/\b(?:(?:two|2) copper ingots|(?:an|one|1) amethyst shard)\b/giu, ' ')));
    }
    default: return false;
  }
}

/** Classify validated tool failures separately from transport or representation drift.
 * Never copy provider text, tool error strings or arbitrary reason codes into receipts. */
export function checkedGamingResult(status, data, sequence, name, isGamingMcpOutput) {
  const rpc = data?.result;
  const output = rpc?.structuredContent;
  const invalid = 'LIVE_VALIDATION_GAMING_MCP_INVALID';
  requireValidation(status === 200 && data?.id === sequence && !data.error && rpc
    && Array.isArray(rpc.content) && rpc.content.length === 1 && rpc.content[0]?.type === 'text'
    && typeof rpc.content[0].text === 'string', invalid);
  if (rpc.isError === true && output === undefined) requireValidation(false, 'LIVE_VALIDATION_GAMING_TOOL_ERROR');
  let visible;
  try { visible = JSON.parse(rpc.content[0].text); } catch { requireValidation(false, invalid); }
  requireValidation(isGamingMcpOutput(name, output) && isDeepStrictEqual(visible, output), invalid);
  if (rpc.isError === true && output.statusCode >= 400) {
    const reason = output.result?.reason;
    requireValidation(false, ['GENERATION_UNAVAILABLE', 'PROVIDER_TIMEOUT_WITH_EVIDENCE', 'INVALID_GENERATED_ANSWER',
      'QUESTION_COVERAGE_INSUFFICIENT', 'REQUIRED_SUPPLIED_GUIDE_UNAVAILABLE'].includes(reason)
      ? 'LIVE_VALIDATION_GAMING_' + reason : 'LIVE_VALIDATION_GAMING_TOOL_ERROR');
  }
  requireValidation((rpc.isError === undefined || rpc.isError === false) && output.statusCode === 200, invalid);
  return output.result;
}

async function openSignedRouter(signal, execute) {
  const { default: express } = await import('express');
  const { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } = await import('jose');
  const { GAMING_MCP_PATH, GAMING_QUERY_SCOPE, isGamingMcpOutput } = await import('../dist/shared/chatgpt/gamingMcpContract.js');
  const { readGamingAuthConfiguration } = await import('../dist/chatgpt/gamingAuth.js');
  const { createChatGptGamingMcpRouter } = await import('../dist/routes/chatgptGamingMcp.js');
  const { createPublicProviderRateLimitMiddleware } = await import('../dist/transport/http/middleware/publicProviderAdmission.js');
  const owner = randomUUID();
  const configuration = readGamingAuthConfiguration(name => ({
    CHATGPT_GAMING_ENABLED: 'true', CHATGPT_GAMING_ISSUER: 'https://local-validation.invalid/',
    CHATGPT_GAMING_RESOURCE: 'https://local-validation.invalid' + GAMING_MCP_PATH,
    CHATGPT_GAMING_JWKS_URL: 'https://local-validation.invalid/jwks', CHATGPT_GAMING_OWNER_SUBJECT: owner
  })[name]);
  const keys = await generateKeyPair('RS256');
  const keyResolver = createLocalJWKSet({ keys: [{ ...await exportJWK(keys.publicKey), alg: 'RS256', kid: 'validation' }] });
  const app = express();
  app.use(createChatGptGamingMcpRouter({ configuration, verification: { keyResolver, readEnvironmentValue: () => undefined },
    providerAdmission: createPublicProviderRateLimitMiddleware({ maxRequests: 30, clientMaxRequests: 30 }),
    execute: (principal, name, args, options) => execute(principal, name, args, options) }));
  const server = createServer(app);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  let sequence = 0;
  async function call(name, args, requestSignal = signal) {
    const bearer = name && await new SignJWT({ scope: GAMING_QUERY_SCOPE })
      .setIssuer(configuration.issuer).setAudience(configuration.resource).setSubject(owner)
      .setIssuedAt().setExpirationTime('180s').setProtectedHeader({ alg: 'RS256', typ: 'at+jwt', kid: 'validation' })
      .sign(keys.privateKey);
    const response = await fetch(origin + GAMING_MCP_PATH, {
      method: 'POST', signal: requestSignal, redirect: 'error',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream',
        ...(name ? { authorization: 'Bearer ' + bearer } : {}) },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++sequence, method: name ? 'tools/call' : 'tools/list',
        ...(name ? { params: { name, arguments: args } } : {}) })
    });
    const data = await response.json().catch(() => undefined);
    if (!name) return requireValidation(response.status === 401 && data, 'LIVE_VALIDATION_LOCAL_REHEARSAL_AUTH_FAILED');
    return checkedGamingResult(response.status, data, sequence, name, isGamingMcpOutput);
  }
  return { origin, call, close: async () => {
    const closed = once(server, 'close');
    server.close();
    server.closeAllConnections();
    await closed;
  } };
}

async function runtime(target, fixture, suite) {
  if (fixture) fixture.installGamingRehearsal(suite);
  const { ARCANOS_BEHAVIORAL_PROFILE: behavior } = await import('../dist/shared/gpt/arcanosBehavioralProfile.js');
  const { writeRuntimeEnv } = await import('../dist/platform/runtime/env.js');
  requireValidation(behavior.id === COORDINATED_BEHAVIOR, 'LIVE_VALIDATION_COORDINATED_INVALID');
  configureLiveValidationModelRuntime(coordinatedStageModels(target.models).final, writeRuntimeEnv, behavior.id,
    COORDINATED_MODEL_POLICY);
  // The controller starts this child in its owned, disposable scratch directory.
  for (const [name, value] of Object.entries({ ARC_MEMORY_PATH: resolve('memory'), ARC_LOG_PATH: resolve('log'),
    ARCANOS_PROCESS_KIND: 'web', RUN_WORKERS: 'false', ALLOW_MOCK_OPENAI: 'false',
    ARCANOS_GAMING_DISCOVERY_ENABLED: 'false', ARCANOS_GAMING_HYBRID_BACKEND_DISCOVERY_ENABLED: 'false',
    ARCANOS_GAMING_RAG_ENABLED: 'false', LOG_LEVEL: 'error' })) writeRuntimeEnv(name, value);
  const { createOpenAIAdapter } = await import('../dist/core/adapters/openai.adapter.js');
  const { createGamingHybridWorkflow } = await import('../dist/services/gamingHybridKnowledge.js');
  const { evaluateGamingHybridCandidates } = await import('../dist/services/gamingHybridCandidates.js');
  const { resolveGamingDocument } = await import('../dist/services/gamingDocumentResolution.js');
  const { runGameplayPipeline } = await import('../dist/services/gamingPipeline.js');
  const { createGamingMcpExecutor } = await import('../dist/chatgpt/gaming.js');
  const { hasBoundGamingPresentedAnswer, GAMING_PRESENTED_ANSWER } = await import('../dist/shared/gaming/gamingPresentedAnswerBinding.js');
  const { assertGenerativeModelResponseIdentity } = await import('../dist/shared/gpt/generativeModelPolicyCore.js');
  const observed = await import('../dist/shared/gaming/liveValidationObservation.js');
  const { getRequestRemainingMs } = await import('../packages/arcanos-runtime/dist/index.js');
  const guard = createLiveValidationSourceGuard({ forbiddenOrigins: [target.publicOrigin],
    forbiddenHostnames: ['up.railway.app'] });
  return (entry, options) => {
    const { query, candidateUrls } = entry.input;
    const provider = createLiveValidationProvider({ ...options, target, generationOnly: true, gamingCase: entry.id,
      responseModelIdentity: assertGenerativeModelResponseIdentity, getRemainingMs: getRequestRemainingMs,
      replacementProfileInstructions: behavior.instructions,
      ...(fixture ? { fetchImplementation: fixture.simulatedGamingProvider } : {}) });
    const client = createOpenAIAdapter({ apiKey: 'validation-provider-placeholder', maxRetries: 0, timeout: 120_000,
      fetch: provider.fetch }).getClient();
    let acquired, generated, assessment, evidenceHash, fingerprints, pipelineFailure, deniedHop = false;
    const pipeline = {};
    const pipelineDetails = {};
    const onStage = event => {
      const detail = projectCoordinatedPipelineStage(event, observed);
      if (!detail) return;
      pipeline[event.stage] = detail.status;
      pipelineDetails[event.stage] = detail;
      if (event.phase === 'failed' && !pipelineFailure) pipelineFailure = { stage: event.stage, ...detail };
    };
    const workflow = createGamingHybridWorkflow({
      retrieve: async () => ({ context: '', sources: [], evidence: [], sourceKnown: false }), ingest: denied,
      evaluateCandidates: async (submission, actor, dependencies) => {
        acquired = await evaluateGamingHybridCandidates(submission, actor, { ...dependencies,
          resolveDocument: (url, chars, options) => resolveGamingDocument(url, chars, { ...options, onRequestUrl: hop => {
            try { requireValidation(candidateUrls.includes(guard(hop)), 'LIVE_VALIDATION_SOURCE_URL_FORBIDDEN'); }
            catch (error) { deniedHop = true; throw error; }
            options?.onRequestUrl?.(hop);
          } }) });
        // Acquisition can succeed before selection or generation withholds.
        if (acquired.accepted.length) evidenceHash = validationHash(acquired.accepted.map(row => [row.publicUrl, row.document.text]));
        return acquired;
      },
      generate: async (input, prepared) => {
        requireValidation(!deniedHop && acquired?.accepted.length && prepared && input.prompt === query.question && input.game === query.game
          && acquired.accepted.every(row => candidateUrls.includes(row.publicUrl)
            && row.sourceAssessment.gates.identity === 'verified' && row.sourceAssessment.gates.security === 'verified'),
          'LIVE_VALIDATION_GAMING_EVIDENCE_REQUIRED');
        generated = await runGameplayPipeline(input, prepared, { client, skipStoredRetrieval: true, onStage,
          onEvidenceAssessment: value => { assessment = value; } });
        return generated;
      }
    });
    const execute = createGamingMcpExecutor({ hybridQuery: workflow.query, candidates: workflow.candidates });
    return { provider, execute, pipeline, pipelineDetails,
      get pipelineFailure() { return pipelineFailure; }, get evidenceHash() { return evidenceHash; },
      get fingerprints() {
        return { ...fingerprints,
          ...(hash(assessment?.subjectHash) ? { selectedEvidenceHash: assessment.subjectHash } : {}),
          ...(hash(assessment?.contextFingerprint) ? { evidenceContextFingerprint: assessment.contextFingerprint } : {}) };
      }, verify(body) {
      const answer = body.answer;
      const binding = generated?.data?.[GAMING_PRESENTED_ANSWER];
      requireValidation(body.state === 'answer_ready' && body.nextAction === 'answer' && body.evidenceSelected
        && body.coverageSatisfied && answer?.provenance === 'arcanos-trinity' && !generated?.data?.fallbackReason
        && generated?.data?.response === answer.response && hasBoundGamingPresentedAnswer(generated.data)
        && assessment?.decision === 'accept' && binding?.contextFingerprint === assessment.contextFingerprint
        && binding?.evidenceSubjectHash === assessment.subjectHash, 'LIVE_VALIDATION_GAMING_BINDING_INVALID');
      const sources = answer.sources.map(source => source.url);
      const citationIndices = [...answer.response.matchAll(/\[(\d+)\]/gu)].map(match => Number(match[1]));
      fingerprints = { outputHash: validationHash(answer.response), citationHash: validationHash({ sources, citationIndices }) };
      if (entry.clarification) {
        const freshness = acquired.accepted.find(row => row.publicUrl === entry.clarification)?.freshness;
        const date = freshness?.sourceDates?.sourceUpdatedAt ?? freshness?.sourceDates?.publishedAt;
        requireValidation(freshness?.sourcePreview && date && answer.response.includes('on ' + date.slice(0, 10)),
          'LIVE_VALIDATION_GAMING_SOURCE_DATE_INVALID');
      }
      requireValidation(sources.length && sources.every(url => candidateUrls.includes(url)
        && acquired.accepted.some(row => row.publicUrl === url && row.sourceAssessment.gates.identity === 'verified'))
        && citationIndices.every(index => sources[index - 1])
        && matchesCoordinatedOracle(entry.id, body), 'LIVE_VALIDATION_GAMING_ORACLE_FAILED');
      return { deliveryHash: validationHash({ response: answer.response, sources }), sourceCount: sources.length };
    } };
  };
}

/** One process per complete plan. All signing material and answer content die with the child. */
export async function runCoordinatedGaming({ target: input, identity, credential, profileHash, gamingCase, deadline, signal, beforeDispatch }) {
  const target = validateLiveValidationTarget(input, { local: true });
  const limits = coordinatedLimits(gamingCase);
  const suite = scopedLiveValidationSuite(readLiveValidationProfiles(import.meta.dirname + '/..', COORDINATED_PROFILE), gamingCase);
  const expectedIds = gamingCase === undefined ? COORDINATED_CASES : [COORDINATED_SWTOR_CASE];
  const paid = credential !== undefined;
  requireValidation(target.profile === COORDINATED_PROFILE && profileHash === validationHash(suite)
    && isDeepStrictEqual(suite.profiles.map(item => item.id), expectedIds) && expectedIds.length === limits.maxWorkflows
    && Number.isSafeInteger(deadline) && deadline > Date.now() && deadline <= Date.now() + limits.durationMs
    && (!paid || process.send && typeof beforeDispatch === 'function'), 'LIVE_VALIDATION_COORDINATED_INVALID');
  const fixture = paid ? undefined : await import('./live-validation-gaming-fixtures.mjs');
  const create = await runtime(target, fixture, suite);
  const cases = [];
  const totals = { requests: 0, providerCalls: 0, metadataRequests: 0, observedSpendMicroUsd: 0, reservedSpendMicroUsd: 0 };
  let active;
  const router = await openSignedRouter(signal, (...args) => active ? active(...args) : denied());
  let failure, firstFailure, failedCase;
  let boundary = 'signed_admission';
  let unauthenticatedAdmissionDenied = false;
  try {
    await router.call(undefined, undefined, AbortSignal.any([signal, AbortSignal.timeout(10_000)]));
    unauthenticatedAdmissionDenied = true;
    for (const entry of suite.profiles) {
      failedCase = undefined;
      boundary = 'case_budget';
      const started = Date.now();
      const expiresAtMs = Math.min(started + COORDINATED_SLOT.durationMs, deadline - cleanupReserveMs);
      requireValidation(expiresAtMs > started, 'LIVE_VALIDATION_BUDGET_EXPIRED');
      const caseSignal = AbortSignal.any([signal, AbortSignal.timeout(expiresAtMs - started)]);
      if (paid) {
        boundary = 'head_recheck';
        await beforeDispatch(caseSignal);
      }
      boundary = 'case_setup';
      caseSignal.throwIfAborted();
      const slot = create(entry, { apiKey: credential ?? 'sk-' + randomBytes(28).toString('hex'), identity, expiresAtMs });
      const item = { caseId: entry.id, status: 'FAILED' };
      cases.push(item);
      failedCase = item;
      try {
        const { query, candidateUrls } = entry.input;
        const call = async (name, args) => {
          const operation = { ...args, idempotencyKey: randomUUID() };
          active = (principal, tool, input, options) => {
            requireValidation(tool === name && isDeepStrictEqual(input, operation), 'LIVE_VALIDATION_PROFILE_INVALID');
            active = undefined;
            return slot.execute(principal, tool, input, options);
          };
          return router.call(name, operation, caseSignal);
        };
        if (entry.clarification) {
          boundary = 'guide_clarification';
          const clarified = await call(QUERY, { ...query, question: entry.clarification });
          requireValidation(clarified.nextAction === 'clarify' && clarified.reason === 'GUIDE_GAMEPLAY_QUESTION_REQUIRED'
            && !clarified.workflowId && !clarified.answer
            && !slot.provider.snapshot().usage.requests, 'LIVE_VALIDATION_GAMING_CLARIFICATION_FAILED');
          item.clarification = true;
        }
        boundary = 'discovery_handoff';
        slot.provider.beginWorkflow(entry.id);
        const initial = await call(QUERY, query);
        requireValidation(initial.nextAction === 'search' && initial.discovery?.continuationRequired && initial.workflowId
          && initial.revision === 0 && !slot.provider.snapshot().usage.requests, 'LIVE_VALIDATION_GAMING_HANDOFF_FAILED');
        boundary = 'candidate_submission';
        const result = await call(CANDIDATES, { contractVersion: query.contractVersion, workflowId: initial.workflowId,
          expectedRevision: initial.revision, discoveryType: initial.discovery.type, candidates: candidateUrls.map(url => ({ url })) });
        boundary = 'revision_binding';
        requireValidation(result.workflowId === initial.workflowId && result.revision === initial.revision + 1,
          'LIVE_VALIDATION_GAMING_REVISION_FAILED');
        slot.provider.endWorkflow();
        boundary = 'delivery_verification';
        Object.assign(item, slot.verify(result));
      } catch (error) {
        const snapshot = slot.provider.snapshot();
        firstFailure = firstCoordinatedFailure(boundary, code(error?.code), slot.pipelineFailure,
          snapshot.preflightFailure, snapshot.stages);
        throw error;
      } finally {
        active = undefined;
        const { usage, stages, finalFormat, preflightFailure } = slot.provider.snapshot();
        item.pipeline = slot.pipeline;
        item.pipelineDetails = slot.pipelineDetails;
        if (slot.evidenceHash) item.evidenceHash = slot.evidenceHash;
        Object.assign(item, slot.fingerprints);
        if (finalFormat) item.finalFormat = finalFormat;
        if (preflightFailure) item.preflightFailure = preflightFailure;
        slot.provider.close();
        item.elapsedMs = Date.now() - started;
        item.providerStages = stages;
        item.usage = usage;
        for (const field of Object.keys(totals)) totals[field] += usage[field];
      }
      boundary = 'case_deadline';
      requireValidation(item.elapsedMs <= COORDINATED_SLOT.durationMs && !caseSignal.aborted, 'LIVE_VALIDATION_BUDGET_EXPIRED');
      item.status = 'PASS';
    }
    boundary = 'aggregate_accounting';
    requireValidation(coordinatedUsageComplete(totals, limits), 'LIVE_VALIDATION_AGGREGATE_LIMIT_INVALID');
  } catch (error) {
    failure = signal.aborted ? 'LIVE_VALIDATION_LOCAL_CANCELLED' : code(error?.code);
    firstFailure ??= { stage: boundary, code: failure };
    if (failedCase?.status === 'FAILED') failedCase.firstFailure = firstFailure;
  }
  finally { await router.close(); }
  return { origin: router.origin, identityHash: validationHash(identity), profileHash, status: failure ? 'FAILED' : 'PASS',
    ...(gamingCase === undefined ? {} : { gamingCase, caseLimits: limits }),
    code: failure ?? (paid ? 'LIVE_VALIDATION_LOCAL_ACCEPTANCE_PASS' : 'LIVE_VALIDATION_LOCAL_REHEARSAL_PASS'),
    ...(firstFailure ? { firstFailure } : {}),
    cases, ...(paid ? { actualUsage: totals } : { syntheticUsage: totals }),
    unauthenticatedAdmissionDenied, listenerClosed: true };
}
