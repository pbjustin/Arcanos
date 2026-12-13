import { createHash } from 'node:crypto';

export const DEFAULT_CI_MAINTENANCE_POLICY = Object.freeze({
  baselineSampleLimit: 30,
  minimumBaselineSamples: 8,
  recentSampleLimit: 5,
  minimumRecentSamples: 5,
  monitorIncreasePercent: 10,
  warningIncreasePercent: 25,
  criticalIncreasePercent: 50,
  minimumWarningIncreaseSeconds: 120,
  significanceLevel: 0.05
});

const MEASUREMENT_LIMITS = [
  'Completion uses workflow creation through the latest timed job completion. GitHub does not expose an authoritative workflow completion timestamp in this dataset.',
  'Run activation and first-job waits include GitHub orchestration. Job creation-to-start includes dependencies and eligibility waits. These intervals cannot isolate runner congestion.',
  'When wait measurements are missing or observed waits grow materially, high-severity alerts require proportional, significant execution growth in the same uniquely identified terminal job. Tied finish times and duplicate job names withhold terminal timing evidence.',
  'Runner consumption sums observed job wall durations, including parallel work. GitHub billing and dependency attribution require separate evidence.',
  'The terminal-job and preceding-finish observations show timing order. REST job metadata does not expose the dependency graph, so it cannot establish the full critical path.',
  'Cache hit and miss counts require explicit evidence. Restore and installation step names and durations can identify work to investigate but cannot establish cache outcomes.',
  'Step category totals use recognizable labels. They omit categories absent from those labels and can sum concurrent work.',
  'Matching operation labels indicate review candidates. Commands, test sets, checkout modes, and validation independence require source inspection.',
  'Comparisons isolate the workflow definition at the GitHub-reported head, event, ref scope, observed job and runner-label profile, and available cache evidence. PR merge trees, transitive scripts, runner images, and test volume can still differ.',
  'Incomplete listing or rate limiting withholds regression classifications across the report. Unavailable detail for a selected run withholds classification in its workflow, event, and ref scope.',
  'Reruns, incomplete job observations, and unresolved configuration cannot establish a first-attempt performance baseline. External checks and merge eligibility are outside workflow job metadata.'
];

const CONCLUSIONS = new Set([
  'success', 'failure', 'cancelled', 'skipped', 'timed_out', 'action_required',
  'neutral', 'stale', 'startup_failure'
]);
const FAILURE_CONCLUSIONS = new Set(['failure', 'timed_out', 'startup_failure']);
const STEP_TIMING_KEYS = [
  'dependencyInstallSeconds', 'testSeconds', 'dockerBuildSeconds', 'artifactTransferSeconds',
  'cacheStepSeconds', 'pythonSetupSeconds', 'compileSeconds', 'securitySeconds', 'runnerSetupSeconds'
];
const TIMING_KEYS = [
  'completionSeconds', 'activationLagSeconds', 'firstJobWaitSeconds',
  'activeWindowSeconds', 'runnerSeconds', 'jobCreationToStartSeconds', 'longestJobCreationToStartSeconds',
  'terminalJobSeconds',
  ...STEP_TIMING_KEYS
];

function selectPolicy(overrides) {
  const policy = Object.fromEntries(Object.entries(DEFAULT_CI_MAINTENANCE_POLICY)
    .map(([name, fallback]) => [name, overrides?.[name] ?? fallback]));
  const sampleLimits = [policy.minimumBaselineSamples, policy.baselineSampleLimit,
    policy.minimumRecentSamples, policy.recentSampleLimit];
  const thresholds = [policy.monitorIncreasePercent, policy.warningIncreasePercent,
    policy.criticalIncreasePercent, policy.minimumWarningIncreaseSeconds];
  if (!sampleLimits.every((value) => Number.isInteger(value) && value >= 2)
    || policy.minimumBaselineSamples > policy.baselineSampleLimit || policy.baselineSampleLimit > 60
    || policy.minimumRecentSamples > policy.recentSampleLimit || policy.recentSampleLimit > 10
    || !thresholds.every((value) => Number.isFinite(value) && value > 0)
    || policy.monitorIncreasePercent >= policy.warningIncreasePercent
    || policy.warningIncreasePercent >= policy.criticalIncreasePercent
    || !Number.isFinite(policy.significanceLevel) || !(policy.significanceLevel > 0 && policy.significanceLevel <= 0.1)) {
    throw new Error('Invalid CI maintenance monitoring policy');
  }
  return policy;
}

function distribution(samples) {
  const sorted = samples.filter(Number.isFinite).sort((a, b) => a - b);
  if (sorted.length === 0) return { count: 0, median: null, p95: null };
  const middle = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
  const p95 = sorted[Math.ceil(sorted.length * 0.95) - 1];
  return { count: sorted.length, median, p95 };
}

// Exact one-sided rank permutation test. Doubled ranks retain ties as integers.
function oneSidedRankProbability(baseline, recent) {
  const samples = [
    ...baseline.map((value) => ({ value, current: false })),
    ...recent.map((value) => ({ value, current: true }))
  ].sort((a, b) => a.value - b.value);
  let observedRank = 0;
  const rankCounts = Array.from({ length: recent.length + 1 }, () => new Map());
  rankCounts[0].set(0, 1);
  for (let first = 0; first < samples.length;) {
    let end = first + 1;
    while (end < samples.length && samples[end].value === samples[first].value) end++;
    const rank = first + end + 1;
    for (const sample of samples.slice(first, end)) {
      if (sample.current) observedRank += rank;
      for (let count = recent.length; count > 0; count--) {
        for (const [subtotal, permutations] of rankCounts[count - 1]) {
          const total = subtotal + rank;
          const counts = rankCounts[count];
          counts.set(total, (counts.get(total) ?? 0) + permutations);
        }
      }
    }
    first = end;
  }
  let atLeastObserved = 0;
  let permutations = 0;
  for (const [score, count] of rankCounts[recent.length]) {
    permutations += count;
    if (score >= observedRank) atLeastObserved += count;
  }
  return atLeastObserved / permutations;
}

