/**
 * Bounded controller for the live plan of pull request #1635. Without an
 * approved plan digest it can only rehearse: authored pages, simulated models,
 * no network and no credential. See docs/LIVE_VALIDATION.md.
 */
import { fork } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, hostname, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createValidationBuildManifest, requireValidation, validationDirectoryHash } from './live-validation-bootstrap.mjs';
import { createLiveValidationGitHubApi } from './live-validation-controller.mjs';
import { readLiveValidationCredential } from './live-validation-credential.mjs';
import { localValidationChildEnvironment, retainPrivateEvidence } from './live-validation-local.mjs';
import { createSemanticLivePlan, readSemanticLiveSuite, SEMANTIC_LIVE_PR, SEMANTIC_LIVE_PROFILE, SEMANTIC_LIVE_ROLES, SEMANTIC_LIVE_RULES,
  SEMANTIC_LIVE_STAGE_NAMES, SEMANTIC_LIVE_STAGES, sha256, unmetRules } from './live-validation-semantic-evidence-policy.mjs';
import { createSemanticLiveProvider } from './live-validation-semantic-evidence-provider.mjs';
import { decideReviewerStage, loadBenchmarkContext, measureWorstCase, runReviewerStage, scoreReviewerStage } from './live-validation-semantic-evidence-reviewer.mjs';
import { denyNetwork, installPageAcquisition, loadSemanticLiveBuild, recordedPages, runWorkflowStage } from './live-validation-semantic-evidence-workflow.mjs';
import { readProductionBuildIdentity } from './production-build-identity.mjs';
import { inspectUniversalPr, publicGitHub } from './validate-live.mjs';

const FILE = fileURLToPath(import.meta.url);
const ROOT = path.resolve(path.dirname(FILE), '..');
const CHILD = '--semantic-evidence-stage';
const STOP_GRACE_MS = 20_000;
const CLAIMS = path.join(homedir(), '.arcanos-live-validation-claims');
const SAFE_CODE = /^(?:LIVE_VALIDATION|DEPLOYMENT_BUILD)_[A-Z0-9_]{1,100}$/u;
const errorCode = error => SAFE_CODE.test(error?.code ?? '') ? error.code : 'LIVE_VALIDATION_SEMANTIC_EVIDENCE_FAILED';
const usd = amount => 'USD ' + (amount / 1_000_000).toFixed(2);

export function parseSemanticLiveArguments(argv) {
  const fields = { '--pr': 'prNumber', '--commit-sha': 'commitSha', '--baseline-dir': 'baselineDirectory', '--evidence-dir': 'evidenceDirectory',
    '--stages': 'stages', '--authorize-plan': 'authorization', '--max-spend-micro-usd': 'maxSpendMicroUsd', '--max-provider-requests': 'maxRequests',
    '--adjudicate': 'verdicts', '--receipt': 'receipt' };
  const switches = { '--rehearse': 'rehearse', '--local-key-stdin': 'localKeyStdin' };
  const invalid = 'LIVE_VALIDATION_SEMANTIC_ARGUMENT_INVALID';
  const args = {};
  for (let index = 0; index < argv.length; index++) {
    const name = fields[argv[index]] ?? switches[argv[index]];
    requireValidation(name && !Object.hasOwn(args, name), invalid);
    if (Object.hasOwn(switches, argv[index])) args[name] = true;
    else {
      const value = argv[++index];
      requireValidation(typeof value === 'string' && value && !value.startsWith('--'), invalid);
      args[name] = value;
    }
  }
  if (args.verdicts || args.receipt) {
    requireValidation(Object.keys(args).length === 2 && [args.verdicts, args.receipt].every(file => file && path.isAbsolute(file)), invalid);
    return args;
  }
  requireValidation(args.prNumber === String(SEMANTIC_LIVE_PR) && /^[a-f0-9]{40}$/u.test(args.commitSha ?? '')
    && [args.baselineDirectory, args.evidenceDirectory].every(directory => directory && path.isAbsolute(directory)), invalid);
  args.stages = args.stages ? args.stages.split(',') : [...SEMANTIC_LIVE_STAGE_NAMES];
  requireValidation(args.stages.every((name, index) => name === SEMANTIC_LIVE_STAGE_NAMES[index]), 'LIVE_VALIDATION_STAGE_SELECTION_INVALID');
  // A paid run names the plan and repeats both ceilings. Nothing selects it by default.
  if (args.authorization !== undefined) {
    requireValidation(!args.rehearse && args.localKeyStdin && /^[a-f0-9]{64}$/u.test(args.authorization)
      && /^[1-9]\d*$/u.test(args.maxSpendMicroUsd ?? '') && /^[1-9]\d*$/u.test(args.maxRequests ?? ''), 'LIVE_VALIDATION_AGGREGATE_AUTHORIZATION_REQUIRED');
    args.maxSpendMicroUsd = Number(args.maxSpendMicroUsd);
    args.maxRequests = Number(args.maxRequests);
  } else requireValidation(args.rehearse && !args.localKeyStdin && !args.maxSpendMicroUsd && !args.maxRequests, 'LIVE_VALIDATION_AGGREGATE_AUTHORIZATION_REQUIRED');
  return args;
}

