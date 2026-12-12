import assert from 'node:assert/strict';
import { test } from 'node:test';
import { analyzeCiPerformance, classifyCiRegression, renderCiPerformanceMarkdown } from './ci-maintenance-analysis.mjs';

const repository = 'pbjustin/Arcanos';
const generatedAt = '2026-12-12T14:00:00Z';
const workflow = '.github/workflows/ci-cd.yml';
const workflowConfigSha = 'a'.repeat(40);

function timingSeries(count, completionSeconds, activeWindowSeconds = completionSeconds - 10, jobCreationToStartSeconds = 5) {
  return Array.from({ length: count }, () => ({ completionSeconds, activeWindowSeconds, jobCreationToStartSeconds }));
}

function workflowRun(id, overrides = {}) {
  const created = Date.parse('2026-10-01T09:00:00Z') + id * 24 * 60 * 60 * 1000;
  const date = (seconds) => new Date(created + seconds * 1000).toISOString();
  const duration = overrides.completionSeconds ?? 600;
  const profileJob = {
    name: overrides.jobName ?? 'Validation', conclusion: overrides.conclusion ?? 'success', labels: overrides.labels ?? ['ubuntu-latest'],
    created_at: date(16), started_at: date(20), completed_at: date(duration - 9),
    steps: [
      { name: overrides.stepName ?? 'Install dependencies', started_at: date(25), completed_at: date(95), conclusion: 'success' },
      { name: 'Run unit tests', started_at: date(95), completed_at: date(390), conclusion: 'success' },
      { name: 'Upload artifact', started_at: date(390), completed_at: date(394), conclusion: 'success' },
      { name: 'Test Docker build', started_at: date(394), completed_at: date(494), conclusion: 'success' },
      { name: 'Setup Python', started_at: date(494), completed_at: date(514), conclusion: 'success' },
      { name: 'Restore cache', started_at: date(514), completed_at: date(517), conclusion: 'success' }
    ]
  };
  const terminal = { name: 'All Checks Complete', conclusion: 'success', labels: ['ubuntu-latest'],
    created_at: date(duration - 8), started_at: date(duration - 4), completed_at: date(duration), steps: [] };
  return { id, path: workflow, event: 'pull_request', refScope: 'pull-request', status: 'completed',
    conclusion: 'success', run_attempt: 1, head_sha: id.toString(16).padStart(40, '0'),
    workflowConfigSha, created_at: date(0), run_started_at: date(5), jobs: [profileJob, terminal], ...overrides };
}

const reportFor = (runs, collection) => analyzeCiPerformance({ repository, generatedAt, runs, collection });

function withoutJobCreationTime(runs, jobName) {
  return runs.map((run) => ({ ...run, jobs: run.jobs.map((job) => {
    if (job.name !== jobName) return job;
    const partialJob = { ...job };
    delete partialJob.created_at;
    return partialJob;
  }) }));
}

test('threshold boundaries apply to comparable significant samples and require two minutes for warning', () => {
  const profile = (oldSeconds, newSeconds, policy) => classifyCiRegression({
    baseline: timingSeries(8, oldSeconds), recent: timingSeries(5, newSeconds)
  }, policy);
  assert.equal(profile(500, 549).classification, 'NORMAL');
  assert.equal(profile(500, 550).classification, 'MONITOR');
  assert.equal(profile(500, 624).classification, 'MONITOR');
  assert.equal(profile(500, 625).classification, 'WARNING');
  assert.equal(profile(500, 750).classification, 'WARNING');
  assert.equal(profile(500, 751).classification, 'CRITICAL');
  assert.equal(profile(400, 519).classification, 'MONITOR');
  assert.equal(profile(400, 520).classification, 'WARNING');
  assert.equal(profile(400, 520, { minimumWarningIncreaseSeconds: 121 }).classification, 'MONITOR');
  assert.equal(profile(500, 625).completionP, 1 / 1287);
  assert.throws(() => profile(500, 625, { minimumBaselineSamples: 80 }), /Invalid CI maintenance monitoring policy/);
});

