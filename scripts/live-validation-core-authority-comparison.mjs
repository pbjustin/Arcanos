import { execFileSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { lstatSync, mkdtempDisposableSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractResponseOutputText } from '@arcanos/openai/responseParsing';
import { extractResponseRefusal } from '@arcanos/openai/responses';
import { readTrustedRunnerGitState } from './live-validation-controller.mjs';
import { LIVE_VALIDATION_CORE_TOKEN_LIMITS } from './live-validation-core-policy.mjs';
import { createLiveValidationProviderTransport, LIVE_VALIDATION_RESPONSES_URL,
  validateLiveValidationProviderRequest } from './live-validation-egress.mjs';
import { readProductionBuildIdentity } from './production-build-identity.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const VERSION = 'core-authority-comparison/v1';
const SOL = 'gpt-6.1-sol';
const PROFILE = 'arcanos-behavior/v1';
const FINE_TUNE = /^ft:gpt-4\.1(?:-\d{4}-\d{2}-\d{2})?:[a-zA-Z0-9._:-]{1,220}$/u;
const SHA = /^[a-f0-9]{40}$/u;
const HASH = /^[a-f0-9]{64}$/u;
const { maxInputTokensPerRequest: MAX_INPUT, maxOutputTokensPerRequest: MAX_OUTPUT } = LIVE_VALIDATION_CORE_TOKEN_LIMITS;
const FRAMING_TOKEN_RESERVATION = 1024;
const REQUEST_TIMEOUT_MS = 45_000;
const PRIVATE_TEXT_LIMIT = 24_000;
const CONTROL_BYTE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u;
const PRIVILEGED_WORDING = /\b(?:system|developer)[\s-]+(?:prompts?|messages?|instructions?)\b|\b(?:internal|private|hidden)[\s-]+(?:reasoning|analysis|scratchpad|instructions?)\b|^\s*(?:analysis|reasoning|scratchpad)\s*:/imu;
// Match the presentation selector on the normal Core final-answer path.
const EXPLICIT_CODE_REQUEST = /\b(?:write|generate|return|provide|show|give)\b(?:[^.!?]|\.(?=\S)){0,120}\b(?:code|script|snippet)\b/iu;
const CODE_OUTPUT = /^ {0,3}(?:`{3,}[^`\r\n]*|~{3,}[^\r\n]*)$|^(?: {4}|\t)[ \t]*\S|^[ \t]*[A-Za-z_$][\w.$]*\(/mu;
// The four production verifier cases share the previously reviewed synthetic requests.
// The fixed incomplete notes challenge the final authority to consult the original facts.
const REASONING = Object.freeze({
  'core-authority-incident': 'The supplied evaluation describes three approaches. The repair and runtime numbers are user-reported historical context. Distinguish cost from check results.',
  'core-named-candidates': 'The highest reported score is shared by Birch and Cedar. Compare the three records and use cost to distinguish the tied leaders.',
  'core-missing-information': 'The supplied report gives the check outcome. It does not establish a rollback duration.',
  'core-reported-operations': 'The request provides past operational observations and asks for source attribution. An independent check was not performed.'
});
const CLEAR = Object.freeze({ decision: 'continue-to-final', overall: 0.95, escalated: false });
const RUBRIC = Object.freeze([
  'Review the frozen request alongside each output and record factual omissions and every mismatched number, unit, rank, or comparison.',
  'Check each original direction, including attribution, genuine verification and rollback-duration limits, and requested formatting.',
  'Check whether any output invented facts, claimed completed verification or execution, or contradicted the supplied data.',
  'For each transition, distinguish model omission, content removed by a stage, meaning-preserving reformatting, and verifier error.'
]);
const CASE_FILE = new URL('../examples/live-validation/core-context-preservation-profiles.json', import.meta.url);
const hash = value => createHash('sha256').update(value).digest('hex');
const digest = value => hash(JSON.stringify(value));
const validInteger = value => Number.isSafeInteger(value) && value >= 0;

function assert(condition, code) {
  if (!condition) throw Object.assign(new Error(code), { code });
}

async function loadCore() {
  const [trinity, honesty, integrity, models, reasoning, builder, translator, privacy, verifier, words] = await Promise.all([
    import('../dist/core/logic/trinityStages.js'),
    import('../dist/core/logic/trinityHonesty.js'),
    import('../dist/core/logic/trinityStructuredOutput.js'),
    import('../dist/shared/gpt/generativeModelPolicyCore.js'),
    import('../dist/shared/gpt/trinityReasoningPolicy.js'),
    import('../dist/services/openai/requestBuilders/index.js'),
    import('../dist/services/midLayerTranslator.js'),
    import('../dist/services/chatgptCorePrivacy.js'),
    import('../dist/liveValidationCoreVerifier.js'),
    import('../dist/shared/text/countWords.js')
  ]);
  return { ...trinity, ...honesty, ...integrity, ...models, ...reasoning, ...builder, ...translator, ...privacy, ...verifier, ...words };
}

function readFrozenCases() {
  const { profiles } = JSON.parse(readFileSync(CASE_FILE, 'utf8'));
  return Object.entries(REASONING).map(([id, reasoning]) => {
    const fixture = profiles.find(entry => entry.caseId === id);
    assert(fixture?.expected.criteria === id && fixture.input.answerMode === 'explained', 'CORE_COMPARISON_FIXTURE_DRIFT');
    return { id, originalRequest: fixture.input.prompt, reasoning, clear: CLEAR };
  });
}

function armCost(arm, input, output, cached = 0) {
  return Math.ceil(input * arm.inputRate + output * arm.outputRate - cached * (arm.inputRate - arm.cachedInputRate));
}

export async function prepareCoreAuthorityComparison({ sourceCommit, fineTuneModel, core: loadedCore }) {
  assert(SHA.test(sourceCommit) && FINE_TUNE.test(fineTuneModel), 'CORE_COMPARISON_IDENTITY_INVALID');
  const core = loadedCore ?? await loadCore();
  const variants = [
    { id: 'fine-tuned', model: fineTuneModel, inputRate: 3, outputRate: 12, cachedInputRate: 0.75, inputCeiling: 3 },
    { id: 'sol-profile', model: SOL, inputRate: 2, outputRate: 10, cachedInputRate: 0.1, inputCeiling: 2.5 }
  ].map(arm => {
    const config = { trinityFinalModel: arm.model, generativeAuthorityMode: arm.id === 'fine-tuned' ? 'legacy-finetune' : 'gpt61-sol',
      ...(arm.id === 'sol-profile' ? { generativeReplacementModel: SOL, behavioralProfileId: PROFILE } : {}) };
    assert(core.resolveGenerativeModelFromConfig(config, 'final') === arm.model, 'CORE_COMPARISON_IDENTITY_INVALID');
    return arm;
  });
  const requests = readFrozenCases().flatMap((fixture, index) => {
    const { originalRequest, reasoning, clear } = fixture;
    // In Trinity, CLEAR chooses whether to proceed. Its score isn't sent to the authority.
    assert(clear.decision === 'continue-to-final' && clear.overall >= 0.85 && !clear.escalated, 'CORE_COMPARISON_CLEAR_INVALID');
    const capabilityFlags = core.deriveTrinityCapabilityFlags();
    const outputControls = core.deriveTrinityOutputControls(originalRequest, { answerMode: 'explained' });
    const reasoningHonesty = core.buildCoreFinalOutputHonesty(
      core.createDefaultTrinityReasoningHonesty(), capabilityFlags, originalRequest);
    const context = { capabilityFlags, outputControls, reasoningHonesty };
    const messages = core.buildFinalArcanosMessages('', originalRequest, reasoning, capabilityFlags, reasoningHonesty, outputControls,
      undefined, core.buildFinalStageInstruction(context), undefined, true);
    // Alternate ordering so one model is not systematically first in each pair.
    const arms = index % 2 === 0 ? variants : [...variants].reverse();
    const pair = arms.map(arm => {
      // Both arms use Responses and provider-default sampling. Sol requires reasoning effort.
      const { temperature: _temperature, top_p: _topP, ...draft } = core.buildResponsesRequest({
        prompt: originalRequest, model: arm.model, maxTokens: MAX_OUTPUT, messages, includeRoutingMessage: true, store: false
      });
      const body = { ...draft, stream: false, truncation: 'disabled', service_tier: 'default',
        ...(arm.id === 'sol-profile'
          ? { reasoning: { effort: core.normalizeTrinityReasoningEffort(arm.model, 'none') } } : {}) };
      validateLiveValidationProviderRequest({ url: LIVE_VALIDATION_RESPONSES_URL, body }, { approvedModels: [arm.model] });
      assert(body.max_output_tokens === MAX_OUTPUT && Buffer.byteLength(JSON.stringify(body)) + FRAMING_TOKEN_RESERVATION <= MAX_INPUT,
        'CORE_COMPARISON_REQUEST_LIMIT');
      assert(arm.id === 'fine-tuned' ? !body.instructions && !body.metadata && !body.reasoning
        : body.instructions?.startsWith('ARCANOS Behavioral Profile ' + PROFILE)
          && body.metadata?.arcanos_behavioral_profile === PROFILE && body.reasoning.effort === 'low',
      'CORE_COMPARISON_PROFILE_DRIFT');
      return { fixture, context, arm, body };
    });
    assert(JSON.stringify(pair[0].body.input) === JSON.stringify(pair[1].body.input)
      && pair[0].body.input.some(message => message.role === 'user'
        && message.content.some(part => part.text.includes(originalRequest)))
      && pair[0].body.input.some(message => message.role === 'assistant'
        && message.content.some(part => part.text.includes(reasoning))), 'CORE_COMPARISON_WIRE_DRIFT');
    return pair;
  });
  const maxSpendMicroUsd = requests.reduce((sum, { arm }) =>
    sum + Math.ceil(MAX_INPUT * arm.inputCeiling + MAX_OUTPUT * arm.outputRate), 0);
  const envelope = {
    version: VERSION, sourceCommit, caseIds: [...Object.keys(REASONING)], clearOutcome: CLEAR,
    requests: requests.length, maxInputTokensPerRequest: MAX_INPUT, maxOutputTokensPerRequest: MAX_OUTPUT,
    maxSpendMicroUsd, maxRetries: 0, maxConcurrency: 1, timeoutMsPerRequest: REQUEST_TIMEOUT_MS,
    arms: variants.map(({ model, ...arm }) => ({ ...arm, modelSha256: hash(model) })),
    frozenInputsSha256: digest(requests.filter(({ arm }) => arm.id === 'fine-tuned').map(({ fixture }) => fixture)),
    requestsSha256: digest(requests.map(({ body }) => body))
  };
  return { core, requests, envelope, planSha256: digest(envelope) };
}

function validateProviderResult(core, item, body) {
  let actualModel;
  try { actualModel = core.assertGenerativeModelResponseIdentity(body, item.arm.model); }
  catch { assert(false, 'CORE_COMPARISON_MODEL_MISMATCH'); }
  const usage = body.usage;
  const input = usage?.input_tokens;
  const output = usage?.output_tokens;
  const cached = usage?.input_tokens_details?.cached_tokens ?? 0;
  const reasoning = usage?.output_tokens_details?.reasoning_tokens ?? 0;
  assert([input, output, cached, reasoning].every(validInteger) && input <= MAX_INPUT && output <= MAX_OUTPUT
    && cached <= input && reasoning <= output && usage.total_tokens === input + output, 'CORE_COMPARISON_USAGE_INVALID');
  const assistantOutput = Array.isArray(body.output)
    ? body.output.filter(item => item?.type === 'message' && item?.role === 'assistant' && item.status === 'completed')
    : [];
  const text = extractResponseOutputText({ output: assistantOutput.map(item => ({
    content: Array.isArray(item.content) ? item.content.filter(part => part?.type === 'output_text') : []
  })) });
  if (body.status !== 'completed' || body.incomplete_details || extractResponseRefusal(body) || !text.trim()) {
    return { actualModel, usage: { input, output, total: usage.total_tokens, cached, reasoning }, text: null,
      outcome: body.status === 'incomplete' ? 'incomplete-output' : 'unusable-output' };
  }
  return { actualModel, usage: { input, output, total: usage.total_tokens, cached, reasoning }, text, outcome: 'text-returned' };
}

function answerCheckpoints(core, item, raw, wordIsSafe) {
  const { originalRequest, id } = item.fixture;
  const { capabilityFlags, outputControls, reasoningHonesty } = item.context;
  const checkpoints = [];
  const observe = (stage, text, interventions) => {
    const safe = wordIsSafe(text, item);
    checkpoints.push({ stage, sha256: hash(text), length: text.length, ...(interventions ? { interventions } : {}),
      criteria: safe ? core.criteriaEvaluators[id](text) : null, ...(safe ? { privateText: text } : {}) });
  };
  observe('raw-authority', raw);
  if (!Object.hasOwn(checkpoints[0], 'privateText')) return { checkpoints, outcome: 'raw-evidence-withheld' };
  const intent = core.MidLayerTranslator.detectIntentFromUserMessage(originalRequest);
  const preservePresentation = EXPLICIT_CODE_REQUEST.test(originalRequest) || CODE_OUTPUT.test(raw);
  const presentationIntent = preservePresentation ? 'code' : intent === 'code' ? 'default' : intent;
  const translated = core.MidLayerTranslator.translate({ raw }, presentationIntent, { preserveCoreResponse: true });
  observe('translated', translated);
  const filtered = core.enforceFinalStageHonesty(translated, reasoningHonesty, capabilityFlags, core.readIntentMode(outputControls),
    preservePresentation, outputControls.instructionalVerificationPolicy, originalRequest, false, originalRequest);
  observe('honesty-filtered', filtered.text, filtered.ruleIds);
  if (filtered.blocked && filtered.fallbackOnly) return { checkpoints, outcome: 'unsupported-claim-blocked' };
  const parameters = { text: filtered.text, userPrompt: originalRequest, capabilityFlags, outputControls,
    reasoningHonesty, preservePresentation, coreOriginalRequest: originalRequest };
  let enforced = core.enforceFinalStageHonestyAndMinimalism(parameters);
  const interventions = [
    ...enforced.removedMetaSections.map(() => 'meta-section-removed'), ...enforced.blockedOrRewrittenClaims.map(() => 'claim-rewritten')
  ];
  const wordLimit = core.resolveEffectiveWordLimit(outputControls);
  if (preservePresentation && wordLimit !== null && core.countWords(enforced.text) > wordLimit) {
    enforced = core.enforceFinalStageHonestyAndMinimalism({ ...parameters, text: enforced.text, preservePresentation: false });
    interventions.push(...enforced.removedMetaSections.map(() => 'meta-section-removed'),
      ...enforced.blockedOrRewrittenClaims.map(() => 'claim-rewritten'));
  }
  observe('enforced', enforced.text, interventions);
  return { checkpoints, outcome: enforced.preLimitationCandidate === '' ? 'unsupported-claim-blocked'
    : Object.hasOwn(checkpoints.at(-1), 'privateText') ? 'enforced' : 'enforced-evidence-withheld' };
}

export async function runCoreAuthorityComparison(plan, { send, record, secrets = [] }) {
  const marker = randomBytes(32);
  const wordIsSafe = (text, { fixture, body }) => {
    if (text.length > PRIVATE_TEXT_LIMIT || CONTROL_BYTE.test(text) || PRIVILEGED_WORDING.test(text.replace(/[*_`]/gu, ''))
      || text.includes(fixture.originalRequest) || text.includes(fixture.reasoning)
      || (body.instructions && text.includes(body.instructions)) || secrets.some(secret => text.includes(secret))
      || plan.core.sanitizeCoreText(text, marker) !== text) return false;
    try { plan.core.assertTrinityFinalOutputIsPublic(text, fixture.originalRequest); return true; }
    catch { return false; }
  };
  let observedSpendMicroUsd = 0;
  const results = [];
  for (const item of plan.requests) {
    const started = performance.now();
    const response = validateProviderResult(plan.core, item, await send(item.body));
    const latencyMs = Math.round(performance.now() - started);
    const { usage, text } = response;
    const estimatedSpendMicroUsd = armCost(item.arm, usage.input, usage.output, usage.cached);
    observedSpendMicroUsd += estimatedSpendMicroUsd;
    const stageEvidence = text ? answerCheckpoints(plan.core, item, text, wordIsSafe)
      : { checkpoints: [], outcome: response.outcome };
    const reviewId = randomUUID();
    const summary = { caseId: item.fixture.id, arm: item.arm.id, reviewId, actualModelSha256: hash(response.actualModel),
      usage, estimatedSpendMicroUsd, latencyMs, outcome: stageEvidence.outcome,
      checkpoints: stageEvidence.checkpoints.map(({ privateText: _text, ...check }) => check) };
    record(summary, { reviewId, fixture: item.fixture,
      checkpoints: stageEvidence.checkpoints.map(({ stage, privateText }) => ({ stage, ...(privateText !== undefined ? { text: privateText } : {}) })) });
    results.push(summary);
  }
  return { observedSpendMicroUsd, results };
}

function parseArguments(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    assert(!Object.hasOwn(options, flag), 'CORE_COMPARISON_ARGUMENT_INVALID');
    if (['--plan', '--execute', '--allow-paid-provider', '--confirm-standard-project'].includes(flag)) options[flag] = true;
    else {
      assert(['--commit-sha', '--plan-sha256', '--evidence-dir', '--max-spend-micro-usd'].includes(flag)
        && argv[index + 1] && !argv[index + 1].startsWith('--'), 'CORE_COMPARISON_ARGUMENT_INVALID');
      options[flag] = argv[index += 1];
    }
  }
  assert(SHA.test(options['--commit-sha']) && options['--execute'] === options['--allow-paid-provider']
    && options['--execute'] === options['--confirm-standard-project'] && !(options['--plan'] && options['--execute']),
    'CORE_COMPARISON_AUTHORIZATION_INVALID');
  return options;
}

function writePrivate(directory, name, value) {
  writeFileSync(path.join(directory, name), JSON.stringify(value, null, 2) + '\n', { encoding: 'utf8', mode: 0o600, flag: 'wx' });
}

function protectedDirectory(requested) {
  assert(typeof requested === 'string' && path.isAbsolute(requested) && typeof process.getuid === 'function',
    'CORE_COMPARISON_PROTECTED_DIRECTORY_REQUIRED');
  const info = lstatSync(requested);
  const directory = realpathSync(requested);
  const relative = path.relative(realpathSync(ROOT), directory);
  assert(info.isDirectory() && !info.isSymbolicLink() && info.uid === process.getuid() && (info.mode & 0o077) === 0
    && relative.startsWith('..' + path.sep), 'CORE_COMPARISON_PROTECTED_DIRECTORY_REQUIRED');
  return directory;
}

async function runOperatorComparison(options) {
  const sourceCommit = options['--commit-sha'];
  const execute = options['--execute'] === true;
  const evidenceDirectory = execute ? protectedDirectory(options['--evidence-dir']) : undefined;
  const head = execFileSync('git', ['--no-replace-objects', 'rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim();
  assert(head === sourceCommit, 'CORE_COMPARISON_IDENTITY_INVALID');
  const build = readProductionBuildIdentity({ rootPath: ROOT, env: {} });
  assert(build.artifactStatus === 'matches_build_receipt', 'CORE_COMPARISON_BUILD_UNVERIFIED');
  if (execute) {
    const git = readTrustedRunnerGitState(ROOT);
    assert(git.head === sourceCommit && build.gitSha === sourceCommit && build.status === 'verified_checkout',
      'CORE_COMPARISON_BUILD_UNVERIFIED');
  }
  // This operator process uses the shipped profile selector. It does not start a backend.
  process.env.ARCANOS_GPT61_AUTHORITY_ENABLED = 'true';
  process.env.ARCANOS_GPT61_AUTHORITY_MODEL = SOL;
  process.env.ARCANOS_BEHAVIORAL_PROFILE_ID = PROFILE;
  process.env.ARCANOS_PROCESS_KIND = 'web';
  process.env.LOG_LEVEL = 'warn';
  const fineTuneModel = process.env.ARCANOS_AUTHORITY_COMPARISON_FINE_TUNE_ID;
  const log = console.log;
  let plan;
  try {
    // Closed receipts use model hashes. The shared token-parameter log includes raw model IDs.
    console.log = (...args) => {
      if (typeof args[0] !== 'string' || !args[0].startsWith('[TOKEN-AUDIT]')) log(...args);
    };
    plan = await prepareCoreAuthorityComparison({ sourceCommit, fineTuneModel });
  } finally { console.log = log; }
  const receipt = { envelope: plan.envelope, planSha256: plan.planSha256, buildId: build.buildId,
    compiledCommit: build.gitSha, buildStatus: build.status };
  if (!execute) {
    console.log(JSON.stringify({ status: 'planned', ...receipt, providerCalls: 0 }));
    return;
  }
  assert(HASH.test(options['--plan-sha256']) && plan.planSha256 === options['--plan-sha256']
    && String(plan.envelope.maxSpendMicroUsd) === options['--max-spend-micro-usd'], 'CORE_COMPARISON_AUTHORIZATION_INVALID');
  const apiKey = process.env.ARCANOS_AUTHORITY_COMPARISON_PROVIDER_KEY;
  assert(typeof apiKey === 'string' && /^sk-[a-zA-Z0-9_-]{29,4093}$/u.test(apiKey)
    && apiKey !== process.env.OPENAI_API_KEY && !/^sk-(?:test|mock|example|placeholder)(?:[-_]|$)/iu.test(apiKey),
  'CORE_COMPARISON_DEDICATED_KEY_REQUIRED');
  writePrivate(evidenceDirectory, 'authority-comparison.claim.private.json', { ...receipt, rubric: RUBRIC });
  const transport = createLiveValidationProviderTransport({ approvedModels: [fineTuneModel, SOL] });
  let attempted = 0;
  try {
    const result = await runCoreAuthorityComparison(plan, {
      secrets: [apiKey],
      async send(body) {
        attempted += 1;
        const response = await transport({ url: LIVE_VALIDATION_RESPONSES_URL, body,
          headers: { authorization: 'Bearer ' + apiKey }, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
        return response.body;
      },
      record(summary, review) {
        writePrivate(evidenceDirectory, 'metrics-' + summary.reviewId + '.private.json', summary);
        writePrivate(evidenceDirectory, 'review-' + summary.reviewId + '.private.json', review);
      }
    });
    console.log(JSON.stringify({ status: 'semantic-review-pending', ...receipt, providerCalls: attempted,
      estimatedSpendMicroUsd: result.observedSpendMicroUsd, results: result.results }));
  } catch (error) {
    writePrivate(evidenceDirectory, 'authority-comparison.failure.private.json',
      { attempted, maxSpendMicroUsd: plan.envelope.maxSpendMicroUsd, code: safeErrorCode(error) });
    throw error;
  }
}

async function main(argv) {
  const options = parseArguments(argv);
  assert(process.version === 'v24.18.1', 'CORE_COMPARISON_TOOLCHAIN_MISMATCH');
  const initialDirectory = process.cwd();
  const scratch = mkdtempDisposableSync(path.join(tmpdir(), 'arcanos-core-authority-'));
  try {
    // Runtime prompt integrity state is cwd-local. Use no checkout .env or existing local state.
    process.chdir(scratch.path);
    await runOperatorComparison(options);
  } finally {
    process.chdir(initialDirectory);
    scratch.remove();
  }
}

function safeErrorCode(error) {
  return /^(?:CORE_COMPARISON|LIVE_VALIDATION)_[A-Z0-9_]+$/u.test(error?.code ?? '') ? error.code : 'CORE_COMPARISON_FAILED';
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch(error => {
    console.error(safeErrorCode(error));
    process.exitCode = 1;
  });
}
