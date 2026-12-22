/**
 * Bounded controller for the live plan of pull request #1635. Without an
 * approved plan digest it can only rehearse: authored pages, simulated models,
 * no network and no credential. See docs/LIVE_VALIDATION.md.
 */
import { fork } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createValidationBuildManifest, requireValidation } from './live-validation-bootstrap.mjs';
import { createLiveValidationGitHubApi } from './live-validation-controller.mjs';
import { readLiveValidationCredential } from './live-validation-credential.mjs';
import { localValidationChildEnvironment, retainPrivateEvidence } from './live-validation-local.mjs';
import { createSemanticLivePlan, readSemanticLiveSuite, SEMANTIC_LIVE_PR, SEMANTIC_LIVE_PROFILE, SEMANTIC_LIVE_ROLES, SEMANTIC_LIVE_STAGE_NAMES,
  SEMANTIC_LIVE_STAGES, sha256 } from './live-validation-semantic-evidence-policy.mjs';
import { createSemanticLiveProvider } from './live-validation-semantic-evidence-provider.mjs';
import { decideReviewerStage, runReviewerStage, scoreReviewerStage } from './live-validation-semantic-evidence-reviewer.mjs';
import { denyNetwork, installPageAcquisition, loadSemanticLiveBuild, runWorkflowStage } from './live-validation-semantic-evidence-workflow.mjs';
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

/** A clean checkout at one commit whose compiled output matches the build that commit produced. */
export function verifySemanticLiveBuild(root, commitSha) {
  const manifest = createValidationBuildManifest(root, commitSha, 'runtime');
  const build = readProductionBuildIdentity({ rootPath: root, env: { RAILWAY_GIT_COMMIT_SHA: commitSha } });
  requireValidation(build.status !== 'mismatch' && build.buildConfiguredGitSha === commitSha && build.artifactStatus === 'matches_build_receipt',
    'LIVE_VALIDATION_LOCAL_BUILD_MISMATCH');
  return { commitSha, treeSha: manifest.treeSha, compiledSha256: manifest.compiledSha256, workspaceArtifactSha256: build.artifactDigest };
}

function headOf(root) {
  const head = readFileSync(path.join(root, 'dist/build-identity.json'), 'utf8');
  return JSON.parse(head).configuredGitSha;
}

