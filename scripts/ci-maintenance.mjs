import { appendFile, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { analyzeCiPerformance, renderCiPerformanceMarkdown } from './ci-maintenance-analysis.mjs';

const workflowPath = /^\.github\/workflows\/[a-z0-9_.-]+\.ya?ml$/i;
const commitSha = /^[0-9a-f]{40}$/;
const maintenanceWorkflow = '.github/workflows/ci-maintenance.yml';
const activeRequestLimit = 4;
const mergeWorkflowPaths = new Set(['ci-cd.yml', 'pr-ci.yml', 'doc-audit.yml']
  .map(name => `.github/workflows/${name}`));
export const COLLECTION_POLICY = Object.freeze({ lookbackDays: 60, maxRunPages: 6, maxDetailedRuns: 300 });

function createGithubReader(repository, token, fetchImpl) {
  if (!/^[a-z0-9][a-z0-9_.-]*\/[a-z0-9][a-z0-9_.-]*$/i.test(repository ?? '') || !token) {
    throw new Error('GITHUB_REPOSITORY and a GitHub Actions read token are required.');
  }
  const endpoint = `https://api.github.com/repos/${repository}`;
  const errors = [];
  let limited = false;

  async function read(path, stage) {
    if (limited) return null;
    let status = null;
    try {
      const response = await fetchImpl(`${endpoint}${path}`, {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          'User-Agent': 'Arcanos-CI-Maintenance',
        },
        redirect: 'error',
        signal: AbortSignal.timeout(15_000),
      });
      status = response.status;
      if (response.ok) return await response.json();
      limited ||= response.status === 429 || (response.status === 403 &&
        (response.headers.get('x-ratelimit-remaining') === '0' || response.headers.has('retry-after')));
      await response.body?.cancel();
    } catch {
      // Response bodies, request errors and headers can contain sensitive data.
    }
    errors.push({ stage, status });
    return null;
  }

  return { read, errors, get limited() { return limited; } };
}

function normalizeRun(run, defaultBranch) {
  if (!Number.isSafeInteger(run.id) || run.id <= 0 || !workflowPath.test(run.path ?? '') ||
    run.path === maintenanceWorkflow || !Number.isSafeInteger(run.run_attempt) || run.run_attempt < 1) return null;
  let refScope = 'unknown';
  if (run.event === 'pull_request' || run.event === 'pull_request_target') refScope = 'pull-request';
  else if (defaultBranch && typeof run.head_branch === 'string') {
    refScope = run.head_branch === defaultBranch ? 'default-branch' : 'other-branch';
  }
  const { id, name, path, head_sha, event, status, conclusion, run_attempt, created_at, run_started_at, updated_at } = run;
  return { id, name, path, head_sha, event, status, conclusion, run_attempt, created_at, run_started_at, updated_at,
    refScope, workflowConfigSha: null, jobs: null, detailStatus: 'not-selected' };
}

function selectDetailRuns(runs, limit) {
  const groups = new Map();
  for (const run of runs) {
    const key = JSON.stringify([run.path, run.event, run.refScope, run.run_attempt > 1, run.conclusion === 'success']);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(run);
  }
  // Reserve enough recent PR attempts for the merge-relevant workflows before sharing the remaining budget.
  const selections = new Set();
  const reservedPerWorkflow = Math.min(35, Math.floor(limit / 8));
  for (const group of groups.values()) {
    const first = group[0];
    if (mergeWorkflowPaths.has(first.path) && first.event === 'pull_request' && first.run_attempt === 1
      && first.conclusion === 'success') {
      for (const run of group.slice(0, reservedPerWorkflow)) selections.add(run);
    }
  }
  for (let offset = 0; selections.size < limit; offset += 1) {
    let anyRemaining = false;
    for (const group of groups.values()) {
      if (group[offset]) {
        selections.add(group[offset]);
        anyRemaining = true;
      }
      if (selections.size === limit) break;
    }
    if (!anyRemaining) break;
  }
  return [...selections];
}

async function readJobs(read, run) {
  const jobs = [];
  const pageSize = 100;
  for (let page = 1; page <= 4; page += 1) {
    const data = await read(`/actions/runs/${run.id}/attempts/${run.run_attempt}/jobs?per_page=${pageSize}&page=${page}`, 'jobs');
    if (!Array.isArray(data?.jobs) || !Number.isSafeInteger(data.total_count)) return null;
    for (const job of data.jobs) {
      if (!job || typeof job !== 'object') return null;
      const { name, status, conclusion, started_at, completed_at, created_at, labels, steps } = job;
      jobs.push({ name, status, conclusion, started_at, completed_at, created_at, labels,
        steps: Array.isArray(steps) ? steps.filter(step => step && typeof step === 'object').map(step => {
          const { name, number, status, conclusion, started_at, completed_at } = step;
          return { name, number, status, conclusion, started_at, completed_at };
        }) : [] });
    }
    if (jobs.length === data.total_count) return jobs;
    if (jobs.length > data.total_count) return null;
    if (data.jobs.length < pageSize) return null;
  }
  return null;
}