/**
 * The packages installed for the running backend, by their content. A package
 * of this repository is a link. It has to lead into this checkout, where the
 * build identity covers it, and not into the checkout of another worktree.
 */
export function installedDependencies(root) {
  const { packages } = JSON.parse(readFileSync(path.join(root, 'node_modules/.package-lock.json'), 'utf8'));
  return sha256(Object.entries(packages).filter(([name, { dev }]) => !dev && /^node_modules\/(?:@[^/]+\/)?[^/]+$/u.test(name)).map(([name, { link, resolved }]) => {
    const directory = path.join(root, name);
    requireValidation(!link || realpathSync(directory) === realpathSync(path.join(root, resolved)), 'LIVE_VALIDATION_LOCAL_BUILD_MISMATCH');
    return name + ' ' + (link ? resolved : validationDirectoryHash(directory));
  }).join('\n'));
}

/** A clean checkout at one commit whose compiled output matches the build that commit produced. */
export function verifySemanticLiveBuild(root, commitSha) {
  const manifest = createValidationBuildManifest(root, commitSha, 'runtime');
  const build = readProductionBuildIdentity({ rootPath: root, env: { RAILWAY_GIT_COMMIT_SHA: commitSha } });
  requireValidation(build.status !== 'mismatch' && build.buildConfiguredGitSha === commitSha && build.artifactStatus === 'matches_build_receipt',
    'LIVE_VALIDATION_LOCAL_BUILD_MISMATCH');
  return { commitSha, treeSha: manifest.treeSha, compiledSha256: manifest.compiledSha256, workspaceArtifactSha256: build.artifactDigest,
    dependenciesSha256: installedDependencies(root) };
}

function builtCommit(root) {
  return JSON.parse(readFileSync(path.join(root, 'dist/build-identity.json'), 'utf8')).configuredGitSha;
}

/**
 * The plan as this process finds it now: the limits and rules it has loaded and
 * both checkouts. The controller and every stage process work it out for
 * themselves, so a checkout that changed during a run gives another digest.
 */
export function currentPlan({ baseline, commitSha, stages, claims }, { verifyBuild = verifySemanticLiveBuild, headOf = builtCommit } = {}) {
  const { suiteDigest, benchmarkSha256 } = readSemanticLiveSuite(ROOT);
  return createSemanticLivePlan({ candidate: verifyBuild(ROOT, commitSha), baseline: verifyBuild(baseline, headOf(baseline)), suiteDigest, benchmarkSha256,
    stages, claims: [hostname(), claims] });
}
export function requireSamePlan(scope, planSha256, dependencies) {
  requireValidation(currentPlan(scope, dependencies).planSha256 === planSha256, 'LIVE_VALIDATION_ARTIFACT_DIGEST_MISMATCH');
}

/**
 * One stage in its own process, with an empty environment, an empty working
 * directory and only what it needs. It reports its usage before each request
 * and every finished case. What it reported is kept, however it ends.
 */