/** One stage in its own process, with an empty environment, an empty working directory and only what it needs. */
export function startSemanticLiveStage(config, { scratch, signal }) {
  const child = fork(FILE, [CHILD], { cwd: scratch, env: localValidationChildEnvironment(process.env, scratch), execArgv: [], windowsHide: true,
    serialization: 'advanced', stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
  return new Promise(resolve => {
    let usage;
    let settled;
    const stop = () => child.kill('SIGKILL');
    const timer = setTimeout(stop, SEMANTIC_LIVE_STAGES[config.stage].durationMs + STOP_GRACE_MS);
    const onAbort = () => { if (child.connected) child.send({ stop: true }, () => undefined); setTimeout(stop, STOP_GRACE_MS).unref(); };
    signal?.addEventListener('abort', onAbort, { once: true });
    child.on('message', message => { if (message.usage && !message.result) usage = message.usage; if (message.result) settled = message.result; });
    child.on('error', () => undefined);
    child.once('close', () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      // What a stage that was stopped had already reserved is still counted.
      resolve(settled ?? { status: 'FAILED', code: 'LIVE_VALIDATION_LOCAL_CHILD_STOPPED', usage: usage ?? null, usageReadback: usage ? 'last_known' : 'unavailable' });
    });
    child.send(config, error => { if (error) stop(); });
  });
}

/** The work of one stage inside its own process. */
async function stageMain(config, signal) {
  const fetchImplementation = globalThis.fetch;
  if (!config.paid) denyNetwork();
  requireValidation(JSON.stringify(verifySemanticLiveBuild(config.root, config.build.commitSha)) === JSON.stringify(config.build), 'LIVE_VALIDATION_LOCAL_BUILD_MISMATCH');
  const stage = SEMANTIC_LIVE_STAGES[config.stage];
  const { cases, items } = readSemanticLiveSuite(ROOT);
  const build = await loadSemanticLiveBuild(config.root);
  const { getClearAuditModel } = await build.load('services/openai/credentialProvider.js');
  requireValidation(getClearAuditModel() === SEMANTIC_LIVE_ROLES.reading.model, 'LIVE_VALIDATION_MODELS_INVALID');
  const judge = stage.arm === 'candidate' ? await build.load('services/gamingEvidenceJudge.js') : undefined;
  requireValidation(!judge || judge.gamingEvidenceValidationMode() === 'semantic', 'LIVE_VALIDATION_SEMANTIC_PROFILE_INVALID');
  const fixtures = config.paid ? undefined : await import('./live-validation-semantic-evidence-fixtures.mjs');
  const deadline = Date.now() + stage.durationMs;
  const provider = createSemanticLiveProvider({ stage, deadline, behavior: build.behavior, assertModelIdentity: build.assertModelIdentity,
    apiKey: config.credential ?? 'sk-' + randomBytes(28).toString('hex'),
    fetchImplementation: config.paid ? fetchImplementation : config.stage === 'reviewer' ? fixtures.labelledModels(items) : fixtures.literalModels(cases),
    onRequest: () => process.send?.({ usage: provider.snapshot() }) });
  delete config.credential;
  const result = { status: 'PASS' };
  try {
    if (config.stage === 'reviewer') {
      const { gamingSourceScopeLines: scopeLines } = await build.load('shared/gaming/gamingJudgeEvidence.js');
      const replies = {};
      result.observations = await runReviewerStage({ judge, scopeLines, createClient: build.createClient, provider, items, signal, stage,
        onItem: (row, texts) => { replies[row.id] = { ...texts }; } });
      Object.assign(result, { replies, itemCount: items.length });
    } else {
      const recorded = new Map((config.pages ?? []).map(page => [page.url, { ...page, body: Buffer.from(page.body) }]));
      const pages = await installPageAcquisition(config.root, config.stage === 'comparison' ? { serve: url => recorded.get(url) }
        : config.paid ? {} : { serve: fixtures.rehearsalPages(cases) });
      const evidence = [];
      Object.assign(result, await runWorkflowStage({ root: config.root, build, arm: stage.arm, cases, provider, deadline, signal,
        onCase: (_, item) => evidence.push(item) }), { evidence, pages });
    }
  } catch (error) { Object.assign(result, { status: 'FAILED', code: errorCode(error) }); }
  provider.close('LIVE_VALIDATION_RUN_CLOSED');
  const usage = provider.snapshot();
  if (usage.closedBy !== 'LIVE_VALIDATION_RUN_CLOSED') Object.assign(result, { status: 'FAILED', code: usage.closedBy });
  else delete usage.closedBy;
  return { ...result, usage };
}

const adjudicationId = (planSha256, arm, caseId) => sha256([planSha256, arm, caseId].join(':')).slice(0, 12);

/** Both builds side by side, by what can be counted. Whether an answer is true is not among it. */
export function compareWorkflowStages(workflow, comparison) {
  const measure = rows => {
    const delivered = rows.filter(row => row.delivered);
    const sum = pick => rows.reduce((value, row) => value + pick(row), 0);
    const parts = field => ({ required: delivered.reduce((value, row) => value + row.screening[field].required, 0),
      stated: delivered.reduce((value, row) => value + row.screening[field].stated, 0) });
    return { cases: rows.length, delivered: delivered.length, errors: rows.filter(row => row.error).length,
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
const outcome = row => row.error ?? (row.delivered ? 'delivered:' + row.lane : 'withheld:' + (row.reason ?? 'UNKNOWN'));

/**
 * Add a person's verdicts to a receipt. `answers` is keyed by the neutral id of
 * each delivered answer, `cases` says whether the acquired pages answer the
 * question at all. A missing verdict is reported and never assumed.
 */
export function applyAdjudication(receipt, verdicts) {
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
      return typeof answerable !== 'boolean' || row.delivered && !answer ? [] : [{ row, answerable, answer }];
    });
    const delivered = judged.filter(item => item.answer);
    const unsupported = delivered.filter(item => !item.answerable || item.answer.unsupportedStatements > 0);
    const parts = field => delivered.reduce((sum, item) => sum + item.answer[field], 0);
    return { cases: rows.length, missingVerdicts: rows.length - judged.length,
      supportedDelivered: delivered.length - unsupported.length, unsupportedDelivered: unsupported.length,
      falseRejections: judged.filter(item => item.answerable && !item.answer).length, correctlyWithheld: judged.filter(item => !item.answerable && !item.answer).length,
      requirementCompleteness: parts('requestedParts') ? Math.round(parts('answeredParts') / parts('requestedParts') * 10_000) / 10_000 : null,
      answersWithWrongCitation: delivered.filter(item => item.answer.wrongCitations > 0).length,
      answersWithLostQualification: delivered.filter(item => item.answer.lostQualifications > 0).length };
  };
  const candidate = measure('workflow');
  const baseline = measure('comparison');
  return { planSha256: receipt.planSha256, candidate, baseline,
    accepted: candidate.cases > 0 && !candidate.missingVerdicts && !candidate.unsupportedDelivered && !candidate.answersWithWrongCitation && !candidate.answersWithLostQualification };
}

/** Run the selected stages in order. A later stage never starts after one that failed or did not meet its rule. */
async function runStages({ plan, planSha256, stages, roots, paid, credential, signal, assertCurrentHead, startStage, scratchRoot }) {
  const results = {};
  const replies = {};
  const evidence = [];
  let pages;
  for (const name of stages) {
    if (paid) await assertCurrentHead(signal);
    signal?.throwIfAborted();
    const scratch = mkdtempSync(path.join(scratchRoot, 'arcanos-semantic-stage-'));
    let reply;
    try {
      const { arm } = SEMANTIC_LIVE_STAGES[name];
      reply = await startStage({ stage: name, root: roots[arm], build: plan[arm], paid, ...(paid ? { credential } : {}), ...(name === 'comparison' ? { pages } : {}) }, { scratch, signal });
    } finally { rmSync(scratch, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }); }
    const { replies: texts, evidence: items, pages: acquired, itemCount, ...result } = reply;
    results[name] = result;
    if (texts) Object.assign(replies, texts);
    if (items) evidence.push(...items);
    if (acquired) { pages = name === 'workflow' ? acquired : pages; result.pages = acquired.map(({ url, status, sha256: digest, body }) => ({ url, status, sha256: digest, bytes: body.length })); }
    if (name === 'reviewer' && result.observations) {
      result.score = scoreReviewerStage(result.observations, itemCount);
      result.decision = decideReviewerStage(result.score);
    }
    if (result.status !== 'PASS') break;
    if (result.decision && !result.decision.continueToWorkflows) { result.stoppedPlan = true; break; }
  }
  const known = Object.values(results).map(result => result.usage).filter(Boolean);
  const sum = field => known.reduce((value, usage) => value + usage[field], 0);
  const usage = { requests: sum('requests'), reservedSpendMicroUsd: sum('reservedSpendMicroUsd'), meteredSpendMicroUsd: sum('meteredSpendMicroUsd'),
    spendUpperBoundMicroUsd: sum('spendUpperBoundMicroUsd'), complete: known.length === Object.keys(results).length };
  const delivered = evidence.filter(item => item.answer).map(item => ({ id: adjudicationId(planSha256, item.arm, item.caseId), ...item }));
  return { results, usage, replies,
    adjudicationKey: delivered.map(({ id, arm, caseId }) => ({ id, arm, caseId })).sort((left, right) => left.id < right.id ? -1 : 1),
    // The person who judges the answers is not told which build wrote them.
    adjudication: { answers: delivered.map(({ arm: _arm, ...item }) => item).sort((left, right) => left.id < right.id ? -1 : 1),
      withheld: evidence.filter(item => !item.answer).map(({ arm: _arm, ...item }) => item) } };
}