export async function collectCiMetadata({ repository, token, defaultBranch, now = new Date(),
  fetchImpl = fetch, limits = COLLECTION_POLICY }) {
  const reader = createGithubReader(repository, token, fetchImpl);
  const { read } = reader;
  const minDate = new Date(now.getTime() - limits.lookbackDays * 86_400_000).toISOString().slice(0, 10);
  const runs = [];
  const seen = new Set();
  let paginationLimited = false;
  let listingComplete = true;
  for (let page = 1; page <= limits.maxRunPages; page += 1) {
    const data = await read(`/actions/runs?status=completed&created=${minDate}..${now.toISOString().slice(0, 10)}&per_page=100&page=${page}`, 'runs');
    if (!Array.isArray(data?.workflow_runs) || !Number.isSafeInteger(data.total_count)) {
      listingComplete = false;
      if (data) reader.errors.push({ stage: 'runs-response', status: null });
      break;
    }
    for (const raw of data.workflow_runs) {
      if (!raw || typeof raw !== 'object') continue;
      const run = normalizeRun(raw, defaultBranch);
      if (run && !seen.has(run.id)) {
        runs.push(run);
        seen.add(run.id);
      }
    }
    const hasMore = data.workflow_runs.length === 100 && page * 100 < data.total_count;
    if (!hasMore) break;
    paginationLimited = page === limits.maxRunPages;
  }

  runs.sort((left, right) => (Date.parse(right.created_at) - Date.parse(left.created_at)) || right.id - left.id);
  const selected = selectDetailRuns(runs, limits.maxDetailedRuns);
  for (const run of selected) run.detailStatus = 'unavailable';
  const configurations = new Map();
  let nextIndex = 0;
  async function enrichRuns() {
    while (!reader.limited && nextIndex < selected.length) {
      const run = selected[nextIndex++];
      const key = `${run.path}@${run.head_sha}`;
      if (commitSha.test(run.head_sha ?? '') && !configurations.has(key)) {
        configurations.set(key, read(`/contents/${run.path}?ref=${run.head_sha}`, 'workflow-config').then(data =>
          data?.type === 'file' && commitSha.test(data.sha ?? '') ? data.sha : null));
      }
      run.workflowConfigSha = await configurations.get(key) ?? null;
      run.jobs = await readJobs(read, run);
      if (run.workflowConfigSha && run.jobs !== null) run.detailStatus = 'complete';
    }
  }
  await Promise.all(Array.from({ length: Math.min(activeRequestLimit, selected.length) }, enrichRuns));

  const runsEnriched = runs.filter(run => run.jobs !== null).length;
  const collection = {
    status: reader.errors.length || selected.some(run => !run.workflowConfigSha || run.jobs === null)
      ? (runs.length ? 'PARTIAL' : 'UNAVAILABLE') : 'COMPLETE',
    errors: reader.errors.slice(0, 30),
    runsDiscovered: runs.length,
    runsEnriched,
    maxRunPages: limits.maxRunPages,
    lookbackDays: limits.lookbackDays,
    paginationLimited,
    listingComplete,
    rateLimited: reader.limited,
    detailLimit: limits.maxDetailedRuns,
  };
  return { repository, generatedAt: now.toISOString(), runs, collection };
}

export async function writeCiPerformanceReports(input, outputDirectory, summaryPath) {
  const report = analyzeCiPerformance(input);
  const markdown = renderCiPerformanceMarkdown(report);
  await mkdir(outputDirectory, { recursive: true });
  await Promise.all([
    writeFile(join(outputDirectory, 'ci-performance.json'), `${JSON.stringify(report, null, 2)}\n`),
    writeFile(join(outputDirectory, 'ci-performance.md'), markdown),
  ]);
  if (summaryPath) await appendFile(summaryPath, markdown);
  return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const input = await collectCiMetadata({
      repository: process.env.GITHUB_REPOSITORY,
      token: process.env.CI_MAINTENANCE_GITHUB_TOKEN,
      defaultBranch: process.env.CI_MAINTENANCE_DEFAULT_BRANCH,
    });
    await writeCiPerformanceReports(input, process.argv[2] ?? 'ci-maintenance-report', process.env.GITHUB_STEP_SUMMARY);
  } catch {
    console.error('CI maintenance could not write a report. Check repository, read token, and output directory configuration.');
    process.exitCode = 1;
  }
}
