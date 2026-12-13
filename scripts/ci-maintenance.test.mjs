import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import yaml from 'js-yaml';
import { collectCiMetadata, writeCiPerformanceReports } from './ci-maintenance.mjs';

const sha = 'a'.repeat(40);
const workflowSha = 'b'.repeat(40);
const now = new Date('2026-12-12T19:00:00Z');
const collectionInput = {
  repository: 'example/arcanos', token: 'mock-only-for-fixtures', defaultBranch: 'main', now,
  limits: { lookbackDays: 60, maxRunPages: 2, maxDetailedRuns: 2 },
};

function run(id, overrides = {}) {
  return {
    id, name: 'CI/CD Pipeline', path: '.github/workflows/ci-cd.yml', head_sha: sha, event: 'pull_request',
    status: 'completed', conclusion: 'success', run_attempt: 1, head_branch: 'private-branch-sentinel',
    created_at: '2026-12-12T18:00:00Z', run_started_at: '2026-12-12T18:01:00Z',
    updated_at: '2026-12-12T18:03:00Z', actor: { login: 'private-actor-sentinel' }, ...overrides,
  };
}

function job() {
  return {
    name: 'Build', status: 'completed', conclusion: 'success', labels: ['ubuntu-latest'],
    started_at: '2026-12-12T18:01:00Z', completed_at: '2026-12-12T18:03:00Z',
    runner_name: 'private-runner-sentinel',
    steps: [{ name: 'Install dependencies', number: 1, status: 'completed', conclusion: 'success',
      started_at: '2026-12-12T13:01:00-05:00', completed_at: '2026-12-12T13:02:00-05:00',
      output: 'private-step-sentinel' }],
  };
}

test('collects the exact observed attempt and workflow blob, drops unrelated fields, and excludes itself', async () => {
  const requests = [];
  const fetchImpl = async (request, options) => {
    const url = new URL(request);
    assert.equal(url.origin, 'https://api.github.com');
    assert.equal(options.redirect, 'error');
    assert.equal(options.headers.Authorization, 'Bearer mock-only-for-fixtures');
    requests.push(url.pathname + url.search);
    if (url.pathname.endsWith('/actions/runs')) {
      assert.equal(url.searchParams.get('status'), 'completed');
      return Response.json({ total_count: 4, workflow_runs: [run(9, { run_attempt: 3 }), run(8), run(8),
        run(7, { path: '.github/workflows/ci-maintenance.yml' })] });
    }
    if (url.pathname.includes('/contents/')) {
      assert.equal(url.searchParams.get('ref'), sha);
      return Response.json({ type: 'file', sha: workflowSha, content: 'private-source-sentinel' });
    }
    return Response.json({ total_count: 1, jobs: [job()] });
  };
  const input = await collectCiMetadata({ ...collectionInput, fetchImpl });
  assert.equal(input.collection.status, 'COMPLETE');
  assert.equal(input.collection.runsDiscovered, 2);
  assert.equal(input.collection.runsEnriched, 2);
  assert.equal(requests.filter(request => request.includes('/contents/')).length, 1);
  assert.ok(requests.some(request => request.includes('/actions/runs/9/attempts/3/jobs')));
  assert.ok(requests.some(request => request.includes('/actions/runs/8/attempts/1/jobs')));
  assert.deepEqual(input.runs.map(item => [item.id, item.refScope, item.workflowConfigSha]),
    [[9, 'pull-request', workflowSha], [8, 'pull-request', workflowSha]]);
  assert.doesNotMatch(JSON.stringify(input), /private-|only-for-fixtures/);
});

test('paginates run lists, bounds job detail, and keeps metadata for the rest', async () => {
  let runPages = 0;
  const fetchImpl = async request => {
    const url = new URL(request);
    if (url.pathname.endsWith('/actions/runs')) {
      runPages += 1;
      const workflow_runs = runPages === 1 ? Array.from({ length: 100 }, (_, index) => run(101 - index))
        : [run(1, { event: 'push', head_branch: 'main' })];
      return Response.json({ total_count: 101, workflow_runs });
    }
    if (url.pathname.includes('/contents/')) return Response.json({ type: 'file', sha: workflowSha });
    return Response.json({ total_count: 1, jobs: [job()] });
  };
  const input = await collectCiMetadata({ ...collectionInput, fetchImpl });
  assert.equal(runPages, 2);
  assert.equal(input.collection.runsDiscovered, 101);
  assert.equal(input.collection.runsEnriched, 2);
  assert.equal(input.runs.at(-1).refScope, 'default-branch');
  assert.equal(input.runs.at(-1).jobs.length, 1);
  assert.equal(input.runs[1].jobs, null);
});