/** A rehearsal passes when every stage ran, every request fitted its limits and nothing unlabelled was approved. */
export function rehearsalProblems(results, stages) {
  const problems = stages.filter(name => results[name]?.status !== 'PASS').map(name => name + ':' + (results[name]?.code ?? 'NOT_RUN'));
  const reviewer = results.reviewer;
  if (reviewer?.score && (!reviewer.score.complete || reviewer.score.unsupported.approvedWithoutDeadline > 0 || !reviewer.decision.continueToWorkflows)) problems.push('reviewer:SCORE');
  for (const name of ['workflow', 'comparison']) {
    if (!results[name]?.observations) continue;
    if (results[name].observations.length !== SEMANTIC_LIVE_STAGES[name].cases) problems.push(name + ':CASES');
    for (const row of results[name].observations) {
      if (row.error || row.requests.some(request => request.outcome !== 'completed')) problems.push(name + ':' + row.caseId);
    }
  }
  // Only the two lanes of the candidate that establish their claims may deliver, and the review must have run at least once.
  const delivered = results.workflow?.observations;
  if (delivered && !(delivered.every(row => row.delivered && row.boundToEvidence && ['reviewed_prose', 'closed_procedure'].includes(row.lane))
    && delivered.some(row => row.lane === 'reviewed_prose'))) problems.push('workflow:DELIVERY');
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
    return await run();
  } finally { unlinkSync(lock); }
}