function largestMatchedWaitChange(baseline, recent, enough) {
  const collect = (samples) => groupBy(samples.flatMap((sample) =>
    [...groupBy(sample.jobs ?? [], (job) => job.name)].flatMap(([name, jobs]) => {
      const [job] = jobs;
      return jobs.length === 1 && name && !['[unnamed]', '[redacted label]'].includes(name)
        && Number.isFinite(job.waitSeconds) ? [job] : [];
    })), (job) => job.name);
  const baselineJobs = collect(baseline);
  const recentJobs = collect(recent);
  let largest = null;
  for (const [name, older] of baselineJobs) {
    const newer = recentJobs.get(name) ?? [];
    if (!enough(older, newer)) continue;
    const deltaSeconds = distribution(newer.map((job) => job.waitSeconds)).median
      - distribution(older.map((job) => job.waitSeconds)).median;
    if (!largest || deltaSeconds > largest.deltaSeconds) largest = { name, deltaSeconds };
  }
  return largest;
}

function classify(baseline, recent, policy) {
  const durations = (samples, key) => samples.map((sample) => sample[key]).filter(Number.isFinite);
  const enough = (older, newer) => older.length >= policy.minimumBaselineSamples
    && newer.length >= policy.minimumRecentSamples;
  const baselineSeconds = durations(baseline, 'completionSeconds');
  const recentSeconds = durations(recent, 'completionSeconds');
  const median = distribution(baselineSeconds).median;
  if (!enough(baselineSeconds, recentSeconds) || !median) {
    return { classification: 'INSUFFICIENT_BASELINE', reason: 'COMPARABLE_TIMINGS_REQUIRED' };
  }

  const deltaSeconds = distribution(recentSeconds).median - median;
  const deltaPercent = 100 * deltaSeconds / median;
  const completionP = oneSidedRankProbability(baselineSeconds, recentSeconds);
  const evidence = { deltaSeconds, deltaPercent, completionP };
  if (deltaPercent < policy.monitorIncreasePercent) {
    return { classification: 'NORMAL', reason: 'BELOW_PERCENT_THRESHOLD', ...evidence };
  }
  if (completionP > policy.significanceLevel) {
    return { classification: 'NORMAL', reason: 'INCREASE_NOT_REPRODUCED_ACROSS_SAMPLES', ...evidence };
  }
  if (deltaPercent < policy.warningIncreasePercent || deltaSeconds < policy.minimumWarningIncreaseSeconds) {
    return { classification: 'MONITOR', reason: 'BELOW_WARNING_THRESHOLD', ...evidence };
  }

  const baselineActive = durations(baseline, 'activeWindowSeconds');
  const recentActive = durations(recent, 'activeWindowSeconds');
  const waitChange = (key) => {
    const baselineWaits = durations(baseline, key);
    const recentWaits = durations(recent, key);
    return enough(baselineWaits, recentWaits)
      ? distribution(recentWaits).median - distribution(baselineWaits).median : null;
  };
  const jobWaitDelta = waitChange('jobCreationToStartSeconds');
  const longestJobWaitDelta = waitChange('longestJobCreationToStartSeconds');
  const activeP = enough(baselineActive, recentActive)
    ? oneSidedRankProbability(baselineActive, recentActive) : null;
  const activeDelta = activeP === null ? null
    : distribution(recentActive).median - distribution(baselineActive).median;
  const matchedWaitChange = largestMatchedWaitChange(baseline, recent, enough);
  const waitChanges = [jobWaitDelta, longestJobWaitDelta, matchedWaitChange?.deltaSeconds].filter(Number.isFinite);
  const comparisonSamples = [...baseline, ...recent];
  const missingJobWaitCount = comparisonSamples.reduce((count, sample) => count + (sample.jobs ?? [])
    .filter((job) => Number.isFinite(job.seconds) && !Number.isFinite(job.waitSeconds)).length, 0);
  const waitAttributionUncertain = missingJobWaitCount > 0 || waitChanges.length === 0
    || Math.max(...waitChanges) >= deltaSeconds / 2;
  const terminalName = baseline[0]?.terminalJob;
  const terminalJobName = terminalName && comparisonSamples.every((sample) =>
    sample.terminalJob === terminalName && Number.isFinite(sample.terminalJobSeconds)) ? terminalName : null;
  const baselineTerminal = durations(baseline, 'terminalJobSeconds');
  const recentTerminal = durations(recent, 'terminalJobSeconds');
  const terminalJobDelta = terminalJobName && enough(baselineTerminal, recentTerminal)
    ? distribution(recentTerminal).median - distribution(baselineTerminal).median : null;
  const terminalJobP = waitAttributionUncertain && terminalJobDelta !== null && terminalJobDelta >= deltaSeconds / 2
    ? oneSidedRankProbability(baselineTerminal, recentTerminal) : null;
  const waitsLackExecutionCorroboration = waitAttributionUncertain
    && (terminalJobP === null || terminalJobP > policy.significanceLevel);
  const details = { ...evidence, activeP, activeDeltaSeconds: activeDelta,
    jobWaitDeltaSeconds: jobWaitDelta, longestJobWaitDeltaSeconds: longestJobWaitDelta,
    matchedJobWaitName: matchedWaitChange?.name ?? null, matchedJobWaitDeltaSeconds: matchedWaitChange?.deltaSeconds ?? null,
    missingJobWaitCount, terminalJobName, terminalJobDeltaSeconds: terminalJobDelta, terminalJobP };
  if (activeP === null || activeP > policy.significanceLevel
    || activeDelta < deltaSeconds / 2 || waitsLackExecutionCorroboration) {
    return { classification: 'MONITOR', reason: 'EXECUTION_INCREASE_UNCORROBORATED_OR_WAIT_DOMINATED', ...details };
  }

  const classification = deltaPercent > policy.criticalIncreasePercent ? 'CRITICAL' : 'WARNING';
  return { classification, reason: 'REPEATED_COMPLETION_AND_ACTIVE_WINDOW_INCREASE', ...details };
}

