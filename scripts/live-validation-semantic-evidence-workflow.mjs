/**
 * Stages 2 and 3 of the live plan of pull request #1635: complete Gaming
 * requests through the authenticated MCP route of one build. The candidate
 * acquires the pages. The baseline answers the same requests from the same page
 * bytes, so a difference between the two is not a difference in evidence.
 */
import { randomUUID } from 'node:crypto';
import { Resolver } from 'node:dns/promises';
import { Socket } from 'node:net';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { isDeepStrictEqual } from 'node:util';
import { pathToFileURL } from 'node:url';
import { requireValidation } from './live-validation-bootstrap.mjs';
import { coordinatedStageModels, COORDINATED_MODEL_POLICY } from './live-validation-budget.mjs';
import { createLiveValidationSourceGuard } from './live-validation-egress.mjs';
import { openSignedRouter } from './live-validation-gaming-coordinated.mjs';
import { SEMANTIC_LIVE_MODELS, sha256 } from './live-validation-semantic-evidence-policy.mjs';
import { configureLiveValidationModelRuntime } from './start-live-validation-runtime.mjs';

const QUERY = 'arcanos_gaming_hybrid_query';
const CANDIDATES = 'arcanos_gaming_submit_candidates';
const MAX_PAGE_BYTES = 8_000_000;
const DOCUMENT_CHARS = 40_000;
const CASE_MS = 185_000;
const denied = () => { throw new Error('Unexpected Gaming operation'); };
const code = error => /^[A-Z][A-Z0-9_]{0,80}$/u.test(error?.code ?? '') ? error.code : 'LIVE_VALIDATION_WORKFLOW_FAILED';
/** The route reports these answers of the backend as tool errors. They are its decision or its outage, not a fault of the run. */
const WITHHELD = /^LIVE_VALIDATION_GAMING_(GENERATION_UNAVAILABLE|PROVIDER_TIMEOUT_WITH_EVIDENCE|INVALID_GENERATED_ANSWER|QUESTION_COVERAGE_INSUFFICIENT|REQUIRED_SUPPLIED_GUIDE_UNAVAILABLE)$/u;
/** What established the claims of a delivered answer. */
const LANES = { gaming_gameplay_selection_v1: 'closed_procedure', gaming_evidence_claims_v1: 'closed_passages' };

/** The compiled backend of one checkout, configured as the coordinated Gaming profile configures it. */
export async function loadSemanticLiveBuild(root) {
  const load = file => import(pathToFileURL(path.join(root, 'dist', file)).href);
  const { ARCANOS_BEHAVIORAL_PROFILE: behavior } = await load('shared/gpt/arcanosBehavioralProfile.js');
  const { writeRuntimeEnv } = await load('platform/runtime/env.js');
  configureLiveValidationModelRuntime(coordinatedStageModels(SEMANTIC_LIVE_MODELS).final, writeRuntimeEnv, behavior.id, COORDINATED_MODEL_POLICY);
  for (const [name, value] of Object.entries({ ARC_MEMORY_PATH: path.resolve('memory'), ARC_LOG_PATH: path.resolve('log'), ARCANOS_PROCESS_KIND: 'web',
    RUN_WORKERS: 'false', ALLOW_MOCK_OPENAI: 'false', ARCANOS_GAMING_DISCOVERY_ENABLED: 'false', ARCANOS_GAMING_HYBRID_BACKEND_DISCOVERY_ENABLED: 'false',
    ARCANOS_GAMING_RAG_ENABLED: 'false', LOG_LEVEL: 'error' })) writeRuntimeEnv(name, value);
  const { createOpenAIAdapter } = await load('core/adapters/openai.adapter.js');
  const { assertGenerativeModelResponseIdentity } = await load('shared/gpt/generativeModelPolicyCore.js');
  return { load, behavior: { id: behavior.id, instructions: behavior.instructions }, assertModelIdentity: assertGenerativeModelResponseIdentity,
    // The placeholder is never sent. Only the guard holds the validation key.
    createClient: fetch => createOpenAIAdapter({ apiKey: 'validation-provider-placeholder', maxRetries: 0, timeout: 120_000, fetch }).getClient() };
}