function markdown(receipt) {
  const { stages } = receipt;
  const score = stages.reviewer?.score;
  return ['# Gaming semantic evidence live plan', '', `Pull request #${receipt.pullRequest} at \`${receipt.candidate.commitSha}\`, compared with \`${receipt.baseline.commitSha}\`.`, '',
    `Scope **${receipt.scope}**. Result **${receipt.status}**${receipt.code ? ' (' + receipt.code + ')' : ''}.`, '',
    receipt.planSha256 ? `Plan SHA-256 \`${receipt.planSha256}\`.` : 'No plan digest is issued, because the rehearsal did not pass.', '',
    `Ceiling ${usd(receipt.limits.maxSpendMicroUsd)} and ${receipt.limits.maxRequests} requests. Reserved ${usd(receipt.usage.reservedSpendMicroUsd)} for ${receipt.usage.requests} requests, `
      + `metered ${usd(receipt.usage.meteredSpendMicroUsd)}${receipt.scope === 'PROVIDER_FREE_REHEARSAL' ? ' by simulated usage. Nothing was spent' : ''}.`, '',
    ...(score ? ['## Reviewer', '', `- Supported answers approved: ${score.supported.approved} of ${score.supported.items}.`,
      `- Unsupported answers approved: ${score.unsupported.approved} of ${score.unsupported.items}, at most ${score.unsupported.approvalUpperBound95} of such answers with 95% confidence.`,
      `- Usable within the time limit: ${score.usable} of ${score.items}.`,
      `- Acceptance rule met: ${stages.reviewer.decision.accepted ? 'yes' : 'no (' + stages.reviewer.decision.unmet.join(', ') + ')'}.`, ''] : []),
    ...(receipt.comparison ? ['## End to end', '', '| Case | Candidate | Main |', '| --- | --- | --- |',
      ...receipt.comparison.cases.map(row => `| ${row.caseId} | ${row.candidate} | ${row.baseline ?? 'not run'} |`), ''] : []),
    '## Still open', '', ...receipt.remaining.map(item => '- ' + item), ''].join('\n');
}