test('insufficient, overlapping, and wait-dominated samples cannot raise warning or critical alerts', () => {
  const baseline = timingSeries(8, 600);
  const classify = (recent, older = baseline) => classifyCiRegression({ baseline: older, recent });
  assert.equal(classify(timingSeries(4, 900)).classification, 'INSUFFICIENT_BASELINE');
  assert.equal(classify(timingSeries(5, 900), timingSeries(7, 600)).classification, 'INSUFFICIENT_BASELINE');
  const mixed = [500, 850, 1100, 2200, 2300].flatMap((value) => timingSeries(1, value));
  const older = [500, 600, 700, 800, 900, 1000, 1100, 1200].flatMap((value) => timingSeries(1, value));
  assert.equal(classify(mixed, older).reason, 'INCREASE_NOT_REPRODUCED_ACROSS_SAMPLES');
  assert.equal(classify(timingSeries(5, 950, 590)).classification, 'MONITOR');
  assert.equal(classify(timingSeries(5, 950, 940, 200)).classification, 'MONITOR');
  assert.equal(classify(timingSeries(5, 950, 940, null), timingSeries(8, 600, 590, null)).classification, 'MONITOR');
});

test('observations retain disjoint recent and baseline series with timing, run IDs and head SHAs', () => {
  const runs = Array.from({ length: 35 }, (_, index) => workflowRun(index + 1,
    { completionSeconds: index < 30 ? 600 + index : 650 }));
  const report = reportFor(runs);
  assert.equal(report.collection.observedAttempts, 35);
  const [profile] = report.profiles;
  assert.deepEqual(profile.baseline.completionSeconds, { count: 30, median: 614.5, p95: 628 });
  assert.deepEqual(profile.recent.completionSeconds, { count: 5, median: 650, p95: 650 });
  assert.deepEqual(profile.recentSources.map((run) => run.runId), [35, 34, 33, 32, 31]);
  assert.equal(profile.baselineSources[0].runId, 30);
  assert.equal(profile.recentSources[0].headSha, '23'.padStart(40, '0'));
  assert.equal(profile.recent.runnerSeconds.median, 625);
  assert.equal(profile.recent.activationLagSeconds.median, 5);
  assert.equal(profile.recent.firstJobWaitSeconds.median, 15);
  assert.equal(profile.recent.jobCreationToStartSeconds.median, 4);
  assert.equal(profile.recent.dependencyInstallSeconds.median, 70);
  assert.equal(profile.recent.testSeconds.median, 295);
  assert.equal(profile.recent.dockerBuildSeconds.median, 100);
  assert.equal(profile.recent.artifactTransferSeconds.median, 4);
  assert.equal(profile.recent.pythonSetupSeconds.median, 20);
  assert.equal(profile.cache, null);
  assert.equal(profile.terminalWindows[0].job, 'All Checks Complete');
  assert.deepEqual(profile.terminalWindows[0].precedingTimedFinishes, ['Validation']);
  assert.ok(profile.weeklyTrend.length >= 5);
  assert.equal(profile.jobs[0].label, 'Validation');
  assert.equal(profile.slowestSteps[0].label, 'Validation / Run unit tests');
  assert.match(renderCiPerformanceMarkdown(report), /Cache outcomes unavailable/);
});

test('a repeated late-job wait suppresses warnings when it accounts for the completion increase', () => {
  const runs = Array.from({ length: 13 }, (_, index) => {
    const run = workflowRun(index + 1);
    const origin = Date.parse(run.created_at);
    const at = (seconds) => new Date(origin + seconds * 1000).toISOString();
    const wait = index < 8 ? 0 : 350;
    const job = (name, created, started, completed) => ({ name, conclusion: 'success', labels: ['ubuntu-latest'],
      created_at: at(created), started_at: at(started), completed_at: at(completed) });
    run.jobs = [job('Setup', 5, 10, 50), job('Parallel checks', 5, 10, 50), job('Terminal', 40, 50 + wait, 600 + wait)];
    return run;
  });
  const [profile] = reportFor(runs).profiles;
  assert.equal(profile.baseline.runnerSeconds.median, 630);
  assert.equal(profile.recent.runnerSeconds.median, 630);
  assert.equal(profile.regression.deltaSeconds, 350);
  assert.equal(profile.regression.jobWaitDeltaSeconds, 0);
  assert.equal(profile.regression.longestJobWaitDeltaSeconds, 350);
  assert.equal(profile.regression.terminalJobName, 'Terminal');
  assert.equal(profile.regression.terminalJobDeltaSeconds, 0);
  assert.equal(profile.regression.terminalJobP, null);
  assert.equal(profile.regression.classification, 'MONITOR');
});

