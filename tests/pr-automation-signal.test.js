import { describe, expect, it, jest } from '@jest/globals';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import yaml from 'js-yaml';

const workflow = path => yaml.load(readFileSync('.github/workflows/' + path, 'utf8'));
const signal = workflow('pr-automation-signal.yml');
const resolver = workflow('pr-automation-target.yml');
const script = resolver.jobs.resolve.steps[0].with.script;
const repository = { id: 1017714023, full_name: 'pbjustin/Arcanos', default_branch: 'main' };
const branch = 'fix/core-learning-diagnostics';
const headSha = 'a'.repeat(40);
const pull = {
  number: 1615, state: 'open', draft: false, labels: [],
  head: { repo: repository, ref: branch, sha: headSha },
  base: { repo: repository, ref: 'main' },
};
const run = {
  id: 12, run_attempt: 2, path: '.github/workflows/pr-automation-signal.yml',
  conclusion: 'success', event: 'pull_request', repository,
  head_repository: { ...repository, owner: { login: 'pbjustin' } },
  head_branch: branch, head_sha: headSha, pull_requests: [pull],
};

async function evaluate({
  source = run, refs = 'refs/heads/main', current = pull, listed = [], link = '', jobs = [],
} = {}) {
  const outputs = {};
  const get = jest.fn(async () => ({ data: current }));
  const list = jest.fn(async () => ({ data: listed, headers: { link } }));
  const listJobs = jest.fn(async () => ({ data: { jobs } }));
  await vm.runInNewContext('(async () => {' + script + '})()', {
    context: {
      eventName: 'workflow_run', ref: refs, repo: { owner: 'pbjustin', repo: 'Arcanos' },
      payload: { action: 'completed', repository, workflow_run: source },
    },
    core: { info: jest.fn(), setOutput: (name, value) => { outputs[name] = value; } },
    github: {
      rest: { pulls: { list, get }, actions: { listJobsForWorkflowRunAttempt: listJobs } },
    },
  });
  return { outputs, get, list, listJobs };
}

describe('credential-free GitHub PR automation wakeups', () => {
  it('signals PR and review changes with no token permissions, checkout, artifacts, or PR inputs', () => {
    expect(signal.on).toEqual({
      pull_request: {
        types: ['opened', 'reopened', 'ready_for_review', 'synchronize', 'labeled',
          'unlabeled', 'converted_to_draft', 'edited', 'closed'],
      },
      pull_request_review: { types: ['submitted', 'edited', 'dismissed'] },
    });
    expect(signal.permissions).toEqual({});
    for (const job of Object.values(signal.jobs)) {
      expect(job.permissions).toBeUndefined();
      expect(job.environment).toBeUndefined();
      expect(job.steps).toEqual([{ run: expect.stringMatching(/^echo '[^']+'$/u) }]);
    }
    expect(resolver.jobs.resolve.permissions).toEqual({ actions: 'read', 'pull-requests': 'read' });
    expect(resolver.jobs.resolve.steps[0].uses).toMatch(/^actions\/github-script@[a-f0-9]{40}$/u);
  });

  it.each([
    ['unexpected path', { ...run, path: '.github/workflows/other.yml' }, 'refs/heads/main'],
    ['wrong repository', { ...run, repository: { id: 5 } }, 'refs/heads/main'],
    ['failed producer', { ...run, conclusion: 'failure' }, 'refs/heads/main'],
    ['unsupported producer event', { ...run, event: 'push' }, 'refs/heads/main'],
    ['untrusted consumer ref', run, 'refs/pull/1615/merge'],
  ])('ignores %s without looking up a PR', async (_name, source, refs) => {
    const result = await evaluate({ source, refs });
    expect(result.outputs).toEqual({});
    expect(result.get).not.toHaveBeenCalled();
    expect(result.list).not.toHaveBeenCalled();
    expect(result.listJobs).not.toHaveBeenCalled();
  });

  it('does not recover an unmatched or ambiguous GitHub-provided PR link', async () => {
    for (const pull_requests of [
      [{ ...pull, head: { ...pull.head, sha: 'b'.repeat(40) } }],
      [pull, { ...pull, number: 42 }],
    ]) {
      const result = await evaluate({ source: { ...run, pull_requests } });
      expect(result.outputs).toEqual({});
      expect(result.list).not.toHaveBeenCalled();
      expect(result.get).not.toHaveBeenCalled();
    }
  });

  it('ignores a linked PR when its live head has moved', async () => {
    const current = { ...pull, head: { ...pull.head, sha: 'b'.repeat(40) } };
    const result = await evaluate({ current });
    expect(result.outputs).toEqual({});
    expect(result.listJobs).not.toHaveBeenCalled();
  });

  it('resolves a unique exact-head fork PR for approval without enabling preview', async () => {
    const fork = { id: 271, owner: { login: 'contributor' } };
    const current = { ...pull, head: { ...pull.head, repo: fork }, labels: [{ name: 'railway-preview' }] };
    const source = { ...run, head_repository: fork, pull_requests: [] };
    const result = await evaluate({ source, current, listed: [pull, current] });
    expect(result.list).toHaveBeenCalledWith({
      owner: 'pbjustin', repo: 'Arcanos', head: 'contributor:' + branch, state: 'all', per_page: 100,
    });
    expect(result.outputs).toEqual({ pr_number: pull.number, head_sha: headSha });
    expect(result.listJobs).not.toHaveBeenCalled();
    const partial = await evaluate({ source, current, listed: [current], link: '<more>; rel="next"' });
    expect(partial.outputs).toEqual({});
  });

  it('only reconciles current opted-in non-draft main PRs in the same repository', async () => {
    const current = { ...pull, labels: [{ name: 'railway-preview' }] };
    const result = await evaluate({ current });
    expect(result.outputs).toEqual({ pr_number: pull.number, head_sha: headSha, preview_action: 'synchronize' });
    expect(result.listJobs).not.toHaveBeenCalled();
    const draft = await evaluate({ current: { ...current, draft: true } });
    expect(draft.outputs.preview_action).toBeUndefined();
  });

  it('uses only the successful teardown marker from the exact signal attempt', async () => {
    const current = { ...pull, state: 'closed' };
    const accepted = { name: 'Signal Railway preview teardown', conclusion: 'success' };
    const skipped = { ...accepted, conclusion: 'skipped' };
    const noAction = await evaluate({ current, jobs: [skipped] });
    expect(noAction.outputs.preview_action).toBeUndefined();
    const teardown = await evaluate({ current, jobs: [accepted] });
    expect(teardown.listJobs).toHaveBeenCalledWith({
      owner: 'pbjustin', repo: 'Arcanos', run_id: 12, attempt_number: 2, per_page: 100,
    });
    expect(teardown.outputs.preview_action).toBe('manual');
  });

  it('never wakes the preview lifecycle from a review or an unrelated non-opted-in run', async () => {
    const review = await evaluate({ source: { ...run, event: 'pull_request_review' },
      current: { ...pull, labels: [{ name: 'railway-preview' }] } });
    expect(review.outputs).toEqual({ pr_number: pull.number, head_sha: headSha });
    expect(review.listJobs).not.toHaveBeenCalled();
    const unlabeled = await evaluate();
    expect(unlabeled.outputs.preview_action).toBeUndefined();
  });
});