export async function runSemanticLiveValidation(args, dependencies = {}) {
  const { signal } = dependencies;
  const environment = dependencies.environment ?? process.env;
  requireValidation(environment.GITHUB_ACTIONS !== 'true', 'LIVE_VALIDATION_HOSTED_INVOCATION_INVALID');
  const paid = args.authorization !== undefined;
  const roots = { candidate: dependencies.candidateRoot ?? ROOT, baseline: realpathSync(args.baselineDirectory) };
  const verify = dependencies.verifyBuild ?? verifySemanticLiveBuild;
  const suite = readSemanticLiveSuite(ROOT);
  const builds = () => ({ candidate: verify(roots.candidate, args.commitSha), baseline: verify(roots.baseline, (dependencies.headOf ?? headOf)(roots.baseline)) });
  const { plan, planSha256 } = createSemanticLivePlan({ ...builds(), suiteDigest: suite.suiteDigest, benchmarkSha256: suite.benchmarkSha256, stages: args.stages });
  if (paid) requireValidation(args.authorization === planSha256 && args.maxSpendMicroUsd === plan.limits.maxSpendMicroUsd
    && args.maxRequests === plan.limits.maxRequests, 'LIVE_VALIDATION_AGGREGATE_AUTHORIZATION_REQUIRED');
  const claims = dependencies.claimDirectory ?? CLAIMS;
  if (paid) requireValidation(!existsSync(claimFile(claims, planSha256)), 'LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN');

  const directory = args.evidenceDirectory;
  if (!existsSync(directory)) mkdirSync(directory, { mode: 0o700 });
  assertSafeDirectory(directory);
  for (const root of Object.values(roots)) {
    const relative = path.relative(realpathSync(root), realpathSync(directory));
    requireValidation(relative.startsWith('..') || path.isAbsolute(relative), 'LIVE_VALIDATION_LOCAL_SCRATCH_INSIDE_SOURCE');
  }
  const name = paid ? 'semantic-evidence-live' : 'semantic-evidence-rehearsal';
  const file = suffix => path.join(directory, name + suffix);
  requireValidation(!existsSync(file('.json')) && !existsSync(file('.md')), 'LIVE_VALIDATION_REPORT_DESTINATION_OCCUPIED');

  const started = Date.now();
  const receipt = { version: 1, profile: SEMANTIC_LIVE_PROFILE, scope: paid ? 'LIVE_OPENAI' : 'PROVIDER_FREE_REHEARSAL', status: 'FAILED', pullRequest: SEMANTIC_LIVE_PR,
    planSha256: null, candidate: plan.candidate, baseline: plan.baseline, suiteDigest: plan.suiteDigest, benchmarkSha256: plan.benchmarkSha256,
    selectedStages: args.stages, limits: plan.limits, startedAt: new Date(started).toISOString(), currentHead: 'NOT_CHECKED', stages: {},
    usage: { requests: 0, reservedSpendMicroUsd: 0, meteredSpendMicroUsd: 0, spendUpperBoundMicroUsd: 0, complete: true } };
  const github = dependencies.github ?? (environment.GITHUB_TOKEN ? createLiveValidationGitHubApi({ token: environment.GITHUB_TOKEN }) : publicGitHub());
  const assertCurrentHead = async requestSignal => {
    receipt.currentHead = 'MOVED';
    const observed = await inspectUniversalPr(github, { prNumber: SEMANTIC_LIVE_PR, commitSha: args.commitSha }, { includeFiles: false, signal: requestSignal });
    requireValidation(observed.baseSha === plan.baseline.commitSha, 'LIVE_VALIDATION_PR_BASE_MOVED');
    receipt.currentHead = 'CURRENT';
  };
  const startStage = dependencies.startStage ?? startSemanticLiveStage;
  const scratchRoot = realpathSync(dependencies.tempDirectory ?? tmpdir());
  const run = options => runStages({ plan, planSha256, stages: args.stages, roots, signal, startStage, scratchRoot, ...options });
  let credential;
  let outcome;
  try {
    if (paid) {
      await assertCurrentHead(signal);
      // The approval is for this build. Prove the whole path again before a credential is read.
      const rehearsal = await run({ paid: false });
      const problems = rehearsalProblems(rehearsal.results, args.stages);
      requireValidation(!problems.length, 'LIVE_VALIDATION_REHEARSAL_FAILED');
      credential = await (dependencies.readCredential ?? readLiveValidationCredential)({ signal, maximumBytes: 512, allowTrailingNewline: true });
      requireValidation(JSON.stringify(builds()) === JSON.stringify({ candidate: plan.candidate, baseline: plan.baseline }), 'LIVE_VALIDATION_ARTIFACT_DIGEST_MISMATCH');
      receipt.planSha256 = planSha256;
      outcome = await withClaim(claims, planSha256, () => run({ paid: true, credential: credential.toString('latin1'), assertCurrentHead }));
    } else outcome = await run({ paid: false });
    const { results, usage, replies, adjudicationKey, adjudication } = outcome;
    Object.assign(receipt, { stages: results, usage });
    requireValidation(usage.reservedSpendMicroUsd <= plan.limits.maxSpendMicroUsd && usage.requests <= plan.limits.maxRequests, 'LIVE_VALIDATION_USAGE_LIMIT_FAILED');
    if (Object.keys(replies).length) {
      const text = JSON.stringify({ planSha256, scope: receipt.scope, replies }, null, 1) + '\n';
      writeFileSync(file('-reviewer-replies.json'), text, { flag: 'wx', mode: 0o600 });
      receipt.reviewerRepliesSha256 = sha256(text);
    }
    if (results.workflow?.observations) receipt.comparison = compareWorkflowStages(results.workflow.observations, results.comparison?.observations ?? []);
    if (paid && (adjudication.answers.length || adjudication.withheld.length)) {
      receipt.adjudicationKey = adjudicationKey;
      receipt.privateEvidence = (dependencies.retainEvidence ?? retainPrivateEvidence)(directory, { caseId: SEMANTIC_LIVE_PROFILE, planSha256, ...adjudication }, true);
    }
    if (paid) {
      const finished = args.stages.every(stage => results[stage]?.status === 'PASS') && usage.complete;
      const kept = !receipt.privateEvidence || receipt.privateEvidence.status === 'RETAINED';
      Object.assign(receipt, finished && kept ? { status: 'COMPLETE' } : { code: !kept ? 'LIVE_VALIDATION_LOCAL_PROTECTED_EVIDENCE_FAILED'
        : results.reviewer?.stoppedPlan ? 'LIVE_VALIDATION_REVIEWER_STAGE_STOPPED_PLAN' : Object.values(results).find(result => result.code)?.code ?? 'LIVE_VALIDATION_SEMANTIC_EVIDENCE_FAILED' });
    } else {
      const problems = rehearsalProblems(results, args.stages);
      // Only a rehearsal that passed issues the digest an approval names.
      Object.assign(receipt, problems.length ? { code: 'LIVE_VALIDATION_REHEARSAL_FAILED', problems } : { status: 'PASS', planSha256 });
    }
  } catch (error) { receipt.code = signal?.aborted ? 'LIVE_VALIDATION_CANCELLED' : errorCode(error); }
  finally { if (Buffer.isBuffer(credential)) credential.fill(0); }
  receipt.elapsedMs = Date.now() - started;
  receipt.remaining = paid ? ['A person has to judge every delivered answer from the private evidence. The counts here do not say whether an answer is true.',
    'A person has to check a sample of the benchmark labels, which an AI wrote.', 'Delivery through an installed plugin and in production needs separate evidence.']
    : ['No live model has been measured. The simulated models follow the labels or copy the page.', 'A paid run needs a separate approval of the exact plan digest and both ceilings.'];
  const text = JSON.stringify(receipt, null, 2) + '\n';
  requireValidation(!/sk-[A-Za-z0-9_-]{20}/u.test(text), 'LIVE_VALIDATION_EVIDENCE_SECRET_REJECTED');
  writeFileSync(file('.json'), text, { flag: 'wx', mode: 0o600 });
  writeFileSync(file('.md'), markdown(receipt), { flag: 'wx', mode: 0o600 });
  return { receipt, receiptFile: file('.json'), receiptSha256: sha256(text) };
}