export function classifyCiRegression({ baseline, recent }, overrides) {
  const policy = selectPolicy(overrides);
  return classify(baseline.slice(0, policy.baselineSampleLimit), recent.slice(0, policy.recentSampleLimit), policy);
}

function safeLabel(value) {
  if (typeof value !== 'string' || value.length > 140
    || /[\p{Cc}\p{Cf}]/u.test(value)
    || /(?:https?:|\bwww\.|bearer\s|(?:token|key|password|secret)\s*[=:]|gh[pousr]_|github_pat_|sk-[a-z0-9_-]{12,}|\b[a-z0-9_]{32,}\b|\w@\w)/iu.test(value)) {
    return '[redacted label]';
  }
  return value.trim() || '[unnamed]';
}

function operationKind(name) {
  const value = name.toLowerCase();
  if (/\b(?:upload|download)\b.*\b(?:artifact|provenance|evidence|result|receipt|coverage)/.test(value)
    || /actions\/(?:upload|download)-artifact/.test(value)) return 'artifactTransferSeconds';
  if (/\b(?:security|gitleaks|audit|license|secret scan)\b/.test(value)) return 'securitySeconds';
  if (/\b(?:install|restore)\b.*\b(?:dependenc|requirements|packages|npm|pip)|^install$/.test(value)) {
    return 'dependencyInstallSeconds';
  }
  if (/\b(?:setup|set up)\b.*\bpython\b|setup-python/.test(value)) return 'pythonSetupSeconds';
  if (/\b(?:docker|image)\b/.test(value) && /\b(?:build|buildx)\b/.test(value)) return 'dockerBuildSeconds';
  if (/\bcache\b/.test(value)) return 'cacheStepSeconds';
  if (/\b(?:test|tests|pytest|jest|e2e|regressions)\b/.test(value)) return 'testSeconds';
  if (/\b(?:type check|type-check|build project|compiled runtime fixtures|compile|compilation)\b/.test(value)) {
    return 'compileSeconds';
  }
  if (/^set up job$|^complete job$|^initialize containers$/.test(value)) return 'runnerSetupSeconds';
  return null;
}

function observedTime(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) return null;
  const milliseconds = Date.parse(value);
  return Number.isFinite(milliseconds) ? milliseconds : null;
}

function seconds(start, end) {
  return start !== null && end !== null && end >= start ? (end - start) / 1000 : null;
}

const validSha = (value) => typeof value === 'string' && /^[a-f\d]{40}$/.test(value) ? value : null;
const knownConclusion = (value) => CONCLUSIONS.has(value) ? value : 'unknown';
const digest = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const isCount = (value) => Number.isSafeInteger(value) && value >= 0;
const optionalSum = (values) => values.length ? values.reduce((sum, value) => sum + value, 0) : null;

function observedJob(job) {
  const start = observedTime(job?.started_at);
  const end = observedTime(job?.completed_at);
  const conclusion = knownConclusion(job?.conclusion);
  const labels = (Array.isArray(job?.labels) ? job.labels : [])
    .filter((label) => typeof label === 'string').map((label) => label.toLowerCase()).sort();
  const runnerClasses = labels.filter((label) => /^(?:ubuntu|windows|macos)-(?:latest|[0-9.]+)(?:-[a-z0-9]{1,10})?$|^(?:linux|windows|macos|arm64|x64|self-hosted)$/.test(label));
  const steps = (Array.isArray(job?.steps) ? job.steps : []).filter((step) => step?.conclusion !== 'skipped')
    .map((step) => {
      const name = safeLabel(step?.name);
      return { name, kind: operationKind(name),
        seconds: seconds(observedTime(step?.started_at), observedTime(step?.completed_at)) };
    }).filter((step) => step.seconds !== null);
  return { name: safeLabel(job?.name), conclusion, start, end, runnerClasses, profileLabels: digest(labels),
    seconds: conclusion === 'skipped' ? null : seconds(start, end),
    waitSeconds: conclusion === 'skipped' ? null : seconds(observedTime(job?.created_at), start), steps };
}