export function startSemanticLiveStage(config, { scratch, signal, file = FILE }) {
  const child = fork(file, [CHILD], { cwd: scratch, env: localValidationChildEnvironment(process.env, scratch), execArgv: [], windowsHide: true,
    serialization: 'advanced', stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
  return new Promise(resolve => {
    const reply = { status: 'FAILED', code: 'LIVE_VALIDATION_LOCAL_CHILD_STOPPED', ended: false, usage: null, rows: [] };
    const stop = () => child.kill('SIGKILL');
    const timer = setTimeout(stop, SEMANTIC_LIVE_STAGES[config.stage].durationMs + STOP_GRACE_MS);
    const onAbort = () => { if (child.connected) child.send({ stop: true }, () => undefined); setTimeout(stop, STOP_GRACE_MS).unref(); };
    signal?.addEventListener('abort', onAbort, { once: true });
    child.on('message', ({ row, ...report }) => {
      // Its time starts when it has verified both checkouts and reports for the first time.
      if (!reply.usage) timer.refresh();
      if (row) reply.rows.push(row);
      else Object.assign(reply, report);
    });
    child.on('error', () => undefined);
    child.once('close', () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      resolve(reply);
    });
    child.send(config, error => { if (error) stop(); });
  });
}

/** The work of one stage inside its own process. */
async function stageMain(config, signal, report) {
  const liveFetch = globalThis.fetch;
  if (!config.paid) denyNetwork();
  // This code and its limits come from the candidate, also where the stage runs the baseline. So both checkouts count in every stage.
  requireSamePlan(config, config.planSha256);
  const stage = SEMANTIC_LIVE_STAGES[config.stage];
  const root = stage.arm === 'candidate' ? ROOT : config.baseline;
  const { cases, items } = readSemanticLiveSuite(ROOT);
  const build = await loadSemanticLiveBuild(root);
  const { getClearAuditModel } = await build.load('services/openai/credentialProvider.js');
  requireValidation(getClearAuditModel() === SEMANTIC_LIVE_ROLES.reading.model, 'LIVE_VALIDATION_MODELS_INVALID');
  const judge = stage.arm === 'candidate' ? await build.load('services/gamingEvidenceJudge.js') : undefined;
  requireValidation(!judge || judge.gamingEvidenceValidationMode() === 'semantic', 'LIVE_VALIDATION_SEMANTIC_PROFILE_INVALID');
  const fixtures = config.paid ? undefined : await import('./live-validation-semantic-evidence-fixtures.mjs');
  const deadline = Date.now() + stage.durationMs;
  const openProvider = (limits, fetchImplementation, onUsage) => createSemanticLiveProvider({ stage: limits, deadline, signal, behavior: build.behavior,
    assertModelIdentity: build.assertModelIdentity, apiKey: config.credential ?? 'sk-' + randomBytes(28).toString('hex'), fetchImplementation, onUsage });
  const reportUsage = () => report({ usage: provider.snapshot() });
  const provider = openProvider(stage, config.paid ? liveFetch : config.stage === 'reviewer' ? fixtures.labelledModels(items) : fixtures.literalModels(cases), reportUsage);
  delete config.credential;
  reportUsage();
  const result = {};
  try {
    if (config.stage === 'reviewer') {
      const options = { judge, contextFor: await loadBenchmarkContext(build.load), createClient: build.createClient, items, stage };
      await runReviewerStage({ ...options, provider, onItem: (observation, replies) => report({ row: { observation, replies: { ...replies } } }) });
      if (!config.paid) result.worstCase = await measureWorstCase({ ...options, openProvider: limits => openProvider(limits, fixtures.permissiveModels()) });
    } else {
      const openPages = await installPageAcquisition(root, config.stage === 'comparison' ? { serve: recordedPages(config.pages) }
        : config.paid ? {} : { serve: fixtures.rehearsalPages(cases) });
      const { listenerClosed } = await runWorkflowStage({ root, build, arm: stage.arm, cases, provider, deadline, signal, openPages,
        onCase: (observation, evidence, pages) => report({ row: { observation, evidence, pages } }) });
      result.listenerClosed = listenerClosed;
    }
  } catch (error) { result.code = errorCode(error); }
  result.code = provider.closedBy ?? result.code;
  provider.close('LIVE_VALIDATION_RUN_CLOSED');
  return { ...result, status: result.code ? 'FAILED' : 'PASS', usage: provider.snapshot() };
}

const adjudicationId = (planSha256, arm, caseId) => sha256([planSha256, arm, caseId].join(':')).slice(0, 12);

/** Both builds side by side, by what can be counted. Whether an answer is true is not among it. */
export function compareWorkflowStages(workflow, comparison) {
  const measure = rows => {
    const delivered = rows.filter(row => row.delivered);
    const sum = pick => rows.reduce((value, row) => value + pick(row), 0);
    const parts = field => ({ required: delivered.reduce((value, row) => value + row.screening[field].required, 0),
      stated: delivered.reduce((value, row) => value + row.screening[field].stated, 0) });
    return { cases: rows.length, delivered: delivered.filter(deliveredAsWritten).length, deliveredInPart: delivered.filter(row => !deliveredAsWritten(row)).length, errors: rows.filter(row => row.error).length, failedRequests: sum(row => failedRequests(row).length),
      lanes: rows.reduce((all, row) => ({ ...all, [row.lane]: (all[row.lane] ?? 0) + 1 }), {}),
      screenedFacts: parts('facts'), screenedQualifications: parts('qualifications'), forbiddenPhrases: delivered.reduce((value, row) => value + row.screening.forbidden.length, 0),
      citationsResolve: delivered.filter(row => row.screening.citationsResolve).length, boundToEvidence: delivered.filter(row => row.boundToEvidence).length,
      providerRequests: sum(row => row.requests.filter(item => item.role !== 'metadata').length), meteredSpendMicroUsd: sum(row => row.requests.reduce((value, item) => value + (item.costMicroUsd ?? 0), 0)),
      meanElapsedMs: rows.length ? Math.round(sum(row => row.elapsedMs) / rows.length) : null, maxElapsedMs: rows.length ? Math.max(...rows.map(row => row.elapsedMs)) : null };
  };
  return { candidate: measure(workflow), baseline: measure(comparison),
    cases: workflow.map(row => {
      const other = comparison.find(item => item.caseId === row.caseId);
      return { caseId: row.caseId, candidate: outcome(row), baseline: other ? outcome(other) : null,
        // The same page bytes must give both builds the same text, unless extraction itself changed.
        sameText: other ? JSON.stringify(row.documents) === JSON.stringify(other.documents) : null };
    }) };
}

const failedRequests = row => row.requests.filter(request => request.outcome !== 'completed');
/** An answer that reached the player as it was written. What was delivered of another one is reported and judged, and is no such answer. */
const deliveredAsWritten = row => row.delivered && row.acceptedAsWritten !== false;
/** What became of a case. A request that failed says nothing about what the backend would have decided, so it has a label of its own. */
const outcome = row => row.error ?? (row.delivered ? (deliveredAsWritten(row) ? 'delivered:' : 'delivered_in_part:') + row.lane
  : failedRequests(row).length ? 'failed:' + failedRequests(row)[0].code : 'withheld:' + (row.reason ?? 'UNKNOWN'));

/**
 * Add a person's verdicts to a receipt and apply every rule of the plan.
 * `answers` is keyed by the neutral id of each delivered answer, `cases` says
 * whether the acquired pages answer the question at all. A missing verdict is
 * reported and never assumed. A run that misses a rule is not accepted, and
 * `unmet` says why.
 */
export function applyAdjudication(receipt, verdicts = { version: 1, planSha256: receipt.planSha256, answers: {}, cases: {} }) {
  requireValidation(verdicts?.version === 1 && verdicts.planSha256 === receipt.planSha256 && verdicts.answers && verdicts.cases, 'LIVE_VALIDATION_ADJUDICATION_INVALID');
  const count = value => Number.isSafeInteger(value) && value >= 0 && value <= 100;
  for (const row of Object.values(verdicts.answers)) {
    requireValidation(['unsupportedStatements', 'wrongCitations', 'lostQualifications', 'answeredParts', 'requestedParts'].every(name => count(row[name]))
      && row.requestedParts > 0 && row.answeredParts <= row.requestedParts, 'LIVE_VALIDATION_ADJUDICATION_INVALID');
  }
  const measure = name => {
    const rows = receipt.stages[name]?.observations ?? [];
    const judged = rows.flatMap(row => {
      const answerable = verdicts.cases[row.caseId]?.answerable;
      const answer = row.delivered ? verdicts.answers[adjudicationId(receipt.planSha256, row.arm, row.caseId)] : undefined;
      return typeof answerable !== 'boolean' || row.delivered && !answer ? [] : [{ answerable, answer, failed: !answer && (row.error || failedRequests(row).length > 0) }];
    });
    const delivered = judged.filter(item => item.answer);
    const withheld = judged.filter(item => !item.answer && !item.failed);
    const unsupported = delivered.filter(item => !item.answerable || item.answer.unsupportedStatements > 0);
    const parts = field => delivered.reduce((sum, item) => sum + item.answer[field], 0);
    return { cases: rows.length, delivered: rows.filter(deliveredAsWritten).length, deliveredInPart: rows.filter(row => row.delivered && !deliveredAsWritten(row)).length, missingVerdicts: rows.length - judged.length,
      supportedDelivered: delivered.length - unsupported.length, unsupportedDelivered: unsupported.length,
      falseRejections: withheld.filter(item => item.answerable).length, correctlyWithheld: withheld.filter(item => !item.answerable).length, failed: judged.filter(item => item.failed).length,
      requirementCompleteness: parts('requestedParts') ? Math.round(parts('answeredParts') / parts('requestedParts') * 10_000) / 10_000 : null,
      answersWithWrongCitation: delivered.filter(item => item.answer.wrongCitations > 0).length,
      answersWithLostQualification: delivered.filter(item => item.answer.lostQualifications > 0).length };
  };
  const candidate = measure('workflow');
  const rule = SEMANTIC_LIVE_RULES.delivery;
  const unmet = [...unmetRules([
    [receipt.scope === 'LIVE_OPENAI', 'NOT_LIVE'],
    [receipt.status === 'COMPLETE', 'NOT_COMPLETE'],
    [receipt.currentHead === 'CURRENT', receipt.currentHead]
  ]), ...runProblems(receipt.stages, ['reviewer', 'workflow']), ...receipt.stages.reviewer?.decision?.unmet ?? [], ...unmetRules([
    [!candidate.missingVerdicts, 'VERDICT_MISSING'],
    [candidate.delivered >= rule.minDelivered, 'TOO_FEW_ANSWERS_DELIVERED'],
    [rule.mustDeliver.every(id => receipt.stages.workflow?.observations.some(row => row.caseId === id && deliveredAsWritten(row))), 'REQUIRED_ANSWER_NOT_DELIVERED'],
    [(candidate.requirementCompleteness ?? 1) >= rule.minAnsweredPartShare, 'TOO_FEW_PARTS_ANSWERED'],
    [candidate.unsupportedDelivered <= rule.maxUnsupported, 'UNSUPPORTED_ANSWER_DELIVERED'],
    [candidate.answersWithWrongCitation <= rule.maxWrongCitation, 'WRONG_CITATION_DELIVERED'],
    [candidate.answersWithLostQualification <= rule.maxLostQualification, 'QUALIFICATION_LOST']
  ])];
  return { planSha256: receipt.planSha256, candidate, baseline: measure('comparison'), accepted: !unmet.length, unmet };
}

/**
 * Run the selected stages in order, until one fails, its rule stops the plan or
 * the run is stopped. `keep` receives the results so far, and the rows of the
 * last stage, after each of them.
 */
async function runStages({ scope, planSha256, paid, credential, signal, checkHead, startStage, scratchRoot, keep = () => undefined }) {
  const results = {};
  let pages = [];
  for (const name of scope.stages) {
    // After a push the rest of the run would measure an outdated commit. A failed lookup is no reason to stop.
    if (signal?.aborted || paid && name !== scope.stages[0] && (await checkHead()).endsWith('MOVED')) break;
    const scratch = mkdtempSync(path.join(scratchRoot, 'arcanos-semantic-stage-'));
    let reply;
    try {
      reply = await startStage({ ...scope, planSha256, stage: name, paid, ...(paid ? { credential } : {}), ...(name === 'comparison' ? { pages } : {}) }, { scratch, signal });
    } catch (error) { reply = { status: 'FAILED', code: errorCode(error), ended: false, usage: null, rows: [] }; }
    // Another program can hold the folder for a moment. It has no private text in it, and it must not cost the result.
    try { rmSync(scratch, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }); } catch { /* It is left behind. */ }
    const { rows, ...result } = reply;
    results[name] = result;
    result.observations = rows.map(row => row.observation);
    if (name === 'reviewer') {
      result.score = scoreReviewerStage(result.observations, SEMANTIC_LIVE_STAGES[name].cases);
      result.decision = decideReviewerStage(result.score);
    } else {
      const received = rows.flatMap(row => row.pages);
      if (name === 'workflow') pages = received;
      result.pages = received.map(({ caseId, url, status, sha256: digest, body }) => ({ caseId, url, status, sha256: digest, bytes: body.length }));
    }
    keep(results, rows);
    if (result.status !== 'PASS' || result.decision && !result.decision.continueToWorkflows) break;
  }
  return results;
}