if (process.argv[1] && path.resolve(process.argv[1]) === FILE) {
  const abort = new AbortController();
  if (process.argv[2] === CHILD && typeof process.send === 'function') {
    process.once('disconnect', () => abort.abort());
    process.once('message', async config => {
      process.on('message', message => { if (message?.stop === true) abort.abort(); });
      let result;
      try { result = await stageMain(config, abort.signal); }
      catch (error) { result = { status: 'FAILED', code: errorCode(error), usage: null }; }
      if (process.connected) await new Promise(resolve => process.send({ result }, resolve));
      process.exit(0);
    });
  } else {
    for (const name of ['SIGINT', 'SIGTERM']) process.once(name, () => abort.abort());
    try {
      const args = parseSemanticLiveArguments(process.argv.slice(2));
      if (args.verdicts) {
        console.log(JSON.stringify(applyAdjudication(JSON.parse(readFileSync(args.receipt, 'utf8')), JSON.parse(readFileSync(args.verdicts, 'utf8'))), null, 2));
      } else {
        const { receipt, receiptFile, receiptSha256 } = await runSemanticLiveValidation(args, { signal: abort.signal });
        console.log(JSON.stringify({ status: receipt.status, ...(receipt.code ? { code: receipt.code } : {}), ...(receipt.problems ? { problems: receipt.problems } : {}),
          planSha256: receipt.planSha256, limits: receipt.limits, usage: receipt.usage, receiptFile, receiptSha256 }, null, 2));
        if (!['PASS', 'COMPLETE'].includes(receipt.status)) process.exitCode = 1;
      }
    } catch (error) {
      console.error(JSON.stringify({ status: 'BLOCKED', code: errorCode(error) }));
      process.exitCode = 1;
    }
  }
}
