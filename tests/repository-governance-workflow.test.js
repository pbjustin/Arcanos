import { describe, expect, it, jest } from '@jest/globals';
import { existsSync, readFileSync } from 'node:fs';
import vm from 'node:vm';
import yaml from 'js-yaml';

const approval = yaml.load(readFileSync('.github/workflows/require-approval.yml', 'utf8'));
const script = approval.jobs['require-approval'].steps[0].with.script;
const head = 'a'.repeat(40);
const review = (state = 'APPROVED', overrides = {}) => ({
  state, commit_id: head, user: { login: 'reviewer', type: 'User' }, ...overrides
});

async function evaluate(reviews, {
  labels = ['autonomy-2'],
  permission = 'write',
  permissionErrors = {},
  freshReviews = reviews,
  initialPr = {},
  currentPr = {},
  pullNumber = 42,
  createStatus = jest.fn(async () => undefined),
} = {}) {
  const failed = jest.fn();
  const paginate = jest.fn(async () => freshReviews).mockResolvedValueOnce(reviews);
  const getPermission = jest.fn(async ({ username }) => {
    if (Object.hasOwn(permissionErrors, username)) {
      throw Object.assign(new Error('Permission lookup failed'), { status: permissionErrors[username] });
    }
    return { data: { permission } };
  });
  const pr = {
    number: pullNumber, state: 'open', labels: labels.map(name => ({ name })),
    user: { login: 'author' }, head: { sha: head }
  };
  const getPr = jest.fn(async () => ({ data: { ...pr, ...currentPr } }))
    .mockResolvedValueOnce({ data: { ...pr, ...initialPr } });
  await vm.runInNewContext(`(async () => { ${script} })()`, {
    process: { env: { PR_NUMBER: String(pullNumber), EXPECTED_HEAD_SHA: head } },
    context: {
      repo: { owner: 'owner', repo: 'repo' }, runId: 1001, serverUrl: 'https://github.example.test',
      payload: { workflow_run: { head_sha: 'b'.repeat(40), pull_requests: [{ number: 99 }] } },
    },
    core: { info: jest.fn(), setFailed: failed },
    github: {
      paginate,
      rest: {
        pulls: { get: getPr, listReviews: jest.fn() },
        repos: { getCollaboratorPermissionLevel: getPermission, createCommitStatus: createStatus },
      },
    },
  });
  return { failed, paginate, getPermission, getPr, createStatus };
}