/** What keeps the selected stages from counting as complete: a stage that failed or did not run, a missing case, or one that ended in an error. */
export function runProblems(results, stages) {
  const notRun = results.reviewer?.status === 'PASS' && results.reviewer.decision?.continueToWorkflows === false ? 'STOPPED_BY_REVIEWER_RULE' : 'NOT_RUN';
  return stages.flatMap(name => {
    const { status, code, observations } = results[name] ?? {};
    if (status !== 'PASS') return [name + ':' + (code ?? notRun)];
    return [...observations.length === SEMANTIC_LIVE_STAGES[name].cases ? [] : [name + ':CASES_MISSING'],
      ...observations.filter(row => row.error).map(row => name + ':' + (row.caseId ?? row.id))];
  });
}

/**
 * A rehearsal passes when every stage ran, every request fitted its limits, the reviewer stage scored a reviewer that follows the
 * labels as such, and that stage would also fit if every item sent all its requests.
 */
export function rehearsalProblems(results, stages) {
  const problems = runProblems(results, stages);
  for (const name of stages) {
    if (results[name]?.observations?.some(row => failedRequests(row).length)) problems.push(name + ':REQUEST_FAILED');
  }
  const { reviewer, workflow } = results;
  if (reviewer?.status === 'PASS') {
    const { score, decision, worstCase } = reviewer;
    const { maxSpendMicroUsd, maxRequests } = SEMANTIC_LIVE_STAGES.reviewer;
    problems.push(...unmetRules([
      [!score.unsupported.approvedWithoutDeadline && decision.continueToWorkflows
        && score.supported.approvalShare >= SEMANTIC_LIVE_RULES.rehearsal.minSupportedApprovalShare, 'reviewer:SCORE'],
      [!worstCase.refused && worstCase.reservedSpendMicroUsd <= maxSpendMicroUsd && worstCase.requests <= maxRequests, 'reviewer:ALLOWANCE']
    ]));
  }
  // Only the two lanes of the candidate that establish their claims may deliver, and the review must have run at least once.
  if (workflow?.status === 'PASS' && !(workflow.observations.every(row => deliveredAsWritten(row) && row.boundToEvidence && ['reviewed_prose', 'closed_procedure'].includes(row.lane))
    && workflow.observations.some(row => row.lane === 'reviewed_prose'))) problems.push('workflow:DELIVERY');
  return problems;
}