test('a parallel wait cannot mask a sustained increase in execution', () => {
  const runs = Array.from({ length: 14 }, (_, index) => {
    const run = workflowRun(index + 1);
    const origin = Date.parse(run.created_at);
    const at = (seconds) => new Date(origin + seconds * 1000).toISOString();
    const increase = index < 9 ? 0 : 350;
    const job = (name, created, started, completed) => ({ name, conclusion: 'success', labels: ['ubuntu-latest'],
      created_at: at(created), started_at: at(started), completed_at: at(completed) });
    run.jobs = [job('Setup', 5, 10, 50), job('Parallel checks', 0, 10 + increase, 50 + increase),
      job('Terminal', 40, 50, 600 + increase)];
    return run;
  });
  const [profile] = reportFor(runs).profiles;
  assert.equal(profile.regression.deltaSeconds, 350);
  assert.equal(profile.regression.longestJobWaitDeltaSeconds, 350);
  assert.equal(profile.regression.terminalJobName, 'Terminal');
  assert.equal(profile.regression.terminalJobDeltaSeconds, 350);
  assert.equal(profile.regression.terminalJobP, 1 / 2002);
  assert.equal(profile.regression.classification, 'CRITICAL');

  const [partialWaitProfile] = reportFor(withoutJobCreationTime(runs, 'Parallel checks')).profiles;
  assert.equal(partialWaitProfile.regression.missingJobWaitCount, 14);
  assert.equal(partialWaitProfile.regression.terminalJobDeltaSeconds, 350);
  assert.equal(partialWaitProfile.regression.classification, 'CRITICAL');

  const ambiguous = runs.map((run) => ({ ...run, jobs: [run.jobs[0], { ...run.jobs[1], name: 'Terminal' }, run.jobs[2]] }));
  const [ambiguousProfile] = reportFor(ambiguous).profiles;
  assert.equal(ambiguousProfile.regression.terminalJobName, null);
  assert.equal(ambiguousProfile.regression.classification, 'MONITOR');

  const run = runs[0];
  const tied = { ...run, jobs: [run.jobs[0], { ...run.jobs[1], completed_at: run.jobs[2].completed_at }, run.jobs[2]] };
  const [tiedProfile] = reportFor([tied, ...runs.slice(1)]).profiles;
  assert.equal(tiedProfile.baseline.terminalJobSeconds.count, 8);
  assert.equal(tiedProfile.regression.terminalJobName, null);
  assert.equal(tiedProfile.regression.classification, 'MONITOR');
});

test('unrelated parallel execution cannot turn a late terminal wait into an execution alert', () => {
  const runs = Array.from({ length: 13 }, (_, index) => {
    const run = workflowRun(index + 1);
    const origin = Date.parse(run.created_at);
    const at = (seconds) => new Date(origin + seconds * 1000).toISOString();
    const job = (name, created, started, completed) => ({ name, conclusion: 'success', labels: ['ubuntu-latest'],
      created_at: at(created), started_at: at(started), completed_at: at(completed) });
    const terminalWait = index < 8 ? 0 : 350;
    const parallelWork = index < 8 ? 0 : 200;
    run.jobs = [job('Setup', 5, 10, 50), job('Parallel checks', 5, 10, 50 + parallelWork),
      job('Terminal', 40, 50 + terminalWait, 600 + terminalWait)];
    return run;
  });
  const [profile] = reportFor(runs).profiles;
  assert.equal(profile.regression.deltaSeconds, 350);
  assert.equal(profile.regression.longestJobWaitDeltaSeconds, 350);
  assert.equal(profile.recent.runnerSeconds.median - profile.baseline.runnerSeconds.median, 200);
  assert.equal(profile.regression.terminalJobName, 'Terminal');
  assert.equal(profile.regression.terminalJobDeltaSeconds, 0);
  assert.equal(profile.regression.classification, 'MONITOR');
});