describe('label-based independent human approval', () => {
  it.each([
    ['missing approval', []],
    ['author approval', [review('APPROVED', { user: { login: 'author', type: 'User' } })]],
    ['bot approval', [review('APPROVED', { user: { login: 'app[bot]', type: 'Bot' } })]],
    ['stale approval', [review('APPROVED', { commit_id: 'b'.repeat(40) })]],
    ['dismissed approval', [review(), review('DISMISSED')]],
    ['changes requested after approval', [review(), review('CHANGES_REQUESTED')]]
  ])('rejects %s', async (_name, reviews) => {
    expect((await evaluate(reviews)).failed).toHaveBeenCalledTimes(1);
  });

  it('accepts a current independent human approval and preserves it after a comment', async () => {
    expect((await evaluate([review(), review('COMMENTED')])).failed).not.toHaveBeenCalled();
  });

  it.each(['read', 'triage', 'none'])('rejects reviewers with %s permission', async permission => {
    expect((await evaluate([review()], { permission })).failed).toHaveBeenCalledTimes(1);
  });

  it.each(['write', 'maintain', 'admin'])('accepts a human reviewer with %s permission', async permission => {
    expect((await evaluate([review()], { permission })).failed).not.toHaveBeenCalled();
  });

  it('continues past an outsider 404 to a valid writer approval', async () => {
    const outsider = review('APPROVED', { user: { login: 'outsider', type: 'User' } });
    const result = await evaluate([outsider, review()], { permissionErrors: { outsider: 404 } });
    expect(result.failed).not.toHaveBeenCalled();
    expect(result.getPermission.mock.calls.map(([args]) => args.username)).toEqual(['outsider', 'reviewer']);
  });

  it('does not count an outsider 404 as approval', async () => {
    const result = await evaluate([review()], { permissionErrors: { reviewer: 404 } });
    expect(result.failed).toHaveBeenCalledTimes(1);
  });

  it.each([403, 429, 500])('keeps permission lookup error %s fatal even after a valid approval', async status => {
    const outsider = review('APPROVED', { user: { login: 'z-outsider', type: 'User' } });
    const createStatus = jest.fn();
    await expect(evaluate([review(), outsider], { permissionErrors: { 'z-outsider': status }, createStatus }))
      .rejects.toMatchObject({ status });
    expect(createStatus).toHaveBeenCalledWith(expect.objectContaining({ sha: head, state: 'error' }));
  });

  it('paginates all reviews and fetches current labels/head rather than using event snapshots', async () => {
    const result = await evaluate([...Array(100).fill(review('COMMENTED')), review()]);
    expect(result.failed).not.toHaveBeenCalled();
    expect(result.paginate).toHaveBeenCalledTimes(2);
    expect(result.getPr).toHaveBeenCalledWith({ owner: 'owner', repo: 'repo', pull_number: 42 });
  });

  it('leaves unlabeled PRs to independent native branch protection', async () => {
    const result = await evaluate([], { labels: [] });
    expect(result.failed).not.toHaveBeenCalled();
    expect(result.paginate).not.toHaveBeenCalled();
    expect(result.createStatus).toHaveBeenCalledWith(expect.objectContaining({
      sha: head, state: 'success', description: 'No label-based approval required.',
    }));
  });

  it.each(['requires-human-approval', 'autonomy-2', 'autonomy-3'])(
    'checks the current fork head when the %s label is present',
    async label => {
      const fork = { head: { sha: head, repo: { id: 200, fork: true } } };
      const options = { labels: [label], initialPr: fork, currentPr: fork };
      const stale = await evaluate([review('APPROVED', { commit_id: 'b'.repeat(40) })], options);
      expect(stale.failed).toHaveBeenCalledTimes(1);
      expect(stale.createStatus).toHaveBeenCalledWith(expect.objectContaining({ sha: head, state: 'failure' }));

      const current = await evaluate([review()], options);
      expect(current.failed).not.toHaveBeenCalled();
      expect(current.createStatus).toHaveBeenCalledWith(expect.objectContaining({
        sha: head, state: 'success', context: 'Require Human Approval / PR #42',
        target_url: 'https://github.example.test/owner/repo/actions/runs/1001',
      }));
    }
  );

  it.each([
    ['head changed', { head: { sha: 'b'.repeat(40) } }],
    ['PR closed', { state: 'closed' }],
    ['approval label removed', { labels: [] }],
    ['PR author changed', { user: { login: 'different-author' } }],
  ])('withholds the status if %s during evaluation', async (_scenario, currentPr) => {
    const result = await evaluate([review()], { currentPr });
    expect(result.createStatus).not.toHaveBeenCalled();
  });

  it('withholds the status if a current-head approval is revoked during evaluation', async () => {
    const result = await evaluate([review()], { freshReviews: [review(), review('DISMISSED')] });
    expect(result.createStatus).not.toHaveBeenCalled();
  });

  it('rechecks mutable labels on repeat signals and keeps same-head PR contexts independent', async () => {
    const approved = await evaluate([review()]);
    const revoked = await evaluate([review(), review('CHANGES_REQUESTED')]);
    const independent = await evaluate([], { pullNumber: 43, labels: [] });
    expect(approved.createStatus).toHaveBeenCalledWith(expect.objectContaining({
      sha: head, state: 'success', context: 'Require Human Approval / PR #42',
    }));
    expect(revoked.createStatus).toHaveBeenCalledWith(expect.objectContaining({
      sha: head, state: 'failure', context: 'Require Human Approval / PR #42',
    }));
    expect(independent.createStatus).toHaveBeenCalledWith(expect.objectContaining({
      sha: head, state: 'success', context: 'Require Human Approval / PR #43',
    }));
  });

  it('runs the pinned inline policy from the trusted signal with only target and status permissions', () => {
    expect(approval.on).toEqual({
      workflow_run: { workflows: ['Pull Request Automation Signal'], types: ['completed'] },
    });
    expect(approval.permissions).toEqual({});
    expect(approval.jobs['resolve-target'].uses).toBe('./.github/workflows/pr-automation-target.yml');
    const publisher = approval.jobs['require-approval'];
    expect(publisher.permissions).toEqual({ 'pull-requests': 'read', statuses: 'write' });
    expect(publisher.steps).toHaveLength(1);
    expect(publisher.steps[0].uses).toMatch(/^actions\/github-script@[a-f0-9]{40}$/u);
    expect(Object.keys(publisher.steps[0].with)).toEqual(['script']);
    expect(publisher.concurrency).toEqual({
      group: 'require-approval-${{ needs.resolve-target.outputs.pr_number }}',
      'cancel-in-progress': false,
    });
    expect(JSON.stringify(approval)).not.toMatch(/secrets\./u);
  });
});

describe('deployment reporting and dependency maintenance', () => {
  it('retires the simulated deployment without removing the authoritative Railway path', () => {
    expect(existsSync('.github/workflows/arcanos-deploy.yml')).toBe(false);
    const railway = yaml.load(readFileSync('.github/workflows/railway-auto-deploy.yml', 'utf8'));
    expect(railway.env.ARCANOS_COORDINATED_WRITER_ROLLOUT_HOLD).toBe('20260830-job-events-worker-budget-v1');
    expect(railway.jobs['deploy-production'].needs).toBe('rollout-policy');
    expect(railway.jobs['deploy-production'].concurrency).toEqual({
      group: 'railway-auto-deploy-production', 'cancel-in-progress': false
    });
    expect(readFileSync('docs/CI_CD.md', 'utf8')).not.toContain('](../.github/workflows/arcanos-deploy.yml)');
  });

  it('groups weekly updates for the owning npm, Python, and Actions dependency surfaces', () => {
    const dependabot = yaml.load(readFileSync('.github/dependabot.yml', 'utf8'));
    expect(dependabot.version).toBe(2);
    expect(dependabot.updates.map(update => update['package-ecosystem'])).toEqual(['npm', 'pip', 'github-actions']);
    expect(dependabot.updates[0].directory).toBe('/');
    expect(dependabot.updates[1].directory).toBe('/daemon-python');
    for (const update of dependabot.updates) {
      expect(update.schedule.interval).toBe('weekly');
      expect(update['open-pull-requests-limit']).toBe(0);
      expect(Object.values(update.groups)).toEqual([{ patterns: ['*'], 'update-types': ['minor', 'patch'] }]);
    }
  });
});