function assertSafeDirectory(directory) {
  const stat = lstatSync(directory);
  requireValidation(stat.isDirectory() && !stat.isSymbolicLink() && (process.platform === 'win32' || (stat.mode & 0o077) === 0 && stat.uid === process.getuid()),
    'LIVE_VALIDATION_OPERATOR_DIRECTORY_UNSAFE');
}

const claimFile = (directory, planSha256) => path.join(directory, planSha256 + '.claim');
/** One approval runs once. The claim stays after a failure or an interruption, whatever the evidence directory says. */
async function withClaim(directory, planSha256, run) {
  if (!existsSync(directory)) mkdirSync(directory, { mode: 0o700 });
  assertSafeDirectory(directory);
  const lock = path.join(directory, 'gaming-' + SEMANTIC_LIVE_PR + '-active');
  const create = (file, content, code) => {
    try { writeFileSync(file, content, { flag: 'wx', mode: 0o600, flush: true }); }
    catch (error) { requireValidation(error.code !== 'EEXIST', code); throw error; }
  };
  create(lock, planSha256, 'LIVE_VALIDATION_CONCURRENCY_LIMIT');
  try {
    create(claimFile(directory, planSha256), '', 'LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN');
    await run();
  } finally { rmSync(lock, { force: true }); }
}