function observedRun(run) {
  const workflow = typeof run?.path === 'string' ? run.path.split('@', 1)[0] : '';
  const event = typeof run?.event === 'string' && /^[a-z_]{1,40}$/.test(run.event) ? run.event : 'unknown';
  const refScope = ['pull-request', 'default-branch', 'other-branch'].includes(run?.refScope)
    ? run.refScope : 'unknown';
  const detailStatus = ['complete', 'unavailable', 'not-selected'].includes(run?.detailStatus)
    ? run.detailStatus : null;
  const attempt = isCount(run?.run_attempt) && run.run_attempt > 0 ? run.run_attempt : null;
  const created = observedTime(run?.created_at);
  if (!/^\.github\/workflows\/[a-zA-Z0-9][\w.-]{0,100}\.ya?ml$/.test(workflow)
    || !isCount(run?.id) || run.id === 0 || created === null) return null;

  const workflowConfigSha = validSha(run.workflowConfigSha);
  const jobs = Array.isArray(run.jobs) ? run.jobs.map(observedJob) : [];
  const timedJobs = jobs.filter((job) => job.seconds !== null);
  const terminal = timedJobs.reduce((latest, job) => !latest || job.end > latest.end ? job : latest, null);
  const uniqueTerminal = terminal && !['[unnamed]', '[redacted label]'].includes(terminal.name)
    && timedJobs.every((job) => job === terminal || job.end !== terminal.end)
    && jobs.every((job) => job === terminal || job.name !== terminal.name);
  const firstJobStart = timedJobs.length ? Math.min(...timedJobs.map((job) => job.start)) : null;
  const preceding = timedJobs.filter((job) => job !== terminal && job.end <= terminal?.start)
    .reduce((latest, job) => !latest || job.end > latest.end ? job : latest, null);
  const started = observedTime(run.run_started_at);
  const cacheEvidence = run.cacheEvidence;
  const cache = isCount(cacheEvidence?.hits) && isCount(cacheEvidence?.misses)
    && cacheEvidence.hits + cacheEvidence.misses > 0
    ? { hits: cacheEvidence.hits, misses: cacheEvidence.misses } : null;
  const cacheClass = !cache ? 'unobserved' : cache.hits && cache.misses ? 'mixed'
    : cache.hits ? 'hit_only' : 'miss_only';
  const profileJobs = jobs.map((job) => JSON.stringify([job.name, job.profileLabels,
    job.conclusion === 'skipped'])).sort();
  const profile = digest([workflow, event, refScope, attempt, workflowConfigSha, cacheClass, profileJobs]);
  const complete = run.status === 'completed' && jobs.length > 0 && terminal
    && jobs.every((job) => job.conclusion !== 'unknown' && (job.seconds !== null || job.conclusion === 'skipped'));
  const steps = timedJobs.flatMap((job) => job.steps);
  const waits = timedJobs.map((job) => job.waitSeconds).filter(Number.isFinite);
  const timings = Object.fromEntries(STEP_TIMING_KEYS.map((key) => [key,
    optionalSum(steps.filter((step) => step.kind === key).map((step) => step.seconds))]));

  return { runId: run.id, headSha: validSha(run.head_sha), workflow, workflowConfigSha, event, refScope, attempt,
    createdAt: new Date(created).toISOString(), conclusion: knownConclusion(run.conclusion), profile, detailStatus,
    runnerClasses: [...new Set(jobs.flatMap((job) => job.runnerClasses))].sort(), cacheClass, cache,
    timingComplete: Boolean(complete), completionSeconds: complete && attempt === 1 ? seconds(created, terminal.end) : null,
    activationLagSeconds: attempt === 1 ? seconds(created, started) : null,
    firstJobWaitSeconds: attempt === 1 ? seconds(started, firstJobStart) : null,
    activeWindowSeconds: complete ? seconds(firstJobStart, terminal.end) : null,
    runnerSeconds: optionalSum(timedJobs.map((job) => job.seconds)),
    jobCreationToStartSeconds: distribution(waits).median,
    longestJobCreationToStartSeconds: waits.length ? Math.max(...waits) : null,
    ...timings,
    terminalJob: terminal?.name ?? null, terminalJobSeconds: uniqueTerminal ? terminal.seconds : null,
    precedingJob: preceding?.name ?? null,
    precedingFinishGapSeconds: terminal && preceding ? seconds(preceding.end, terminal.start) : null,
    jobs: jobs.map((job) => ({ name: job.name, runnerClasses: job.runnerClasses,
      conclusion: job.conclusion, seconds: job.seconds, waitSeconds: job.waitSeconds, steps: job.steps })) };
}

function groupBy(items, key) {
  const groups = new Map();
  for (const item of items) {
    const value = key(item);
    if (!groups.has(value)) groups.set(value, []);
    groups.get(value).push(item);
  }
  return groups;
}

function summarizeSamples(samples) {
  return Object.fromEntries(TIMING_KEYS.map((key) => [key, distribution(samples.map((sample) => sample[key]))]));
}

function slowest(items, key, limit) {
  return [...groupBy(items.filter((item) => item.seconds !== null), key)].map(([label, rows]) => ({
    label, ...distribution(rows.map((row) => row.seconds))
  })).sort((a, b) => b.median - a.median || a.label.localeCompare(b.label)).slice(0, limit);
}

function weeklyTrend(samples) {
  const weeks = groupBy(samples, ({ createdAt }) => {
    const monday = new Date(createdAt.slice(0, 10));
    monday.setUTCDate(monday.getUTCDate() - (monday.getUTCDay() + 6) % 7);
    return monday.toISOString().slice(0, 10);
  });
  return [...weeks].map(([weekOfUtc, rows]) => ({ weekOfUtc,
    completionSeconds: distribution(rows.map((row) => row.completionSeconds)),
    runnerSeconds: distribution(rows.map((row) => row.runnerSeconds)) }));
}