/**
 * Take over page acquisition of one build. `serve` answers from memory and no
 * address is looked up. Without it the build's own protected client fetches the
 * page. In both cases every page the build received is recorded as bytes.
 *
 * Returns the function that starts a case and gives the list of its pages. They
 * are kept by case, because an address can answer two cases differently.
 */
export async function installPageAcquisition(root, { serve } = {}) {
  const { default: axios } = await import(pathToFileURL(path.join(root, 'node_modules/axios/index.js')).href);
  let current;
  const fetchPage = axios.Axios.prototype.get;
  if (serve) {
    Resolver.prototype.resolve4 = async () => ['93.184.216.34'];
    Resolver.prototype.resolve6 = async () => [];
  }
  axios.Axios.prototype.get = async function (url, options) {
    const requested = new URL(url);
    requested.hostname = options.headers.Host;
    requireValidation(options.maxRedirects === 0 && options.proxy === false, 'LIVE_VALIDATION_SOURCE_URL_FORBIDDEN');
    const { caseId, pages } = current;
    let response;
    if (serve) {
      const page = serve(requested.href, caseId);
      requireValidation(page, 'LIVE_VALIDATION_SOURCE_URL_FORBIDDEN');
      const data = Readable.from([Buffer.from(page.body)]);
      data.rawHeaders = [...page.rawHeaders];
      response = { status: page.status, headers: { ...page.headers }, data };
    } else response = await fetchPage.call(this, url, options);
    const rawHeaders = response.data.rawHeaders ?? response.request?.res?.rawHeaders ?? [];
    const chunks = [];
    let bytes = 0;
    const recorder = new Transform({
      transform(chunk, _encoding, callback) {
        bytes += chunk.length;
        if (bytes <= MAX_PAGE_BYTES) chunks.push(Buffer.from(chunk));
        callback(null, chunk);
      },
      flush(callback) {
        if (bytes <= MAX_PAGE_BYTES) {
          const body = Buffer.concat(chunks);
          pages.push({ caseId, url: requested.href, status: response.status, headers: Object.fromEntries(Object.entries(response.headers).map(([name, value]) => [name, String(value)])),
            rawHeaders: [...rawHeaders], body, sha256: sha256(body) });
        }
        callback();
      }
    });
    recorder.rawHeaders = rawHeaders;
    response.data.once('error', error => recorder.destroy(error));
    recorder.once('close', () => response.data.destroy());
    response.data.pipe(recorder);
    return { ...response, data: recorder };
  };
  return caseId => { current = { caseId, pages: [] }; return current.pages; };
}

/** The pages another stage received, each for the case that received it. */
export const recordedPages = pages => (url, caseId) => pages.find(page => page.caseId === caseId && page.url === url);

/** A rehearsal must not reach any network, whatever a dependency tries. */
export function denyNetwork() {
  const connect = Socket.prototype.connect;
  Socket.prototype.connect = function (...args) {
    const options = Array.isArray(args[0]) ? args[0][0] : args[0];
    if (options?.host !== '127.0.0.1') throw new Error('Non-loopback network denied');
    return connect.apply(this, args);
  };
}