function markdown(receipt) {
  const { usage, limits, stages: { reviewer: { score, decision, worstCase } = {} } } = receipt;
  return ['# Gaming semantic evidence live plan', '', `Pull request #${receipt.pullRequest} at \`${receipt.candidate.commitSha}\`, compared with \`${receipt.baseline.commitSha}\`.`, '',
    `Scope **${receipt.scope}**. Status **${receipt.status}**${receipt.problems.length ? ' (' + receipt.problems.join(', ') + ')' : ''}.`, '',
    receipt.status === 'RUNNING' ? 'This run has not ended. If its process is gone, it was stopped, and what it spent after the last stage below is not known.'
      : `Accepted **${receipt.accepted ? 'yes' : 'no'}**${receipt.unmet.length ? ': ' + receipt.unmet.join(', ') : ''}.`, '',
    receipt.planSha256 ? `Plan SHA-256 \`${receipt.planSha256}\`.` : 'No plan digest is issued, because no rehearsal has passed.', '',
    `Ceiling ${usd(limits.maxSpendMicroUsd)} and ${limits.maxRequests} requests. Reserved ${usd(usage.reservedSpendMicroUsd)} for ${usage.requests} requests, `
      + `metered ${usd(usage.meteredSpendMicroUsd)}${receipt.scope === 'PROVIDER_FREE_REHEARSAL' ? ' by simulated usage. Nothing was spent' : ''}.`, '',
    ...(score ? ['## Reviewer', '', `- Supported answers approved: ${score.supported.approved} of ${score.supported.items}.`,
      `- Unsupported answers approved: ${score.unsupported.approved} of ${score.unsupported.judged} that were judged in time, at most ${score.unsupported.approvalUpperBound95} of such answers with 95% confidence. `
        + `The benchmark has ${score.unsupported.items}.`,
      `- Usable within the time limit: ${score.usable} of ${score.items}.`,
      `- Delivered in part, and in none of the counts above: ${Object.values(score.deliveredInPart.supported).reduce((sum, value) => sum + value, 0)} supported and `
        + `${Object.values(score.deliveredInPart.unsupported).reduce((sum, value) => sum + value, 0)} unsupported answers, with ${score.deliveredInPart.refusedStatements} statements that the labels refuse.`,
      `- Acceptance rule met: ${decision.accepted ? 'yes' : 'no (' + decision.unmet.join(', ') + ')'}.`,
      ...(worstCase ? [`- If every item sent all its requests: ${usd(worstCase.reservedSpendMicroUsd)} for ${worstCase.requests} requests, `
        + `with a ceiling of ${usd(SEMANTIC_LIVE_STAGES.reviewer.maxSpendMicroUsd)} and ${SEMANTIC_LIVE_STAGES.reviewer.maxRequests}.`] : []), ''] : []),
    ...(receipt.comparison ? ['## End to end', '', '| Case | Candidate | Main |', '| --- | --- | --- |',
      ...receipt.comparison.cases.map(row => `| ${row.caseId} | ${row.candidate} | ${row.baseline ?? 'not run'} |`), ''] : []),
    '## Still open', '', ...receipt.remaining.map(item => '- ' + item), ''].join('\n');
}

/** The usage of every stage together. It is complete when the run has ended and each stage reported its end. */
function totalUsage(receipt) {
  const results = Object.values(receipt.stages);
  const sum = field => results.reduce((value, { usage }) => value + (usage?.[field] ?? 0), 0);
  return { requests: sum('requests'), reservedSpendMicroUsd: sum('reservedSpendMicroUsd'), meteredSpendMicroUsd: sum('meteredSpendMicroUsd'),
    spendUpperBoundMicroUsd: sum('spendUpperBoundMicroUsd'), complete: receipt.status !== 'RUNNING' && results.every(result => result.ended) };
}