function analyzeProfile(samples, policy, isCurrent, collectionComplete) {
  const [first] = samples;
  const comparable = samples.filter((sample) => sample.timingComplete && sample.conclusion === 'success'
    && sample.attempt === 1 && sample.workflowConfigSha && sample.headSha && sample.completionSeconds !== null
    && sample.refScope !== 'unknown'
    && sample.jobs.every((job) => job.name !== '[redacted label]'));
  const recent = comparable.slice(0, policy.recentSampleLimit);
  const baseline = comparable.slice(policy.recentSampleLimit, policy.recentSampleLimit + policy.baselineSampleLimit);
  const observed = recent.length ? recent : samples.slice(0, policy.recentSampleLimit);
  const jobs = observed.flatMap((sample) => sample.jobs);
  const steps = jobs.flatMap((job) => job.steps.map((step) => ({ ...step, job: job.name })));
  const baselineJobs = baseline.flatMap((sample) => sample.jobs);
  const terminalWindows = [...groupBy(observed.filter((sample) => sample.terminalJob), (sample) => sample.terminalJob)]
    .map(([job, rows]) => ({ job, count: rows.length,
      precedingTimedFinishes: [...new Set(rows.map((row) => row.precedingJob).filter(Boolean))].sort(),
      precedingFinishGapSeconds: distribution(rows.map((row) => row.precedingFinishGapSeconds)) }));
  const cacheSamples = observed.map((sample) => sample.cache).filter(Boolean);
  const cacheHits = cacheSamples.reduce((total, sample) => total + sample.hits, 0);
  const cacheMisses = cacheSamples.reduce((total, sample) => total + sample.misses, 0);
  const cache = cacheSamples.length ? { samples: cacheSamples.length, hits: cacheHits, misses: cacheMisses,
    hitRate: cacheHits / (cacheHits + cacheMisses) } : null;
  const source = (sample) => ({ runId: sample.runId, headSha: sample.headSha, attempt: sample.attempt });
  const regression = collectionComplete ? classify(baseline, recent, policy)
    : { classification: 'INSUFFICIENT_BASELINE', reason: 'PARTIAL_METADATA_COLLECTION' };
  return { profile: first.profile, workflow: first.workflow, event: first.event, refScope: first.refScope,
    attempt: first.attempt,
    workflowConfigSha: first.workflowConfigSha, runnerClasses: first.runnerClasses, cacheClass: first.cacheClass,
    isCurrent, baseline: summarizeSamples(baseline), recent: summarizeSamples(recent),
    observed: summarizeSamples(observed), baselineSources: baseline.map(source), recentSources: recent.map(source),
    observedSources: observed.map(source), regression, cache, weeklyTrend: weeklyTrend(comparable),
    jobs: slowest(jobs, (job) => job.name, Number.POSITIVE_INFINITY),
    baselineJobs: slowest(baselineJobs, (job) => job.name, Number.POSITIVE_INFINITY),
    slowestSteps: slowest(steps, (step) => `${step.job} / ${step.name}`, 10), terminalWindows };
}

function workflowHealth(samples) {
  const runs = new Map();
  for (const sample of samples) if (!runs.has(sample.runId)) runs.set(sample.runId, sample);
  const latestAttempts = [...runs.values()];
  const firstAttempts = samples.filter((sample) => sample.attempt === 1);
  const failedJobs = samples.flatMap((sample) => sample.jobs
    .filter((job) => FAILURE_CONCLUSIONS.has(job.conclusion)).map((job) => ({ job: job.name, runId: sample.runId })));
  const recurringFailures = [...groupBy(failedJobs, (row) => row.job)].map(([job, rows]) => ({
    job, sourceRunIds: [...new Set(rows.map((row) => row.runId))]
  })).filter((row) => row.sourceRunIds.length >= 3)
    .sort((a, b) => b.sourceRunIds.length - a.sourceRunIds.length);
  const profiles = firstAttempts.filter((sample) => sample.timingComplete && sample.workflowConfigSha
    && sample.conclusion === 'success');
  const latestLayout = profiles[0];
  const changedLayouts = latestLayout ? [...groupBy(profiles, (sample) => sample.profile).values()]
    .map(([sample]) => ({ profile: sample.profile, workflowConfigSha: sample.workflowConfigSha,
      sourceRunId: sample.runId, cacheClass: sample.cacheClass, runnerClasses: sample.runnerClasses })) : [];
  const firstAttemptFailures = firstAttempts.filter((sample) => FAILURE_CONCLUSIONS.has(sample.conclusion)).length;
  const latestFailures = latestAttempts.filter((sample) => FAILURE_CONCLUSIONS.has(sample.conclusion)).length;
  const rerunCount = latestAttempts.filter((sample) => sample.attempt > 1).length;
  const rerunAttempts = latestAttempts.reduce((total, sample) => total + Math.max(0, sample.attempt - 1), 0);
  const repeatedRerunRuns = latestAttempts.filter((sample) => sample.attempt >= 3).length;
  return { workflow: samples[0].workflow, event: samples[0].event, refScope: samples[0].refScope,
    observedRuns: latestAttempts.length,
    observedFirstAttempts: firstAttempts.length, firstAttemptFailures, latestFailures, rerunCount, rerunAttempts,
    repeatedRerunRuns,
    rerunRate: rerunCount / latestAttempts.length,
    cancelledRuns: latestAttempts.filter((sample) => sample.conclusion === 'cancelled').length,
    recurringFailures, changedLayouts };
}