for (const waitedJob of ['Terminal', 'Earlier check']) {
  const runs = Array.from({ length: 13 }, (_, index) => {
    const run = workflowRun(index + 1);
    const origin = Date.parse(run.created_at);
    const at = (seconds) => new Date(origin + seconds * 1000).toISOString();
    const job = (name, created, started, completed) => ({ name, conclusion: 'success', labels: ['ubuntu-latest'],
      created_at: at(created), started_at: at(started), completed_at: at(completed) });
    const wait = index < 8 ? 0 : 350;
    const earlierWait = waitedJob === 'Earlier check' ? wait : 0;
    run.jobs = [job('Setup', 5, 10, 50), job('Short checks', 5, 10, 50), job('Parallel checks', 5, 10, 50),
      job('Background', 10, 520, 550), job('Earlier check', 40, 50 + earlierWait, 100 + earlierWait),
      job('Terminal', 100 + earlierWait, 110 + wait, 600 + wait)];
    return run;
  });
  test(`the ${waitedJob} wait is considered when an unrelated wait anchors the workflow maximum`, () => {
    const [profile] = reportFor(runs).profiles;
    assert.equal(profile.regression.deltaSeconds, 350);
    assert.equal(profile.regression.jobWaitDeltaSeconds, 0);
    assert.equal(profile.regression.longestJobWaitDeltaSeconds, 0);
    assert.equal(profile.regression.matchedJobWaitName, waitedJob);
    assert.equal(profile.regression.matchedJobWaitDeltaSeconds, 350);
    assert.equal(profile.regression.classification, 'MONITOR');
  });

  test(`partial wait metadata for ${waitedJob} leaves an uncorroborated slowdown at MONITOR`, () => {
    const [profile] = reportFor(withoutJobCreationTime(runs, waitedJob)).profiles;
    assert.equal(profile.regression.deltaSeconds, 350);
    assert.equal(profile.regression.longestJobWaitDeltaSeconds, 0);
    assert.equal(profile.regression.matchedJobWaitDeltaSeconds, 0);
    assert.equal(profile.regression.missingJobWaitCount, 13);
    assert.equal(profile.regression.terminalJobDeltaSeconds, 0);
    assert.equal(profile.regression.classification, 'MONITOR');
  });
}

test('workflow config, event, ref scope, job layout, runner, caches and reruns remain distinct', () => {
  const historical = Array.from({ length: 13 }, (_, index) => workflowRun(index + 1));
  const report = reportFor([
    ...historical,
    workflowRun(14, { workflowConfigSha: 'b'.repeat(40) }),
    workflowRun(15, { event: 'push', refScope: 'default-branch' }),
    workflowRun(16, { refScope: 'other-branch' }),
    workflowRun(17, { labels: ['windows-latest'] }),
    workflowRun(18, { jobName: 'Other validation' }),
    workflowRun(19, { run_attempt: 2 }),
    workflowRun(20, { cacheEvidence: { hits: 1, misses: 0 } }),
    workflowRun(21, { cacheEvidence: { hits: 0, misses: 1 } }),
    workflowRun(22, { path: '.github/workflows/ci-maintenance.yml' })
  ]);
  assert.equal(report.profiles.length, 9);
  assert.equal(report.collection.observedAttempts, 21);
  const original = report.profiles.find(({ observedSources }) => observedSources.some(({ runId }) => runId === 13));
  assert.equal(original.baseline.completionSeconds.count, 8);
  assert.equal(original.regression.classification, 'NORMAL');
  assert.equal(original.isCurrent, false);
  assert.equal(report.profiles.filter(({ isCurrent }) => isCurrent).length, 3);
  assert.equal(report.profiles.find(({ cacheClass }) => cacheClass === 'miss_only').cache.hitRate, 0);
  assert.equal(report.profiles.find(({ attempt }) => attempt === 2).regression.classification, 'INSUFFICIENT_BASELINE');
  assert.equal(report.workflowSummaries.find(({ refScope }) => refScope === 'pull-request').rerunCount, 1);
});

test('repeated operation hints and recurring failures require repeated distinct observations', () => {
  const runs = [workflowRun(1), workflowRun(2), workflowRun(3, { conclusion: 'failure' }),
    workflowRun(4, { conclusion: 'timed_out' }), workflowRun(5, { conclusion: 'failure' }),
    workflowRun(5, { run_attempt: 3 }),
    workflowRun(6, { path: '.github/workflows/pr-ci.yml', jobName: 'PR validation' }),
    workflowRun(7, { path: '.github/workflows/pr-ci.yml', jobName: 'PR validation' })];
  const report = reportFor(runs);
  const [health] = report.workflowSummaries.filter((entry) => entry.workflow === workflow);
  assert.equal(health.observedRuns, 5);
  assert.equal(health.firstAttemptFailures, 3);
  assert.equal(health.latestFailures, 2);
  assert.equal(health.rerunCount, 1);
  assert.equal(health.rerunAttempts, 2);
  assert.deepEqual(health.recurringFailures, [{ job: 'Validation', sourceRunIds: [5, 4, 3] }]);
  const install = report.potentialRepeatedOperations.find(({ name }) => name === 'Install dependencies');
  assert.equal(install.locations.length, 2);
  assert.equal(install.locations[0].median, 70);
  assert.ok(report.recommendations.some(({ action }) => action.includes('independent validation')));
});