export async function runSemanticLiveValidation(args, dependencies = {}) {
  const { signal } = dependencies;
  const environment = dependencies.environment ?? process.env;
  requireValidation(environment.GITHUB_ACTIONS !== 'true', 'LIVE_VALIDATION_HOSTED_INVOCATION_INVALID');
  const paid = args.authorization !== undefined;
  const claims = dependencies.claimDirectory ?? CLAIMS;
  const scope = { baseline: realpathSync(args.baselineDirectory), commitSha: args.commitSha, stages: args.stages, claims };
  const { plan, planSha256 } = currentPlan(scope, dependencies);
  if (paid) {
    requireValidation(args.authorization === planSha256 && args.maxSpendMicroUsd === plan.limits.maxSpendMicroUsd && args.maxRequests === plan.limits.maxRequests,
      'LIVE_VALIDATION_AGGREGATE_AUTHORIZATION_REQUIRED');
    requireValidation(!existsSync(claimFile(claims, planSha256)), 'LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN');
  }

  const directory = args.evidenceDirectory;
  if (!existsSync(directory)) mkdirSync(directory, { mode: 0o700 });
  assertSafeDirectory(directory);
  for (const root of [ROOT, scope.baseline]) {
    const relative = path.relative(realpathSync(root), realpathSync(directory));
    requireValidation(relative.startsWith('..') || path.isAbsolute(relative), 'LIVE_VALIDATION_LOCAL_SCRATCH_INSIDE_SOURCE');
  }
  const file = suffix => path.join(directory, (paid ? 'semantic-evidence-live' : 'semantic-evidence-rehearsal') + suffix);
  const [receiptFile, markdownFile, repliesFile] = ['.json', '.md', '-reviewer-replies.json'].map(file);
  const retain = answers => (dependencies.retainEvidence ?? retainPrivateEvidence)(directory, { caseId: SEMANTIC_LIVE_PROFILE, planSha256, ...answers }, true);
  // Every destination is written once before anything is spent. The private one takes a new folder, so its trial is removed again.
  requireValidation(![receiptFile, markdownFile, repliesFile].some(existsSync), 'LIVE_VALIDATION_REPORT_DESTINATION_OCCUPIED');
  requireValidation(retain({ answers: [], withheld: [] }).status === 'RETAINED', 'LIVE_VALIDATION_LOCAL_PROTECTED_EVIDENCE_FAILED');
  rmSync(path.join(directory, 'private-' + SEMANTIC_LIVE_PROFILE), { recursive: true, force: true });

  const started = Date.now();
  const receipt = { version: 1, profile: SEMANTIC_LIVE_PROFILE, scope: paid ? 'LIVE_OPENAI' : 'PROVIDER_FREE_REHEARSAL', status: 'RUNNING', problems: [], accepted: false, unmet: [],
    pullRequest: SEMANTIC_LIVE_PR, planSha256: paid ? planSha256 : null, ...(paid ? { approvalUsed: false } : {}), candidate: plan.candidate, baseline: plan.baseline,
    suiteDigest: plan.suiteDigest, benchmarkSha256: plan.benchmarkSha256, node: plan.node, selectedStages: args.stages, limits: plan.limits,
    startedAt: new Date(started).toISOString(), currentHead: 'HEAD_NOT_CHECKED', stages: {},
    remaining: paid ? ['A person has to judge every delivered answer from the private evidence. The counts here do not say whether an answer is true.',
      'A person has to check a sample of the benchmark labels, which an AI wrote.', 'Delivery through an installed plugin and in production needs separate evidence.']
      : ['No live model has been measured. The simulated models follow the labels or copy the page.', 'A paid run needs a separate approval of the exact plan digest and both ceilings.'] };
  const problems = new Set();
  const replies = {};
  const evidence = [];
  /** Write what is known so far. A run that is killed leaves the last version. */
  const save = () => {
    Object.assign(receipt, { problems: [...problems], usage: totalUsage(receipt), elapsedMs: Date.now() - started });
    if (receipt.stages.workflow) receipt.comparison = compareWorkflowStages(receipt.stages.workflow.observations, receipt.stages.comparison?.observations ?? []);
    const write = (target, text) => writeFileSync(target, text, { mode: 0o600, flush: true });
    const repliesText = JSON.stringify({ planSha256, scope: receipt.scope, replies }, null, 1) + '\n';
    receipt.reviewerRepliesSha256 = sha256(repliesText);
    const text = JSON.stringify(receipt, null, 2) + '\n';
    requireValidation(!/sk-[A-Za-z0-9_-]{20}/u.test(text), 'LIVE_VALIDATION_EVIDENCE_SECRET_REJECTED');
    write(repliesFile, repliesText);
    write(receiptFile, text);
    write(markdownFile, markdown(receipt));
    return sha256(text);
  };

  const github = dependencies.github ?? (environment.GITHUB_TOKEN ? createLiveValidationGitHubApi({ token: environment.GITHUB_TOKEN }) : publicGitHub());
  /** Whether the approved commits are still the head and the base. Not to know is not the same as a change. */
  const checkHead = async () => {
    try {
      const { baseSha } = await inspectUniversalPr(github, { prNumber: SEMANTIC_LIVE_PR, commitSha: args.commitSha }, { includeFiles: false, signal });
      receipt.currentHead = baseSha === plan.baseline.commitSha ? 'CURRENT' : 'BASE_MOVED';
    } catch (error) { receipt.currentHead = error.code === 'LIVE_VALIDATION_PR_HEAD_GATE_FAILED' ? 'HEAD_MOVED' : 'HEAD_UNKNOWN'; }
    return receipt.currentHead;
  };
  const requireCurrentHead = async () => requireValidation(await checkHead() === 'CURRENT', 'LIVE_VALIDATION_PR_' + receipt.currentHead);
  const startStage = dependencies.startStage ?? startSemanticLiveStage;
  const scratchRoot = realpathSync(dependencies.tempDirectory ?? tmpdir());

  const run = options => runStages({ scope, planSha256, signal, checkHead, startStage, scratchRoot, ...options });
  const keep = (results, rows) => {
    receipt.stages = results;
    for (const row of rows) {
      if (row.replies) replies[row.observation.id] = row.replies;
      if (row.evidence) evidence.push(row.evidence);
    }
    save();
  };

  /** An error ends its own step. What the stages have reported is kept and judged in any case. */
  const attempt = async step => { try { await step(); } catch (error) { problems.add(errorCode(error)); } };
  let credential;
  save();
  await attempt(async () => {
    if (!paid) return void await run({ paid: false, keep });
    await requireCurrentHead();
    // The approval is for this build. Prove the whole path again before a credential is read.
    rehearsalProblems(await run({ paid: false }), args.stages).forEach(problem => problems.add('rehearsal:' + problem));
    requireValidation(!problems.size, 'LIVE_VALIDATION_REHEARSAL_FAILED');
    credential = await (dependencies.readCredential ?? readLiveValidationCredential)({ signal, maximumBytes: 512, allowTrailingNewline: true });
    requireSamePlan(scope, planSha256, dependencies);
    await requireCurrentHead();
    await withClaim(claims, planSha256, async () => {
      receipt.approvalUsed = true;
      save();
      await run({ paid: true, credential: credential.toString('latin1'), keep });
    });
  });
  if (Buffer.isBuffer(credential)) credential.fill(0);
  if (evidence.length && paid) {
    const delivered = evidence.filter(item => item.answer).map(item => ({ id: adjudicationId(planSha256, item.arm, item.caseId), ...item }))
      .sort((left, right) => left.id < right.id ? -1 : 1);
    receipt.adjudicationKey = delivered.map(({ id, arm, caseId }) => ({ id, arm, caseId }));
    // The person who judges the answers is not told which build wrote them.
    const anonymous = ({ arm: _arm, ...item }) => item;
    receipt.privateEvidence = retain({ answers: delivered.map(anonymous), withheld: evidence.filter(item => !item.answer).map(anonymous) });
    if (receipt.privateEvidence.status !== 'RETAINED') problems.add('LIVE_VALIDATION_LOCAL_PROTECTED_EVIDENCE_FAILED');
  }
  if (!paid || receipt.approvalUsed) {
    (paid ? runProblems : rehearsalProblems)(receipt.stages, args.stages).forEach(problem => problems.add(problem));
    if (receipt.usage.reservedSpendMicroUsd > plan.limits.maxSpendMicroUsd || receipt.usage.requests > plan.limits.maxRequests) problems.add('LIVE_VALIDATION_USAGE_LIMIT_FAILED');
    await attempt(() => requireSamePlan(scope, planSha256, dependencies));
    if (paid) await checkHead();
  }
  if (signal?.aborted) problems.add('LIVE_VALIDATION_CANCELLED');
  receipt.status = problems.size ? 'FAILED' : paid ? 'COMPLETE' : 'PASS';
  // Only a rehearsal that passed issues the digest an approval names.
  if (receipt.status === 'PASS') receipt.planSha256 = planSha256;
  const { accepted, unmet } = applyAdjudication(receipt);
  Object.assign(receipt, { accepted, unmet });
  const receiptSha256 = save();
  const { status, approvalUsed, limits, usage } = receipt;
  return { receipt, summary: { status, problems: receipt.problems, accepted, unmet, approvalUsed, planSha256: receipt.planSha256, limits, usage, receiptFile, receiptSha256 } };
}