function repeatedOperations(samples) {
  const operations = samples.flatMap((sample) => sample.jobs.flatMap((job) => job.steps
    .filter((step) => step.kind && step.name !== '[redacted label]')
    .map((step) => ({ workflow: sample.workflow, event: sample.event, refScope: sample.refScope, job: job.name, ...step }))));
  return [...groupBy(operations, (operation) => JSON.stringify([operation.kind, operation.name]))]
    .map(([, rows]) => ({ name: rows[0].name, kind: rows[0].kind,
      locations: [...groupBy(rows, (row) => JSON.stringify([row.workflow, row.event, row.refScope, row.job])).values()]
        .map(([row, ...others]) => ({ workflow: row.workflow, event: row.event, refScope: row.refScope, job: row.job,
          ...distribution([row, ...others].map((entry) => entry.seconds)) })) }))
    .map((row) => ({ ...row, locations: row.locations.filter((location) => location.count >= 2 && location.median > 0) }))
    .filter((row) => new Set(row.locations.map((location) => `${location.workflow}/${location.job}`)).size > 1)
    .sort((a, b) => b.locations.reduce((total, location) => total + location.median, 0)
      - a.locations.reduce((total, location) => total + location.median, 0)).slice(0, 12);
}

function sanitizeCollection(collection, observedAttempts) {
  const errors = (Array.isArray(collection?.errors) ? collection.errors : []).map((error) => ({
    stage: typeof error?.stage === 'string' && /^[a-z][a-z-]{0,39}$/.test(error.stage) ? error.stage : 'unknown',
    status: Number.isInteger(error?.status) && error.status >= 400 && error.status <= 599 ? error.status : null
  }));
  const requestedStatus = typeof collection?.status === 'string' ? collection.status.toLowerCase() : null;
  const status = ['partial', 'unavailable'].includes(requestedStatus) ? requestedStatus
    : errors.length ? (observedAttempts ? 'partial' : 'unavailable') : 'complete';
  const counts = Object.fromEntries(['workflowLimit', 'runLimitPerWorkflow', 'runsDiscovered',
    'runsEnriched', 'maxRunPages', 'lookbackDays', 'detailLimit']
    .filter((key) => isCount(collection?.[key])).map((key) => [key, collection[key]]));
  const listingComplete = typeof collection?.listingComplete === 'boolean' ? collection.listingComplete : null;
  const rateLimited = collection?.rateLimited === true;
  return { status, observedAttempts, ...counts, listingComplete, rateLimited,
    paginationLimited: collection?.paginationLimited === true,
    errors: [...groupBy(errors, (error) => JSON.stringify(error)).values()]
      .map(([error, ...others]) => ({ ...error, count: others.length + 1 })) };
}

export function analyzeCiPerformance({ repository, generatedAt, runs = [], collection, policy: overrides }) {
  const policy = selectPolicy(overrides);
  const attempts = new Map();
  for (const run of runs) {
    const sample = observedRun(run);
    if (!sample || sample.workflow === '.github/workflows/ci-maintenance.yml') continue;
    const key = `${sample.runId}/${sample.attempt}`;
    if (!attempts.has(key) || sample.timingComplete) attempts.set(key, sample);
  }
  const measurements = [...attempts.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)
    || b.runId - a.runId || b.attempt - a.attempt);
  const coverage = sanitizeCollection(collection, measurements.length);
  const listingUsable = !coverage.rateLimited && coverage.listingComplete !== false
    && (coverage.status === 'complete' || (coverage.status === 'partial' && coverage.listingComplete === true));
  const lanes = [...groupBy(measurements, (sample) => `${sample.workflow}/${sample.event}/${sample.refScope}`).values()];
  const profiles = lanes.flatMap((samples) => {
    const current = samples.find((sample) => sample.attempt === 1 && sample.conclusion === 'success') ?? samples[0];
    const laneUsable = listingUsable && !samples.some((sample) => sample.detailStatus === 'unavailable');
    return [...groupBy(samples, (sample) => sample.profile).values()].map((rows) =>
      analyzeProfile(rows, policy, rows[0].profile === current.profile, laneUsable));
  });
  const workflowSummaries = lanes.map(workflowHealth);
  const currentComparable = new Set(profiles.filter((profile) => profile.isCurrent)
    .flatMap((profile) => profile.recentSources.map((source) => source.runId)));
  const potentialRepeatedOperations = repeatedOperations(measurements.filter((sample) =>
    sample.attempt === 1 && currentComparable.has(sample.runId)));
  const recommendations = [];
  for (const profile of profiles.filter((entry) => entry.isCurrent)) {
    const { classification } = profile.regression;
    if (classification === 'CRITICAL' || classification === 'WARNING') {
      recommendations.push({ priority: classification === 'CRITICAL' ? 1 : 2, workflow: profile.workflow,
        event: profile.event, refScope: profile.refScope,
        action: 'Compare the slowest recent jobs and observed terminal sequence with the baseline runs.' });
    }
    if (profile.cache ? profile.cache.hitRate < 0.5 : profile.observed.dependencyInstallSeconds.median >= 60) {
      recommendations.push({ priority: 3, workflow: profile.workflow, event: profile.event, refScope: profile.refScope,
        action: 'Inspect cache outcomes and package-install timing before changing cache keys or install policy.' });
    }
  }
  for (const workflow of workflowSummaries) {
    if (workflow.recurringFailures.length || workflow.latestFailures >= 3 || workflow.repeatedRerunRuns > 0
      || (workflow.observedRuns >= 8 && workflow.rerunRate >= 0.25)) {
      recommendations.push({ priority: 2, workflow: workflow.workflow, event: workflow.event,
        refScope: workflow.refScope, action: 'Compare recurring failures and rerun outcomes by job and commit.' });
    }
    if (workflow.changedLayouts.length > 1) {
      recommendations.push({ priority: 3, workflow: workflow.workflow, event: workflow.event, refScope: workflow.refScope,
        action: 'Inspect observed definition, runner, cache, or job-layout changes before comparing timing profiles.' });
    }
  }
  if (potentialRepeatedOperations.length) recommendations.push({ priority: 3,
    action: 'Review matching operation labels for equivalent commands and independent validation before considering reuse.' });
  if (coverage.status !== 'complete' || !listingUsable) recommendations.push({ priority: 1,
    action: 'Investigate metadata coverage for the affected workflow comparisons.' });

  return { schemaVersion: 1, repository: /^[\w.-]{1,100}\/[\w.-]{1,100}$/.test(repository ?? '') ? repository : null,
    generatedAt: observedTime(generatedAt) === null ? null : new Date(generatedAt).toISOString(), policy,
    collection: coverage, profiles, workflowSummaries, potentialRepeatedOperations,
    recommendations: recommendations.sort((a, b) => a.priority - b.priority), measurements, limitations: MEASUREMENT_LIMITS };
}