test('publishes a sanitized report when GitHub denies access or rate limits collection', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'arcanos-ci-maintenance-'));
  try {
    for (const status of [401, 429]) {
      let requests = 0;
      const fetchImpl = async () => {
        requests += 1;
        return new Response('private-error-body', { status });
      };
      const input = await collectCiMetadata({ ...collectionInput, fetchImpl });
      assert.equal(requests, 1);
      assert.equal(input.collection.status, 'UNAVAILABLE');
      assert.deepEqual(input.collection.errors, [{ stage: 'runs', status }]);
      const summaryPath = join(directory, 'summary.md');
      await writeCiPerformanceReports(input, directory, summaryPath);
      const json = await readFile(join(directory, 'ci-performance.json'), 'utf8');
      const markdown = await readFile(join(directory, 'ci-performance.md'), 'utf8');
      const summary = await readFile(summaryPath, 'utf8');
      assert.equal(JSON.parse(json).collection.status, 'unavailable');
      assert.match(summary, /unavailable/i);
      assert.doesNotMatch(json + markdown + summary, /private-error-body|only-for-fixtures/);
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('a concurrent non-rate-limit error cannot resume requests after a rate limit', async () => {
  const secondRequestStarted = Promise.withResolvers();
  const rateLimitObserved = Promise.withResolvers();
  const secondSha = 'c'.repeat(40);
  let jobRequests = 0;
  const fetchImpl = async request => {
    const url = new URL(request);
    if (url.pathname.endsWith('/actions/runs')) {
      return Response.json({ total_count: 2, workflow_runs: [run(9), run(8, { head_sha: secondSha })] });
    }
    if (url.searchParams.get('ref') === sha) {
      await secondRequestStarted.promise;
      return new Response(new ReadableStream({ cancel: rateLimitObserved.resolve }), { status: 429 });
    }
    if (url.searchParams.get('ref') === secondSha) {
      secondRequestStarted.resolve();
      await rateLimitObserved.promise;
      return new Response('transient error', { status: 503 });
    }
    jobRequests += 1;
    return Response.json({ total_count: 1, jobs: [job()] });
  };
  const input = await collectCiMetadata({ ...collectionInput, fetchImpl });
  assert.equal(input.collection.rateLimited, true);
  assert.equal(jobRequests, 0);
  assert.equal(input.collection.runsEnriched, 0);
  assert.deepEqual(input.collection.errors.map(error => error.status).sort(), [429, 503]);
});

test('maintains the trusted schedule, read-only token, immutable actions and bounded artifacts', () => {
  const workflow = yaml.load(readFileSync(new URL('../.github/workflows/ci-maintenance.yml', import.meta.url), 'utf8'));
  assert.deepEqual(Object.keys(workflow.on).sort(), ['schedule', 'workflow_dispatch']);
  assert.deepEqual(workflow.on.schedule, [{ cron: '0 8 * * 0', timezone: 'America/New_York' }]);
  assert.deepEqual(workflow.permissions, { actions: 'read', contents: 'read' });
  assert.deepEqual(Object.keys(workflow.jobs), ['report']);
  const job = workflow.jobs.report;
  assert.match(job.if, /github\.event\.repository\.default_branch/);
  assert.equal(job['timeout-minutes'], 15);
  assert.deepEqual(job.steps.filter(step => step.uses).map(step => step.uses), [
    'actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1',
    'actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1',
    'actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9',
  ]);
  assert.equal(job.steps[0].with['persist-credentials'], false);
  assert.equal(job.steps[0].with.ref, '${{ github.sha }}');
  assert.equal(job.steps[1].with['package-manager-cache'], false);
  assert.deepEqual(job.steps.filter(step => step.run).map(step => step.run),
    ['node scripts/ci-maintenance.mjs "$RUNNER_TEMP/ci-maintenance-report"']);
  assert.equal(job.steps.at(-1).with['retention-days'], 30);
  assert.match(job.steps.at(-1).with.name, /github\.sha.*github\.run_id.*github\.run_attempt/);
});