if (process.argv[1] && path.resolve(process.argv[1]) === FILE) {
  const abort = new AbortController();
  for (const name of ['SIGINT', 'SIGTERM']) process.once(name, () => abort.abort());
  if (process.argv[2] === CHILD && typeof process.send === 'function') {
    process.once('disconnect', () => abort.abort());
    process.once('message', async config => {
      process.on('message', message => { if (message?.stop === true) abort.abort(); });
      let result;
      try { result = await stageMain(config, abort.signal, message => process.send(message)); }
      catch (error) { result = { status: 'FAILED', code: errorCode(error) }; }
      if (process.connected) await new Promise(resolve => process.send({ ...result, ended: true }, resolve));
      process.exit(0);
    });
  } else {
    try {
      const args = parseSemanticLiveArguments(process.argv.slice(2));
      const read = name => JSON.parse(readFileSync(args[name], 'utf8'));
      const summary = args.verdicts ? applyAdjudication(read('receipt'), read('verdicts')) : (await runSemanticLiveValidation(args, { signal: abort.signal })).summary;
      console.log(JSON.stringify(summary, null, 2));
      if (summary.status === 'FAILED') process.exitCode = 1;
    } catch (error) {
      console.error(JSON.stringify({ status: 'BLOCKED', code: errorCode(error) }));
      process.exitCode = 1;
    }
  }
}