function markdown(value) {
  const label = String(value ?? 'Unavailable');
  const display = label.length > 220 ? `${label.slice(0, 219)}…` : label;
  return display.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('#', '＃').replaceAll('@', '＠').replace(/([\\|`*_\[\]])/g, '\\$1');
}
const duration = (value) => Number.isFinite(value) ? `${Math.round(value)} s` : 'Unavailable';
const displayDist = (metric) => `${duration(metric.median)} / ${duration(metric.p95)} (${metric.count})`;
const DECISION_TEXT = {
  COMPARABLE_TIMINGS_REQUIRED: 'This profile needs more comparable observations',
  BELOW_PERCENT_THRESHOLD: 'The change falls below the monitor threshold',
  INCREASE_NOT_REPRODUCED_ACROSS_SAMPLES: 'The increase was inconsistent across recent samples',
  BELOW_WARNING_THRESHOLD: 'The change falls below the percentage or absolute threshold for a warning',
  EXECUTION_INCREASE_UNCORROBORATED_OR_WAIT_DOMINATED: 'The active window or observed waits leave the cause unresolved',
  REPEATED_COMPLETION_AND_ACTIVE_WINDOW_INCREASE: 'The completion and active-window increases repeated across samples',
  PARTIAL_METADATA_COLLECTION: 'Partial metadata limits this comparison'
};

export function renderCiPerformanceMarkdown(report) {
  const lines = ['# CI Performance & Maintenance', '',
    `Generated ${markdown(report.generatedAt)}. Metadata collection is **${markdown(report.collection.status)}**.`, '',
    `Observed ${report.collection.observedAttempts} workflow attempts. Durations are median / P95 (sample count).`, '',
    '## Current profiles', '',
    '| Workflow | Event / ref scope | Baseline completion | Recent completion | Recent active window | Baseline runner wall | Recent runner wall | Classification |',
    '| --- | --- | --- | --- | --- | --- | --- | --- |'];
  const alertOrder = ['CRITICAL', 'WARNING', 'MONITOR', 'NORMAL', 'INSUFFICIENT_BASELINE'];
  const current = report.profiles.filter((profile) => profile.isCurrent).sort((a, b) =>
    alertOrder.indexOf(a.regression.classification) - alertOrder.indexOf(b.regression.classification));
  const displayedProfiles = current.slice(0, 40);
  for (const row of displayedProfiles) {
    lines.push(`| ${markdown(row.workflow)} | ${markdown(row.event)} / ${markdown(row.refScope)} | ${displayDist(row.baseline.completionSeconds)} | ${displayDist(row.recent.completionSeconds)} | ${displayDist(row.recent.activeWindowSeconds)} | ${displayDist(row.baseline.runnerSeconds)} | ${displayDist(row.recent.runnerSeconds)} | ${markdown(row.regression.classification)} |`);
  }
  if (!current.length) lines.push('| Unavailable | Unavailable | Unavailable | Unavailable | Unavailable | Unavailable | Unavailable | INSUFFICIENT_BASELINE |');
  if (current.length > displayedProfiles.length) lines.push('',
    `${current.length - displayedProfiles.length} additional current profiles are available in the JSON artifact.`);

  lines.push('', '## Timing and execution profile details', '');
  for (const row of displayedProfiles) {
    const workflow = row.workflow.split('/').at(-1);
    const difference = Number.isFinite(row.regression.deltaPercent)
      ? ` Median completion change ${row.regression.deltaPercent.toFixed(1)}% (${duration(row.regression.deltaSeconds)}).` : '';
    lines.push(`### ${markdown(workflow)} · ${markdown(row.event)} · ${markdown(row.refScope)}`, '',
      `Definition ${markdown(row.workflowConfigSha)}. Runner labels ${markdown(row.runnerClasses.join(', ') || null)}.`, '',
      `${DECISION_TEXT[row.regression.reason]}.${difference}`, '',
      `Recent activation lag ${displayDist(row.observed.activationLagSeconds)}. First-job wait ${displayDist(row.observed.firstJobWaitSeconds)}. Job creation-to-start ${displayDist(row.observed.jobCreationToStartSeconds)}.`, '',
      `Longest observed job creation-to-start per run ${displayDist(row.observed.longestJobCreationToStartSeconds)}.`, '',
      `Largest matched job-wait change ${row.regression.matchedJobWaitName
        ? `${markdown(row.regression.matchedJobWaitName)} (${duration(row.regression.matchedJobWaitDeltaSeconds)})` : 'Unavailable for the alert decision'}.`, '',
      ...(row.regression.missingJobWaitCount
        ? [`Missing wait measurements for ${row.regression.missingJobWaitCount} timed job observations in the comparison.`, ''] : []),
      `Recent totals by run include dependency install ${displayDist(row.observed.dependencyInstallSeconds)}, tests ${displayDist(row.observed.testSeconds)}, Docker builds ${displayDist(row.observed.dockerBuildSeconds)}, and artifact transfers ${displayDist(row.observed.artifactTransferSeconds)}.`, '',
      row.cache ? `Cache evidence covers ${row.cache.samples} observations with ${row.cache.hits} hits and ${row.cache.misses} misses.`
        : `Cache outcomes unavailable. Named cache steps ${displayDist(row.observed.cacheStepSeconds)}.`, '',
      `Observed terminal jobs ${markdown(row.terminalWindows.map((entry) => `${entry.job} (${entry.count})`).join(', ') || null)}. Last earlier timed finishes ${markdown(row.terminalWindows.flatMap((entry) => entry.precedingTimedFinishes).join(', ') || null)}.`, '',
      `Terminal-job execution evidence ${row.regression.terminalJobName && row.regression.terminalJobDeltaSeconds !== null
        ? `${markdown(row.regression.terminalJobName)} changed by ${duration(row.regression.terminalJobDeltaSeconds)}` : 'Unavailable for the alert decision'}.`, '',
      `Slowest jobs ${markdown(row.jobs.slice(0, 4).map((entry) => `${entry.label} ${duration(entry.median)}`).join(' · ') || null)}.`, '',
      `Slowest observable steps ${markdown(row.slowestSteps.slice(0, 4).map((entry) => `${entry.label} ${duration(entry.median)}`).join(' · ') || null)}.`, '',
      `Weekly completion by UTC Monday ${row.weeklyTrend.slice(0, 5).map((entry) => `${entry.weekOfUtc} (${displayDist(entry.completionSeconds)})`).join(', ') || 'Unavailable'}.`, '',
      `Observed source runs ${row.observedSources.map((run) => `${run.runId} (${markdown(run.headSha)})`).join(', ') || 'Unavailable'}.`, '');
  }

  lines.push('## Recurring failures, reruns, and profile changes', '',
    '| Workflow | Event / ref scope | Runs | First-attempt failures / observed | Latest failures | Rerun runs / attempts | Cancellations | Successful profiles | Recurring failed jobs |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- |');
  const displayedWorkflows = report.workflowSummaries.slice(0, 60);
  for (const row of displayedWorkflows) {
    lines.push(`| ${markdown(row.workflow)} | ${markdown(row.event)} / ${markdown(row.refScope)} | ${row.observedRuns} | ${row.firstAttemptFailures}/${row.observedFirstAttempts} | ${row.latestFailures} | ${row.rerunCount}/${row.rerunAttempts} | ${row.cancelledRuns} | ${row.changedLayouts.length} | ${markdown(row.recurringFailures.slice(0, 5).map((entry) => `${entry.job} (${entry.sourceRunIds.length})`).join(', ') || 'None observed')} |`);
  }
  if (report.workflowSummaries.length > displayedWorkflows.length) lines.push('',
    `${report.workflowSummaries.length - displayedWorkflows.length} additional workflow summaries are available in the JSON artifact.`);
  lines.push('', '## Potential repeated operations', '');
  for (const row of report.potentialRepeatedOperations) {
    lines.push(`- ${markdown(row.name)} occurs in ${row.locations.length} locations. ${row.locations.slice(0, 4)
      .map((entry) => `${markdown(entry.workflow.split('/').at(-1))} / ${markdown(entry.job)} (${duration(entry.median)})`).join(', ')}.`);
  }
  if (!report.potentialRepeatedOperations.length) lines.push('No matching operation labels met the observation minimum.');
  lines.push('', '## Recommended maintenance actions', '');
  for (const row of report.recommendations.slice(0, 45)) {
    const location = row.workflow ? ` ${markdown(row.workflow)} (${markdown(row.event)} / ${markdown(row.refScope)}).` : '';
    lines.push(`- Priority ${row.priority}.${location} ${row.action}`);
  }
  if (!report.recommendations.length) lines.push('No recommendation met the current policy.');
  if (report.recommendations.length > 45) lines.push('Additional recommendations are available in the JSON artifact.');
  lines.push('', '## Measurement limits', '');
  for (const limitation of report.limitations) lines.push(`- ${limitation}`);
  if (report.collection.paginationLimited) lines.push('- Collection reached a configured pagination or lookback bound.');
  if (report.collection.rateLimited) lines.push('- The GitHub API rate limit stopped detail collection.');
  for (const error of report.collection.errors) {
    lines.push(`- Collection stage ${markdown(error.stage)} had ${error.count} error(s) with status ${error.status ?? 'Unavailable'}.`);
  }
  lines.push('', 'The JSON artifact includes historical timing samples, profile signatures, job distributions, and source run IDs and SHAs.', '');
  return lines.join('\n');
}