const comparable = text => text.normalize('NFKC').replace(/[*_`]/gu, '').replace(/[\u2018\u2019]/gu, "'").replace(/\s+/gu, ' ').toLowerCase();
/**
 * A first look at a delivered answer by fixed phrases. It says which facts and
 * qualifications are worded as expected, and never whether a claim is true: a
 * person decides that from the private evidence.
 */
export function screenAnswer(entry, answer) {
  const paragraphs = answer.response.split(/\n{2,}/u).filter(text => text.trim());
  const numbers = [...answer.response.matchAll(/\[(\d+(?:\s*,\s*\d+)*)\]/gu)].flatMap(match => match[1].split(',').map(Number));
  const cited = comparable(paragraphs.filter(text => /\[\d+/u.test(text)).join('\n'));
  const held = groups => groups.filter(phrases => phrases.some(phrase => cited.includes(comparable(phrase)))).length;
  return { facts: { required: entry.screening.facts.length, stated: held(entry.screening.facts) },
    qualifications: { required: entry.screening.qualifications.length, stated: held(entry.screening.qualifications) },
    forbidden: entry.screening.forbidden.filter(phrase => cited.includes(comparable(phrase))),
    citations: numbers.length, citationsResolve: numbers.length > 0 && numbers.every(number => answer.sources[number - 1]),
    uncitedParagraphs: paragraphs.filter(text => !/\[\d+/u.test(text)).length };
}

/**
 * Run every case of one stage, one after the other. Each finished case gives its
 * closed observation for the receipt and, apart from it, the answer and evidence
 * a person needs and the pages it received.
 */
export async function runWorkflowStage({ root, build, arm, cases, provider, deadline, signal, openPages, onCase = () => undefined }) {
  const { load } = build;
  const { createGamingHybridWorkflow } = await load('services/gamingHybridKnowledge.js');
  const { evaluateGamingHybridCandidates } = await load('services/gamingHybridCandidates.js');
  const { resolveGamingDocument } = await load('services/gamingDocumentResolution.js');
  const { runGameplayPipeline } = await load('services/gamingPipeline.js');
  const { createGamingMcpExecutor } = await load('chatgpt/gaming.js');
  const { logger } = await load('platform/logging/structuredLogging.js');
  const { hasBoundGamingPresentedAnswer, GAMING_PRESENTED_ANSWER } = await load('shared/gaming/gamingPresentedAnswerBinding.js');
  const guard = createLiveValidationSourceGuard({ forbiddenHostnames: ['up.railway.app'] });
  let active;
  let notes;
  // The backend reports each check as closed codes in its own log. Nothing else of the log is kept.
  logger.info = (event, fields) => {
    if (event === 'gaming.evidence_reading.completed') notes.reading = closedNote(fields);
    if (event === 'gaming.evidence_judge.completed') notes.judgment = closedNote(fields);
    if (event === 'gaming.answer.integrity_rejected') notes.rejected = closedNote(fields);
  };
  const router = await openSignedRouter(signal, (...args) => active ? active(...args) : denied(), load);
  const observations = [];
  try {
    await router.call(undefined, undefined, AbortSignal.any([signal, AbortSignal.timeout(10_000)]));
    for (const entry of cases) {
      if (provider.closedBy || Date.now() >= deadline) break;
      const started = Date.now();
      const caseSignal = AbortSignal.any([signal, AbortSignal.timeout(Math.max(1, Math.min(CASE_MS, deadline - started)))]);
      const slot = provider.open(entry.id);
      const pages = openPages(entry.id);
      const client = build.createClient(slot.fetch);
      const observation = { caseId: entry.id, arm, delivered: false };
      const evidence = { caseId: entry.id, arm, question: entry.input.query.question, oracle: entry.oracle };
      let acquired; let generated;
      notes = {};
      const { query, candidateUrls } = entry.input;
      const workflow = createGamingHybridWorkflow({
        retrieve: async () => ({ context: '', sources: [], evidence: [], sourceKnown: false }), ingest: denied,
        evaluateCandidates: async (submission, actor, dependencies) => {
          acquired = await evaluateGamingHybridCandidates(submission, actor, { ...dependencies,
            resolveDocument: (url, chars, options) => resolveGamingDocument(url, chars, { ...options, onRequestUrl: hop => {
              // Only the reviewed addresses, on every redirect as well.
              requireValidation(candidateUrls.includes(guard(hop)), 'LIVE_VALIDATION_SOURCE_URL_FORBIDDEN');
              options?.onRequestUrl?.(hop);
            } }) });
          return acquired;
        },
        generate: async (input, prepared) => {
          generated = await runGameplayPipeline(input, prepared, { client, skipStoredRetrieval: true });
          return generated;
        }
      });
      const execute = createGamingMcpExecutor({ hybridQuery: workflow.query, candidates: workflow.candidates });
      const call = async (name, args) => {
        const operation = { ...args, idempotencyKey: randomUUID() };
        active = (principal, tool, input, options) => {
          requireValidation(tool === name && isDeepStrictEqual(input, operation), 'LIVE_VALIDATION_PROFILE_INVALID');
          active = undefined;
          return execute(principal, tool, input, options);
        };
        return router.call(name, operation, caseSignal);
      };
      try {
        let result = await call(QUERY, query);
        requireValidation(!slot.requests.length, 'LIVE_VALIDATION_GAMING_HANDOFF_FAILED');
        if (result.nextAction === 'search') {
          result = await call(CANDIDATES, { contractVersion: query.contractVersion, workflowId: result.workflowId, expectedRevision: result.revision,
            discoveryType: result.discovery?.type ?? 'gameplay_evidence', candidates: candidateUrls.map(url => ({ url })) });
        }
        Object.assign(observation, { state: result.state, nextAction: result.nextAction, reason: result.reason });
        if (result.answer) {
          const binding = generated?.data?.[GAMING_PRESENTED_ANSWER];
          Object.assign(observation, { delivered: true, answerSha256: sha256(result.answer.response),
            // The delivered text is the generated one, and the backend bound it to its evidence.
            boundToEvidence: generated?.data?.response === result.answer.response && hasBoundGamingPresentedAnswer(generated.data) && Boolean(binding),
            // Whether the answer was accepted as the writer wrote it, or only a part of it is delivered. A build without reviews makes no difference.
            acceptedAsWritten: binding?.answerAccepted !== false, delivery: binding?.claimDelivery ?? null,
            screening: screenAnswer(entry, result.answer) });
          Object.assign(evidence, { answer: result.answer.response, sources: result.answer.sources.map(source => ({ url: source.url, title: source.title })) });
        }
      } catch (error) {
        const withheld = WITHHELD.exec(error?.code ?? '');
        if (withheld) observation.reason = withheld[1]; else observation.error = code(error);
      } finally {
        active = undefined;
        slot.end();
      }
      observation.elapsedMs = Date.now() - started;
      observation.requests = slot.requests.map(request => ({ ...request }));
      Object.assign(observation, notes);
      const completed = observation.requests.filter(request => request.outcome === 'completed');
      const final = completed.find(request => request.role === 'final');
      observation.lane = !observation.delivered ? 'none' : completed.some(request => request.role === 'review') ? 'reviewed_prose'
        : final ? LANES[final.format] ?? 'unreviewed_prose' : 'no_model';
      // Text both builds extracted, so that a difference in extraction shows as one.
      const documents = (acquired?.accepted ?? []).map(row => ({ url: row.publicUrl, text: row.document.text }));
      observation.documents = documents.map(row => ({ url: row.url, textSha256: sha256(row.text), chars: row.text.length }));
      evidence.documents = documents.map(row => ({ url: row.url, text: row.text.slice(0, DOCUMENT_CHARS) }));
      observations.push(observation);
      onCase(observation, evidence, pages);
    }
  } finally { await router.close(); }
  return { observations, listenerClosed: true };
}

/** Closed codes and counts of one log entry. Free text never leaves the process with a receipt. */
function closedNote(fields) {
  return Object.fromEntries(['status', 'outcome', 'reason', 'audit', 'detail', 'unit', 'statements', 'upheld', 'removedStatements', 'printedStatements', 'unansweredParts', 'excludedSources',
    'supportPending'].flatMap(name => {
    const value = fields?.[name];
    return typeof value === 'boolean' || Number.isSafeInteger(value) || typeof value === 'string' && /^[A-Z][A-Z0-9_]{0,60}$/u.test(value) ? [[name, value]] : [];
  }));
}