test('failed metadata collection and missing timing produce an explicit insufficient report', () => {
  const runs = Array.from({ length: 14 }, (_, index) => workflowRun(index + 1));
  runs.push(workflowRun(15, { workflowConfigSha: null, jobs: null }));
  const report = reportFor(runs, { status: 'PARTIAL', errors: [{ stage: 'jobs', status: 503, message: 'private body' }],
    runsDiscovered: 15, runsEnriched: 14, paginationLimited: true });
  assert.ok(report.profiles.every(({ regression }) => regression.classification === 'INSUFFICIENT_BASELINE'));
  assert.equal(report.measurements[0].completionSeconds, null);
  assert.equal(report.collection.runsEnriched, 14);
  assert.equal(report.collection.paginationLimited, true);
  assert.equal(report.collection.errors[0].status, 503);
  assert.doesNotMatch(JSON.stringify(report), /private body/);
  const unavailable = reportFor([], { status: 'unavailable', errors: [{ stage: 'runs', status: 403 }] });
  assert.match(renderCiPerformanceMarkdown(unavailable), /INSUFFICIENT_BASELINE/);
  assert.match(renderCiPerformanceMarkdown(unavailable), /403/);
});

test('known detail failures affect only their lane and discovery failures affect every lane', () => {
  const other = '.github/workflows/pr-ci.yml';
  const runs = Array.from({ length: 13 }, (_, index) => {
    const completionSeconds = index < 8 ? 600 : 950;
    return [workflowRun(index + 1, { completionSeconds, detailStatus: 'complete' }),
      workflowRun(index + 14, { path: other, completionSeconds, detailStatus: 'complete' })];
  }).flat();
  runs.push(workflowRun(27, { path: other, conclusion: 'failure', jobs: null, detailStatus: 'unavailable' }));
  runs.push(workflowRun(28, { conclusion: 'failure', jobs: null, detailStatus: 'not-selected' }));
  const listing = { status: 'PARTIAL', listingComplete: true, errors: [{ stage: 'jobs', status: 404 }] };
  const current = (collection) => Object.fromEntries(reportFor(runs, collection).profiles
    .filter(({ isCurrent }) => isCurrent).map(({ workflow: path, regression }) => [path, regression.classification]));
  assert.deepEqual(current(listing), { [workflow]: 'CRITICAL', [other]: 'INSUFFICIENT_BASELINE' });
  const insufficient = { [workflow]: 'INSUFFICIENT_BASELINE', [other]: 'INSUFFICIENT_BASELINE' };
  assert.deepEqual(current({ ...listing, listingComplete: false }), insufficient);
  assert.deepEqual(current({ ...listing, rateLimited: true }), insufficient);
  assert.deepEqual(current({ ...listing, listingComplete: undefined }), insufficient);
});

test('Markdown summary limits bound display while JSON retains the observations', () => {
  const longLabel = `${'<>&'.repeat(40)} runner`;
  const runs = Array.from({ length: 240 }, (_, index) => workflowRun(index + 1, {
    path: `.github/workflows/validation-${index}.yml`, jobName: longLabel, stepName: longLabel
  }));
  const report = reportFor(runs);
  const summary = renderCiPerformanceMarkdown(report);
  assert.equal(report.measurements.length, 240);
  assert.equal(report.workflowSummaries.length, 240);
  assert.match(summary, /200 additional current profiles/);
  assert.match(summary, /180 additional workflow summaries/);
  assert.ok(Buffer.byteLength(summary) < 1024 * 1024);
});

test('publication drops unrelated API data, redacts sensitive labels and escapes untrusted markup', () => {
  const run = workflowRun(1, { jobName: '[click](javascript:alert(1)) @external #123 <img>',
    stepName: 'Token=fixture-private-value', labels: ['ubuntu-latest', 'private-runner-location'],
    head_branch: 'private-branch', actor: { login: 'private-actor' }, body: 'private process output' });
  const report = reportFor([run]);
  const json = JSON.stringify(report);
  assert.doesNotMatch(json, /private-(?:branch|actor|runner-location|value)|private process output/);
  assert.match(json, /redacted label/);
  const markdown = renderCiPerformanceMarkdown(report);
  assert.doesNotMatch(markdown, /<img>|@external|#123|\[click\]\(javascript:/);
  assert.match(markdown, /&lt;img&gt;/);
  assert.match(markdown, /＠external ＃123/);
});
