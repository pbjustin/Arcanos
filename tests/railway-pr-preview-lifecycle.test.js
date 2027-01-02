import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import yaml from 'js-yaml';

import {
  GitHubApi,
  RAILWAY_PR_PREVIEW_CONTRACT,
  RailwayGraphqlApi,
  RailwayPrPreviewLifecycleError,
  cleanupRailwayPrPreview,
  decideLifecycleAction,
  discoverRailwayPrPreviewNumbers,
  reconcileRailwayPrPreview,
  runManualDraftPreview,
  bookerAuth0PreviewConfigDigest,
  validateManualDraftPreviewAuthorization,
  validateBasePreviewEnvironment,
  validateLifecycleAuthority,
  validateLifecyclePullRequest,
  validateOwnedPreviewEnvironment,
  validatePreviewDeployment,
} from '../scripts/railway-pr-preview-lifecycle.mjs';

const repositoryRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..'
);
const workflowPath = path.join(
  repositoryRoot,
  '.github',
  'workflows',
  'railway-pr-preview-lifecycle.yml'
);
const reusableWorkflowPath = path.join(
  repositoryRoot,
  '.github',
  'workflows',
  'railway-pr-preview-run.yml'
);

const CONTRACT = RAILWAY_PR_PREVIEW_CONTRACT;
const PR_NUMBER = 1435;
const HEAD_SHA = 'a'.repeat(40);
const HEAD_REF = 'codex/railway-preview-lifecycle-fixture';
const PREVIEW_REGION = 'us-east4-eqdc4a';
const WORKER_DEPLOYMENT_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
const WEB_DEPLOYMENT_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2';
const PREVIEW_ENVIRONMENT_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3';
const LIFECYCLE_SECRET_NAME = 'RAILWAY_PR_PREVIEW_LIFECYCLE_API_TOKEN';

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function pullRequest(overrides = {}) {
  return {
    number: PR_NUMBER,
    state: 'open',
    draft: false,
    base: {
      ref: 'main',
      repo: { full_name: CONTRACT.repository },
    },
    head: {
      ref: HEAD_REF,
      sha: HEAD_SHA,
      repo: { full_name: CONTRACT.repository },
    },
    labels: [{ name: CONTRACT.optInLabel }],
    ...overrides,
  };
}

function deployment({
  id,
  serviceId,
  commitSha = HEAD_SHA,
  status = 'SUCCESS',
  stopped = false,
} = {}) {
  return {
    id,
    projectId: CONTRACT.projectId,
    environmentId: PREVIEW_ENVIRONMENT_ID,
    serviceId,
    status,
    deploymentStopped: stopped,
    meta: {
      repo: CONTRACT.repository,
      commitHash: commitSha,
      configFile: null,
      buildOnly: false,
      reason: 'deploy',
      rootDirectory: null,
      volumeMounts: [],
      propertyFileMapping: {},
      fileServiceManifest: {},
      serviceManifest: {
        build: {
          builder: 'DOCKERFILE',
          dockerfilePath: 'Dockerfile',
          buildCommand: CONTRACT.buildCommand,
          buildEnvironment: 'V3',
          watchPatterns: [],
        },
        deploy: {
          startCommand: CONTRACT.previewStartCommand,
          healthcheckPath: '/readyz',
          healthcheckTimeout: 300,
          drainingSeconds: 60,
          restartPolicyType: 'NEVER',
          restartPolicyMaxRetries: null,
          preDeployCommand: null,
          cronSchedule: null,
          runtime: 'V2',
          numReplicas: 1,
          multiRegionConfig: {
            [PREVIEW_REGION]: { numReplicas: 1 },
          },
          requiredMountPath: null,
        },
      },
    },
  };
}

function serviceNode({ role, activeDeployments = [], latestDeployment = null } = {}) {
  const service = CONTRACT.services[role];
  return {
    id: role === 'worker'
      ? 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1'
      : 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2',
    serviceId: service.id,
    serviceName: service.name,
    environmentId: PREVIEW_ENVIRONMENT_ID,
    deletedAt: null,
    source: { repo: CONTRACT.repository, image: null },
    railwayConfigFile: null,
    usesConfigAsCode: false,
    buildCommand: CONTRACT.buildCommand,
    preDeployCommand: null,
    cronSchedule: null,
    rootDirectory: null,
    dockerfilePath: 'Dockerfile',
    startCommand: CONTRACT.previewStartCommand,
    healthcheckPath: '/readyz',
    healthcheckTimeout: 300,
    drainingSeconds: 60,
    restartPolicyType: 'NEVER',
    restartPolicyMaxRetries: 10,
    latestDeployment,
    activeDeployments,
    domains: {
      serviceDomains: [{
        id: role === 'worker'
          ? 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1'
          : 'cccccccc-cccc-4ccc-8ccc-ccccccccccc2',
        domain: role === 'worker'
          ? `arcanos-worker-${CONTRACT.environmentPrefix}${PR_NUMBER}.up.railway.app`
          : `arcanos-v2-${CONTRACT.environmentPrefix}${PR_NUMBER}.up.railway.app`,
        environmentId: PREVIEW_ENVIRONMENT_ID,
        serviceId: service.id,
        deletedAt: null,
        syncStatus: 'ACTIVE',
      }],
      customDomains: [],
    },
  };
}

function environment({
  triggers = [],
  workerActive = [],
  webActive = [],
  workerLatest = null,
  webLatest = null,
  overrides = {},
} = {}) {
  return {
    id: PREVIEW_ENVIRONMENT_ID,
    name: `${CONTRACT.environmentPrefix}${PR_NUMBER}`,
    projectId: CONTRACT.projectId,
    isEphemeral: true,
    deletedAt: null,
    sourceEnvironment: { id: CONTRACT.baseEnvironmentId },
    meta: null,
    config: {
      groups: {
        [CONTRACT.serviceGroupId]: {
          color: 'blue',
          icon: null,
          isCollapsed: false,
          name: 'arcanos',
        },
      },
      privateNetworkDisabled: false,
      services: {
        [CONTRACT.services.worker.id]: {
          build: { builder: 'DOCKERFILE', dockerfilePath: 'Dockerfile', buildCommand: CONTRACT.buildCommand },
          deploy: {
            startCommand: CONTRACT.previewStartCommand, healthcheckPath: '/readyz', healthcheckTimeout: 300,
            drainingSeconds: 60, restartPolicyType: 'NEVER',
            multiRegionConfig: {
              [PREVIEW_REGION]: { numReplicas: 1 },
            },
          },
          groupId: CONTRACT.serviceGroupId,
          networking: {},
          source: {
            branch: HEAD_REF,
            checkSuites: false,
            repo: CONTRACT.repository,
          },
          variables: {
            ARCANOS_PROCESS_KIND: { value: 'worker' },
          },
        },
        [CONTRACT.services.web.id]: {
          build: { builder: 'DOCKERFILE', dockerfilePath: 'Dockerfile', buildCommand: CONTRACT.buildCommand },
          deploy: {
            startCommand: CONTRACT.previewStartCommand, healthcheckPath: '/readyz', healthcheckTimeout: 300,
            drainingSeconds: 60, restartPolicyType: 'NEVER',
            multiRegionConfig: {
              [PREVIEW_REGION]: { numReplicas: 1 },
            },
          },
          groupId: CONTRACT.serviceGroupId,
          networking: {},
          source: {
            branch: HEAD_REF,
            checkSuites: false,
            repo: CONTRACT.repository,
          },
          variables: {
            ARCANOS_PROCESS_KIND: { value: 'web' },
          },
        },
      },
      sharedVariables: {},
    },
    deploymentTriggers: {
      edges: triggers.map(node => ({ node })),
      pageInfo: { hasNextPage: false, endCursor: null },
    },
    serviceInstances: {
      edges: [
        { node: serviceNode({ role: 'worker', activeDeployments: workerActive, latestDeployment: workerLatest }) },
        { node: serviceNode({ role: 'web', activeDeployments: webActive, latestDeployment: webLatest }) },
      ],
      pageInfo: { hasNextPage: false, endCursor: null },
    },
    volumeInstances: {
      edges: [],
      pageInfo: { hasNextPage: false, endCursor: null },
    },
    ...overrides,
  };
}

function baseEnvironment() {
  const base = environment();
  base.iacPartials = { 'service.ARCANOS Worker': 'arcanos-app', 'service.ARCANOS V2': 'arcanos-app' };
  base.id = CONTRACT.baseEnvironmentId;
  base.name = CONTRACT.baseEnvironmentName;
  base.isEphemeral = false;
  base.sourceEnvironment = { id: CONTRACT.baseSourceEnvironmentId };
  for (const [role, service] of Object.entries(CONTRACT.services)) {
    const serviceConfig = base.config.services[service.id];
    serviceConfig.source = { branch: 'main', repo: CONTRACT.repository };
    const node = base.serviceInstances.edges.find(
      edge => edge.node.serviceId === service.id
    ).node;
    node.id = service.baseInstanceId;
    node.environmentId = CONTRACT.baseEnvironmentId;
    node.railwayConfigFile = '';
    serviceConfig.configFile = '';
    node.domains.serviceDomains[0].environmentId = CONTRACT.baseEnvironmentId;
    node.domains.serviceDomains[0].domain = role === 'worker'
      ? 'arcanos-worker-pr-preview-base-20260812.up.railway.app'
      : 'arcanos-v2-pr-preview-base-20260812.up.railway.app';
  }
  return base;
}

describe('Railway PR preview lifecycle workflow', () => {
  const workflow = fs.readFileSync(workflowPath, 'utf8').replaceAll('\r\n', '\n');
  const parsed = yaml.load(workflow);
  const reusableWorkflow = fs
    .readFileSync(reusableWorkflowPath, 'utf8')
    .replaceAll('\r\n', '\n');
  const reusable = yaml.load(reusableWorkflow);

  it('keeps the scoped dispatch and scheduled convergence paths', () => {
    expect(workflow).toContain('repository_dispatch:');
    expect(parsed.on.workflow_dispatch.inputs.authorization_json.required).toBe(true);
    expect(workflow).toContain('railway_pr_preview_reconcile');
    expect(workflow).toContain("cron: '23 */6 * * *'");
    expect(reusableWorkflow).toContain('railway-preview');
    expect(parsed.concurrency['cancel-in-progress']).toBe(false);
    expect(parsed.concurrency.group).toContain('railway-pr-preview-lifecycle-');
    const eventLifecycle = parsed.jobs['run-event-preview-lifecycle'];
    expect(eventLifecycle.if).toBe(
      "github.repository == 'pbjustin/Arcanos' && github.event_name == 'repository_dispatch'"
    );
    expect(eventLifecycle.uses).toBe(
      './.github/workflows/railway-pr-preview-run.yml'
    );
    expect(eventLifecycle.with).toEqual({
      pr_number: '${{ github.event.client_payload.pr_number }}',
      event_action: 'manual',
      event_label_name: '',
      event_head_sha: '',
    });
    expect(eventLifecycle.secrets).toEqual({
      [LIFECYCLE_SECRET_NAME]: '${{ secrets.RAILWAY_PR_PREVIEW_LIFECYCLE_API_TOKEN }}',
    });
    const scheduled = parsed.jobs['reconcile-scheduled-previews'];
    expect(scheduled.strategy['fail-fast']).toBe(false);
    expect(scheduled.strategy['max-parallel']).toBe(2);
    expect(scheduled.concurrency.group).toContain('matrix.pr_number');
    expect(scheduled.uses).toBe('./.github/workflows/railway-pr-preview-run.yml');
    expect(scheduled.secrets).toEqual({
      [LIFECYCLE_SECRET_NAME]: '${{ secrets.RAILWAY_PR_PREVIEW_LIFECYCLE_API_TOKEN }}',
    });
    expect(reusable.on.workflow_call.secrets[LIFECYCLE_SECRET_NAME]).toEqual({
      required: true,
    });
    expect(workflow).not.toContain('secrets: inherit');
  });

  it('admits a trusted completion through the read-only resolver before taking the shared preview lock', () => {
    expect(parsed.on.pull_request_target).toBeUndefined();
    expect(parsed.on.pull_request).toBeUndefined();
    expect(parsed.on.workflow_run).toEqual({
      workflows: ['Pull Request Automation Signal'],
      types: ['completed'],
    });
    expect(parsed.concurrency.group).toContain("format('signal-{0}', github.run_id)");
    expect(parsed.concurrency.group).toContain('github.event.client_payload.pr_number');
    expect(parsed.concurrency.group).not.toContain('needs.');

    const resolver = parsed.jobs['resolve-preview-target'];
    expect(resolver.uses).toBe('./.github/workflows/pr-automation-target.yml');
    expect(resolver.if).toBe([
      "github.repository == 'pbjustin/Arcanos'",
      "&& github.ref == 'refs/heads/main'",
      "&& github.event_name == 'workflow_run'",
      "&& github.event.workflow_run.event == 'pull_request'",
      "&& github.event.workflow_run.conclusion == 'success'",
    ].join(' '));
    expect(resolver.permissions).toEqual({ actions: 'read', 'pull-requests': 'read' });
    expect(resolver.secrets).toBeUndefined();
    expect(resolver.environment).toBeUndefined();

    const signal = parsed.jobs['run-signal-preview-lifecycle'];
    expect(signal.needs).toBe('resolve-preview-target');
    expect(signal.if).toBe([
      "needs.resolve-preview-target.result == 'success'",
      "&& needs.resolve-preview-target.outputs.pr_number != ''",
      "&& needs.resolve-preview-target.outputs.head_sha != ''",
      "&& (needs.resolve-preview-target.outputs.preview_action == 'synchronize'",
      "|| needs.resolve-preview-target.outputs.preview_action == 'manual')",
    ].join(' '));
    expect(signal.concurrency).toEqual({
      group: 'railway-pr-preview-lifecycle-${{ needs.resolve-preview-target.outputs.pr_number }}',
      'cancel-in-progress': false,
    });
    expect(signal.uses).toBe(parsed.jobs['run-event-preview-lifecycle'].uses);
    expect(signal.permissions).toEqual(parsed.jobs['run-event-preview-lifecycle'].permissions);
    expect(signal.secrets).toEqual(parsed.jobs['run-event-preview-lifecycle'].secrets);
    expect(signal.with).toEqual({
      pr_number: "${{ fromJSON(needs.resolve-preview-target.outputs.pr_number || '0') }}",
      event_action: '${{ needs.resolve-preview-target.outputs.preview_action }}',
      event_label_name: '',
      event_head_sha: '${{ needs.resolve-preview-target.outputs.head_sha }}',
    });
  });

  it('keeps PR code away from the dedicated Railway credential', () => {
    const lifecycle = reusable.jobs.lifecycle;
    const tokenSteps = lifecycle.steps.filter(
      step => step.env?.RAILWAY_API_TOKEN !== undefined
    );
    expect(tokenSteps).toHaveLength(1);
    expect(tokenSteps[0].env.RAILWAY_API_TOKEN).toBe(
      '${{ secrets.RAILWAY_PR_PREVIEW_LIFECYCLE_API_TOKEN }}'
    );
    expect(lifecycle.environment).toBe('railway-pr-preview-lifecycle');
    expect(lifecycle.env?.RAILWAY_API_TOKEN).toBeUndefined();
    const lifecycleSource = reusableWorkflow.slice(
      reusableWorkflow.indexOf('  lifecycle:\n'),
      reusableWorkflow.indexOf('\n  preview-e2e:', reusableWorkflow.indexOf('  lifecycle:\n'))
    );
    expect(lifecycleSource).toContain('ref: ${{ github.workflow_sha }}');
    expect(lifecycleSource).toContain('persist-credentials: false');
    expect(lifecycleSource).not.toContain('head-evidence');
    expect(lifecycleSource).not.toContain('npm install');
    expect(lifecycleSource).not.toContain('npm ci');
    expect(lifecycleSource).not.toContain('railway up');
    const discovery = parsed.jobs['discover-scheduled-previews'];
    expect(discovery.environment).toBe('railway-pr-preview-lifecycle');
    expect(discovery.steps.filter(
      step => step.env?.RAILWAY_API_TOKEN !== undefined
    )).toHaveLength(1);
    for (const job of Object.values(reusable.jobs)) {
      const serialized = JSON.stringify(job);
      expect(!(serialized.includes('RAILWAY_API_TOKEN')
        && serialized.includes('head-evidence'))).toBe(true);
    }
  });

  it('runs the trusted sealed harness against a Railway-secret-free head checkout', () => {
    const e2e = reusable.jobs['preview-e2e'];
    expect(e2e.permissions).toEqual({ contents: 'read' });
    expect(e2e.steps.some(step =>
      step.with?.ref === '${{ needs.lifecycle.outputs.head_sha }}'
      && step.with?.path === 'head-evidence'
      && step.with?.['persist-credentials'] === false)).toBe(true);
    expect(e2e.steps.some(step =>
      step.with?.ref === '${{ github.workflow_sha }}'
      && step.with?.path === 'trusted'
      && step.with?.['persist-credentials'] === false)).toBe(true);
    expect(e2e.steps.some(step =>
      String(step.run ?? '').includes('trusted/scripts/native-pr-preview-e2e.mjs')
      && String(step.run).includes('--git-evidence-root')
      && String(step.run).includes('head-evidence')
      && String(step.run).includes('--execute')
      && String(step.run).includes('--allow-network'))).toBe(true);
    expect(JSON.stringify(e2e)).not.toContain('RAILWAY_API_TOKEN');
    expect(JSON.stringify(e2e)).not.toContain('RAILWAY_PR_PREVIEW_LIFECYCLE_API_TOKEN');
  });

  it('publishes a narrowly scoped head status without Railway authority or PR checkout', () => {
    const reporter = reusable.jobs['report-preview-status'];
    expect(reporter.permissions.statuses).toBe('write');
    expect(reporter.permissions['pull-requests']).toBe('read');
    expect(JSON.stringify(reporter)).not.toContain('RAILWAY_API_TOKEN');
    expect(reporter.steps.some(step => step.uses?.startsWith('actions/checkout@'))).toBe(true);
    expect(reporter.steps.find(step => step.uses?.startsWith('actions/checkout@'))?.with?.ref).toBe(
      '${{ github.workflow_sha }}'
    );
    expect(reporter.steps.some(step =>
      String(step.run ?? '').includes('report-status'))).toBe(true);
  });
});

describe('owner-authorized manual Booker draft preview', () => {
  const clock = Date.UTC(2026, 9, 23);
  const scriptDigest = 'b'.repeat(64);
  const identity = { controllerSha: HEAD_SHA, controllerScriptSha256: scriptDigest };
  const authorization = () => ({ version: 1, repository: CONTRACT.repository, prNumber: 1566,
    headSha: HEAD_SHA, baseSha: 'c'.repeat(40), controllerSha: HEAD_SHA,
    controllerScriptSha256: scriptDigest, issuedAt: new Date(clock).toISOString(),
    expiresAt: new Date(clock + 60_000).toISOString() });
  const draft = () => pullRequest({ number: 1566, draft: true, labels: [],
    head: { ref: 'feat/backstage-booker-mcp', sha: HEAD_SHA, repo: { full_name: CONTRACT.repository } },
    base: { ref: 'main', sha: 'c'.repeat(40), repo: { full_name: CONTRACT.repository } } });
  const ownerSubject = 'auth0|offline-booker-owner';
  const auth0Authorization = (patch = {}) => {
    const binding = { profile: 'auth0-discovery-v1', attemptId: 'a12bc3',
      ownerSubjectSha256: createHash('sha256').update(ownerSubject).digest('hex') };
    return { ...authorization(), ...binding, configDigest: bookerAuth0PreviewConfigDigest(binding), ...patch };
  };

  it('separates the scoped credential, credential-free verifier, and always-run receipt cleanup jobs', () => {
    const workflow = yaml.load(fs.readFileSync(workflowPath, 'utf8'));
    const deploy = workflow.jobs['manual-booker-deploy'], verify = workflow.jobs['manual-booker-verify'];
    const cleanup = workflow.jobs['manual-booker-cleanup'];
    for (const expected of ["github.event_name == 'workflow_dispatch'", "github.actor == 'pbjustin'",
      "github.triggering_actor == 'pbjustin'", "github.event.sender.login == 'pbjustin'",
      "github.ref == 'refs/heads/feat/backstage-booker-mcp'", 'github.run_attempt == 1']) {
      expect(deploy.if).toContain(expected);
    }
    expect(deploy.environment).toBe('railway-pr-preview-lifecycle');
    expect(deploy.permissions).toEqual({ actions: 'read', contents: 'read', 'pull-requests': 'read' });
    const credentialSteps = deploy.steps.filter(step => step.env?.RAILWAY_API_TOKEN);
    expect(credentialSteps).toHaveLength(1);
    expect(credentialSteps[0].run).toContain('railway-pr-preview-lifecycle.mjs manual-draft');
    expect(credentialSteps[0].run).not.toMatch(/npm|booker-mcp-preview-e2e/);
    expect(JSON.stringify(verify)).not.toContain('secrets.');
    expect(verify.permissions).toEqual({ contents: 'read' });
    expect(verify.steps.find(step => step.run?.includes('npm ci')).run)
      .toContain('env -i PATH="$PATH" HOME="$RUNNER_TEMP" LANG=C LC_ALL=C npm ci --ignore-scripts');
    expect(verify.steps.find(step => step.run?.includes('booker-mcp-preview-e2e')).run)
      .toContain('--total-timeout-ms 120000 --execute --allow-network');
    expect(cleanup.if).toContain('always()');
    expect(cleanup.needs).toEqual(['manual-booker-deploy', 'manual-booker-verify']);
    expect(cleanup.steps.find(step => step.env?.RAILWAY_API_TOKEN).run).toContain('--deployment');
    expect(workflow.concurrency.group).toContain("github.event_name == 'workflow_dispatch' && '1566'");
    expect(workflow.jobs['run-event-preview-lifecycle'].if).not.toContain('workflow_dispatch');
    expect(credentialSteps[0].env.ARCANOS_PREVIEW_BOOKER_AUTH0_OWNER_SUBJECT)
      .toBe('${{ secrets.RAILWAY_PREVIEW_BOOKER_AUTH0_OWNER_SUBJECT }}');
    expect(JSON.stringify(deploy.outputs)).not.toContain('OWNER_SUBJECT');
    expect(JSON.stringify(verify)).not.toContain('OWNER_SUBJECT');
    expect(JSON.stringify(cleanup)).not.toContain('OWNER_SUBJECT');
    for (const step of verify.steps.filter(step => step.run?.includes('npm ci') || step.run?.includes('booker-mcp-preview-e2e'))) {
      expect(step.if).toContain("profile != 'auth0-discovery-v1'");
    }
    const hold = verify.steps.find(step => step.run?.includes('sleep 1800'));
    expect(hold.if).toContain("profile == 'auth0-discovery-v1'");
    expect(verify['timeout-minutes']).toBe(40);
  });

  it('verifies local owner authentication and admin permission without accepting a bot token', async () => {
    const requested = [];
    const api = new GitHubApi({ token: 'test-github-owner-token', fetchImpl: async url => {
      requested.push(new URL(url).pathname);
      return jsonResponse(url.endsWith('/user') ? { login: 'pbjustin' }
        : { user: { login: 'pbjustin' }, permission: 'admin' });
    } });
    await api.readManualPreviewOwner();
    expect(requested).toEqual(['/user', '/repos/pbjustin/Arcanos/collaborators/pbjustin/permission']);
    const bot = new GitHubApi({ token: 'test-github-owner-token', fetchImpl: async () => jsonResponse({ login: 'github-actions[bot]' }) });
    await expect(bot.readManualPreviewOwner()).rejects.toThrow('RAILWAY_PR_PREVIEW_MANUAL_OWNER_REQUIRED');
  });

  it.each([{}, { actor: { login: 'other' } }, { head_sha: 'd'.repeat(40) }, { event: 'pull_request' },
    { run_attempt: 2 }, { status: 'completed' }, { head_branch: 'main' }, { triggering_actor: { login: 'other' } }])(
    'uses fresh exact workflow-run authority for Actions bot credentials and rejects drift %j', async patch => {
      const context = { actor: 'pbjustin', triggeringActor: 'pbjustin', eventName: 'workflow_dispatch', runId: '1234',
        runAttempt: '1', controllerSha: HEAD_SHA,
        workflowRef: `${CONTRACT.repository}/.github/workflows/railway-pr-preview-lifecycle.yml@refs/heads/feat/backstage-booker-mcp` };
      const run = { actor: { login: 'pbjustin' }, triggering_actor: { login: 'pbjustin' }, event: 'workflow_dispatch',
        run_attempt: 1, status: 'in_progress', head_sha: HEAD_SHA, head_branch: 'feat/backstage-booker-mcp',
        path: '.github/workflows/railway-pr-preview-lifecycle.yml', repository: { full_name: CONTRACT.repository }, ...patch };
      const api = new GitHubApi({ token: 'test-github-actions-token', manualOwnerContext: context,
        fetchImpl: async url => { expect(new URL(url).pathname).toBe('/repos/pbjustin/Arcanos/actions/runs/1234'); return jsonResponse(run); } });
      if (Object.keys(patch).length) await expect(api.readManualPreviewOwner()).rejects.toThrow('RAILWAY_PR_PREVIEW_MANUAL_OWNER_REQUIRED');
      else await expect(api.readManualPreviewOwner()).resolves.toBeUndefined();
    });
  const fixture = () => {
    let currentTime = clock, target = null, owner = true, observed = draft();
    const calls = [], receipts = [];
    const railway = {
      async validateAuthority() { calls.push('authority'); },
      async readBaseEnvironment() { return {}; }, validateBaseEnvironment() {},
      async listEnvironments() { return target ? [target] : []; },
      async createEnvironment(input) {
        calls.push('create');
        target = JSON.parse(JSON.stringify(environment()).replaceAll(String(PR_NUMBER), '1566')
          .replaceAll(HEAD_REF, 'feat/backstage-booker-mcp'));
        const oldName = target.name;
        target.name = input.name;
        for (const edge of target.serviceInstances.edges) {
          for (const domain of edge.node.domains.serviceDomains) domain.domain = domain.domain.replace(oldName, input.name);
        }
        return target;
      },
      async readEnvironment() { return target; },
      async removeAndVerifyTriggers() { calls.push('triggers'); },
      configureManualBookerAuth0: RailwayGraphqlApi.prototype.configureManualBookerAuth0,
      async graphql(_query, { input }) {
        calls.push(input.name.endsWith('DISCOVERY') ? 'configure:mode' : 'configure:owner');
        expect(input).toMatchObject({ projectId: CONTRACT.projectId, environmentId: PREVIEW_ENVIRONMENT_ID,
          serviceId: CONTRACT.services.web.id, skipDeploys: true });
        target.config.services[input.serviceId].variables[input.name] = { value: input.value };
        return { variableUpsert: true };
      },
      async deployExact({ serviceId }) {
        const role = serviceId === CONTRACT.services.worker.id ? 'worker' : 'web';
        calls.push(`deploy:${role}`);
        const item = deployment({ id: role === 'worker' ? WORKER_DEPLOYMENT_ID : WEB_DEPLOYMENT_ID, serviceId });
        const node = target.serviceInstances.edges.find(edge => edge.node.serviceId === serviceId).node;
        node.latestDeployment = item; node.activeDeployments = [item];
        return item.id;
      },
      async waitForDeployment({ serviceId }) {
        return target.serviceInstances.edges.find(edge => edge.node.serviceId === serviceId).node.latestDeployment;
      },
      async readReadiness({ role }) { return { ready: true, processKind: role, prNumber: 1566,
        sourceCommit: HEAD_SHA, mode: role === 'worker' ? 'passive-pr-preview' : 'native-pr-application-e2e-v1',
        applicationImported: true, fixturesSealed: true, protectedEffectsEnabled: false,
        protectsMaliciousPr: false, requiresPlatformSecretIsolationForUntrustedCode: true }; },
      async deleteAndVerifyEnvironment(item) { expect(item.id).toBe(PREVIEW_ENVIRONMENT_ID); calls.push('delete'); target = null; },
    };
    const github = { async readManualPreviewOwner() {
      if (!owner) throw new Error('RAILWAY_PR_PREVIEW_MANUAL_OWNER_REQUIRED');
      calls.push('owner');
    }, async readPullRequest() { return observed; } };
    return { railway, github, calls, receipts, now: () => currentTime,
      expire() { currentTime += 60_001; }, changeOwner() { owner = false; }, changePr(patch) { observed = { ...observed, ...patch }; },
      onReceipt(item) { receipts.push(item); }, get target() { return target; } };
  };

  it.each([
    ['other PR', { prNumber: 1558 }], ['unreviewed controller', { controllerSha: 'd'.repeat(40) }],
    ['changed candidate', { headSha: 'd'.repeat(40) }], ['changed script', { controllerScriptSha256: 'd'.repeat(64) }],
    ['extra authority', { allowProduction: true }], ['future issue', { issuedAt: new Date(clock + 1).toISOString() }],
    ['too long', { expiresAt: new Date(clock + 7_200_001).toISOString() }],
  ])('rejects %s before provider access', (_name, patch) => {
    expect(() => validateManualDraftPreviewAuthorization({ ...authorization(), ...patch }, identity, { now: () => clock })).toThrow();
  });

  it('keeps ordinary manual events ineligible while explicit immutable draft authorization deploys worker first', async () => {
    expect(decideLifecycleAction({ eventAction: 'manual', pullRequest: validateLifecyclePullRequest(draft(), 1566) })).toBe('cleanup');
    const f = fixture();
    const receipt = await runManualDraftPreview({ action: 'reconcile', authorization: authorization(), identity, ...f });
    expect(receipt).toMatchObject({ status: 'VERIFIED', environmentId: PREVIEW_ENVIRONMENT_ID,
      headSha: HEAD_SHA, workerDeploymentId: WORKER_DEPLOYMENT_ID, webDeploymentId: WEB_DEPLOYMENT_ID });
    expect(f.calls.filter(call => call.startsWith('deploy:'))).toEqual(['deploy:worker', 'deploy:web']);
    expect(f.receipts[0].environmentId).toBe(PREVIEW_ENVIRONMENT_ID);
    expect(Object.isFrozen(f.receipts[0])).toBe(true);
    const second = await runManualDraftPreview({ action: 'cleanup', authorization: authorization(), identity, ...f, deploymentReceipt: receipt });
    expect(second).toMatchObject({ status: 'VERIFIED', deleted: true });
    expect(f.target).toBeNull();
  });

  it.each([{ number: 1558 }, { draft: false }, { head: { ...draft().head, sha: 'd'.repeat(40) } },
    { head: { ...draft().head, ref: 'other' } }, { base: { ...draft().base, sha: 'd'.repeat(40) } }])(
    'rejects fresh PR drift without mutation: %j', async patch => {
      const f = fixture(); f.changePr(patch);
      await expect(runManualDraftPreview({ action: 'reconcile', authorization: authorization(), identity, ...f })).rejects.toThrow();
      expect(f.calls).not.toContain('create');
    });

  it('rejects owner loss and expired authorization before creation', async () => {
    for (const change of ['changeOwner', 'expire']) {
      const f = fixture(); f[change]();
      await expect(runManualDraftPreview({ action: 'reconcile', authorization: authorization(), identity, ...f })).rejects.toThrow();
      expect(f.calls).not.toContain('create');
    }
  });

  it('preserves synchronous base validation failure before creating resources or receipts', async () => {
    const f = fixture();
    const unhandled = [];
    const observeUnhandled = error => unhandled.push(error);
    process.on('unhandledRejection', observeUnhandled);
    f.railway.validateBaseEnvironment = function () {
      expect(this).toBe(f.railway);
      throw new RailwayPrPreviewLifecycleError('RAILWAY_PR_PREVIEW_BASE_MISMATCH');
    };
    try {
      await expect(runManualDraftPreview({ action: 'reconcile', authorization: authorization(), identity, ...f }))
        .rejects.toThrow('RAILWAY_PR_PREVIEW_BASE_MISMATCH');
      await new Promise(resolve => setImmediate(resolve));
      expect(f.calls.some(call => call === 'create' || call.startsWith('deploy:'))).toBe(false);
      expect(f.receipts).toEqual([]);
      expect(unhandled).toEqual([]);
    } finally {
      process.removeListener('unhandledRejection', observeUnhandled);
    }
  });

  it('never adopts an existing environment and cleans only its receipt after expiry or source drift', async () => {
    const f = fixture();
    const receipt = await runManualDraftPreview({ action: 'reconcile', authorization: authorization(), identity, ...f });
    await expect(runManualDraftPreview({ action: 'reconcile', authorization: authorization(), identity, ...f }))
      .rejects.toThrow('RAILWAY_PR_PREVIEW_MANUAL_EXISTING_ENVIRONMENT');
    f.expire(); f.changePr({ draft: false });
    await expect(runManualDraftPreview({ action: 'cleanup', authorization: authorization(), identity, ...f,
      deploymentReceipt: { ...receipt, environmentId: CONTRACT.productionEnvironmentId } }))
      .rejects.toThrow('RAILWAY_PR_PREVIEW_MANUAL_RECEIPT_INVALID');
    expect(f.calls).not.toContain('delete');
    await expect(runManualDraftPreview({ action: 'cleanup', authorization: authorization(), identity, ...f, deploymentReceipt: receipt }))
      .resolves.toMatchObject({ status: 'VERIFIED', deleted: true });
  });

  it('retains create ownership when expiry prevents a later deployment', async () => {
    const f = fixture();
    await expect(runManualDraftPreview({ action: 'reconcile', authorization: authorization(), identity, ...f,
      onReceipt(receipt) { f.onReceipt(receipt); f.expire(); } }))
      .rejects.toThrow('RAILWAY_PR_PREVIEW_MANUAL_AUTHORIZATION_EXPIRED');
    expect(f.calls).not.toContain('deploy:worker');
    expect(f.receipts[0]).toMatchObject({ status: 'NOT_VERIFIED', environmentId: PREVIEW_ENVIRONMENT_ID });
  });

  it('binds the Auth0 profile to fresh attempt domains and configures only the owned web before worker-first deploy', async () => {
    const f = fixture();
    const input = auth0Authorization();
    const receipt = await runManualDraftPreview({ action: 'reconcile', authorization: input, identity, ...f, ownerSubject });
    expect(receipt).toMatchObject({ status: 'VERIFIED', profile: 'auth0-discovery-v1', attemptId: 'a12bc3',
      environmentName: 'pr-a12bc3-1566', configDigest: input.configDigest, ownerSubjectSha256: input.ownerSubjectSha256,
      webBaseUrl: 'https://arcanos-v2-pr-a12bc3-1566.up.railway.app',
      workerBaseUrl: 'https://arcanos-worker-pr-a12bc3-1566.up.railway.app' });
    expect(f.calls.filter(call => /^(configure:|deploy:)/u.test(call)))
      .toEqual(['configure:mode', 'configure:owner', 'deploy:worker', 'deploy:web']);
    expect(f.target.config.services[CONTRACT.services.worker.id].variables).toEqual({ ARCANOS_PROCESS_KIND: { value: 'worker' } });
    expect(Object.keys(f.target.config.services[CONTRACT.services.web.id].variables).sort()).toEqual([
      'ARCANOS_PREVIEW_BOOKER_AUTH0_DISCOVERY', 'ARCANOS_PREVIEW_BOOKER_AUTH0_OWNER_SUBJECT', 'ARCANOS_PROCESS_KIND',
    ]);
    expect(JSON.stringify(f.receipts)).not.toContain(ownerSubject);
    await expect(runManualDraftPreview({ action: 'reconcile', authorization: input, identity, ...f, ownerSubject }))
      .rejects.toThrow('RAILWAY_PR_PREVIEW_MANUAL_EXISTING_ENVIRONMENT');
    f.expire(); f.changePr({ draft: false });
    await expect(runManualDraftPreview({ action: 'cleanup', authorization: input, identity, ...f, deploymentReceipt: receipt }))
      .resolves.toMatchObject({ deleted: true, status: 'VERIFIED' });
  });

  it.each([
    { attemptId: '676861' }, { attemptId: 'abc' }, { attemptId: 'A12BC3' }, { attemptId: 123456 }, { ownerSubjectSha256: 'bad' },
    { configDigest: 'd'.repeat(64) }, { profile: 'unknown' }, { rawOwner: ownerSubject },
  ])('rejects an invalid Auth0 binding before platform access: %j', patch => {
    expect(() => validateManualDraftPreviewAuthorization(auth0Authorization(patch), identity, { now: () => clock })).toThrow();
  });

  it.each([undefined, '', 'auth0|unapproved-owner', ' padded ', 'bad\nsubject'])(
    'rejects a missing or unapproved private owner before any platform operation', async value => {
      const f = fixture();
      await expect(runManualDraftPreview({ action: 'reconcile', authorization: auth0Authorization(), identity, ...f,
        ownerSubject: value })).rejects.toThrow('RAILWAY_PR_PREVIEW_MANUAL_AUTH0_CONFIG_INVALID');
      expect(f.calls).toEqual([]);
    });

  it('rejects former hosts and profile-less ownership validation of the new profile', async () => {
    const f = fixture(), input = auth0Authorization();
    await runManualDraftPreview({ action: 'reconcile', authorization: input, identity, ...f, ownerSubject });
    const snapshot = validateManualDraftPreviewAuthorization(input, identity, { now: () => clock });
    expect(() => validateOwnedPreviewEnvironment(f.target, { prNumber: 1566, headRef: 'feat/backstage-booker-mcp' })).toThrow();
    const domain = f.target.serviceInstances.edges[0].node.domains.serviceDomains[0];
    domain.domain = 'arcanos-worker-pr-676861-1566.up.railway.app';
    expect(() => validateOwnedPreviewEnvironment(f.target, { prNumber: 1566, headRef: 'feat/backstage-booker-mcp',
      manualAuthorization: snapshot, requireAuth0Config: true })).toThrow('RAILWAY_PR_PREVIEW_OWNERSHIP_MISMATCH');
  });

  it.each(['missing-owner', 'worker-owner', 'wrong-owner', 'provider-secret', 'shared-owner'])(
    'refuses deployment when Auth0 configuration is incomplete or crosses isolation: %s', async mode => {
      const f = fixture();
      f.railway.configureManualBookerAuth0 = async function () {
        const variables = f.target.config.services[CONTRACT.services.web.id].variables;
        variables.ARCANOS_PREVIEW_BOOKER_AUTH0_DISCOVERY = { value: 'v1' };
        if (mode !== 'missing-owner') variables.ARCANOS_PREVIEW_BOOKER_AUTH0_OWNER_SUBJECT = { value: ownerSubject };
        if (mode === 'worker-owner') f.target.config.services[CONTRACT.services.worker.id].variables
          .ARCANOS_PREVIEW_BOOKER_AUTH0_OWNER_SUBJECT = { value: ownerSubject };
        if (mode === 'wrong-owner') variables.ARCANOS_PREVIEW_BOOKER_AUTH0_OWNER_SUBJECT = { value: 'auth0|wrong' };
        if (mode === 'provider-secret') variables.OPENAI_API_KEY = { value: 'offline-forbidden' };
        if (mode === 'shared-owner') f.target.config.sharedVariables.owner = { value: ownerSubject };
      };
      await expect(runManualDraftPreview({ action: 'reconcile', authorization: auth0Authorization(), identity, ...f, ownerSubject }))
        .rejects.toThrow('RAILWAY_PR_PREVIEW_OWNERSHIP_MISMATCH');
      expect(f.calls.filter(call => call.startsWith('deploy:'))).toEqual([]);
    });

  it.each(['mode', 'owner'])('cleans a receipt-owned strict partial config after the %s write fails', async failure => {
    const f = fixture(), input = auth0Authorization();
    const write = f.railway.graphql.bind(f.railway);
    f.railway.graphql = async (query, variables) => {
      if (variables.input.name.endsWith(failure === 'mode' ? 'DISCOVERY' : 'OWNER_SUBJECT')) {
        throw new RailwayPrPreviewLifecycleError('RAILWAY_PR_PREVIEW_MANUAL_AUTH0_CONFIG_FAILED');
      }
      return write(query, variables);
    };
    await expect(runManualDraftPreview({ action: 'reconcile', authorization: input, identity, ...f, ownerSubject }))
      .rejects.toThrow('RAILWAY_PR_PREVIEW_MANUAL_AUTH0_CONFIG_FAILED');
    expect(f.calls.filter(call => call.startsWith('deploy:'))).toEqual([]);
    const receipt = f.receipts.at(-1);
    expect(receipt).toMatchObject({ environmentName: 'pr-a12bc3-1566', status: 'NOT_VERIFIED', environmentId: PREVIEW_ENVIRONMENT_ID });
    await expect(runManualDraftPreview({ action: 'cleanup', authorization: input, identity, ...f, deploymentReceipt: receipt }))
      .resolves.toMatchObject({ deleted: true });
  });

  it.each(['profile', 'attemptId', 'configDigest', 'ownerSubjectSha256', 'environmentName', 'issuedAt', 'expiresAt'])(
    'rejects cleanup with a changed public receipt binding: %s', async field => {
      const f = fixture(), input = auth0Authorization();
      const receipt = await runManualDraftPreview({ action: 'reconcile', authorization: input, identity, ...f, ownerSubject });
      await expect(runManualDraftPreview({ action: 'cleanup', authorization: input, identity, ...f,
        deploymentReceipt: { ...receipt, [field]: 'changed' } })).rejects.toThrow('RAILWAY_PR_PREVIEW_MANUAL_RECEIPT_INVALID');
      expect(f.calls).not.toContain('delete');
    });

  it('requires an unexpired owner authorization before each configuration write and still cleans the partial target', async () => {
    const f = fixture(), input = auth0Authorization();
    const write = f.railway.graphql.bind(f.railway);
    f.railway.graphql = async (...args) => { const result = await write(...args); f.expire(); return result; };
    await expect(runManualDraftPreview({ action: 'reconcile', authorization: input, identity, ...f, ownerSubject }))
      .rejects.toThrow('RAILWAY_PR_PREVIEW_MANUAL_AUTHORIZATION_EXPIRED');
    expect(f.calls.filter(call => call.startsWith('configure:'))).toEqual(['configure:mode']);
    expect(f.calls.filter(call => call.startsWith('deploy:'))).toEqual([]);
    await expect(runManualDraftPreview({ action: 'cleanup', authorization: input, identity, ...f,
      deploymentReceipt: f.receipts.at(-1) })).resolves.toMatchObject({ deleted: true });
  });

  it('gates fresh-name adapter creation and deletion with the validated profile snapshot', async () => {
    const f = fixture(), input = auth0Authorization();
    const snapshot = validateManualDraftPreviewAuthorization(input, identity, { now: () => clock });
    const target = await f.railway.createEnvironment({ name: 'pr-a12bc3-1566' });
    const operations = [];
    const api = new RailwayGraphqlApi({ token: 'workspace-token-for-test-only-000000000000', fetchImpl: async (_url, init) => {
      const request = JSON.parse(init.body); operations.push(request.query);
      if (request.query.includes('CreatePreviewLifecycleEnvironment')) return jsonResponse({ data: { environmentCreate: target } });
      if (request.query.includes('DeletePreviewLifecycleEnvironment')) return jsonResponse({ data: { environmentDelete: true } });
      throw new Error('Unexpected offline fixture operation.');
    } });
    api.listEnvironments = async () => [];
    const create = { projectId: CONTRACT.projectId, sourceEnvironmentId: CONTRACT.baseEnvironmentId, name: target.name,
      ephemeral: true, skipInitialDeploys: true, stageInitialChanges: false, applyChangesInBackground: false };
    await expect(api.createEnvironment(create)).rejects.toThrow('RAILWAY_PR_PREVIEW_CREATE_INPUT_INVALID');
    await expect(api.deleteAndVerifyEnvironment(target)).rejects.toThrow('RAILWAY_PR_PREVIEW_DELETE_TARGET_INVALID');
    await expect(api.createEnvironment(create, { ...snapshot })).rejects.toThrow('RAILWAY_PR_PREVIEW_MANUAL_SNAPSHOT_REQUIRED');
    expect(operations).toHaveLength(0);
    await expect(api.createEnvironment(create, snapshot)).resolves.toMatchObject({ name: target.name });
    await expect(api.deleteAndVerifyEnvironment(target, snapshot)).resolves.toBeUndefined();
    expect(operations).toHaveLength(2);
  });

  it('refuses a create response that reuses an environment identity from the original inventory', async () => {
    const f = fixture();
    f.railway.listEnvironments = async () => f.target ? [f.target]
      : [{ id: PREVIEW_ENVIRONMENT_ID, name: 'unrelated-existing-environment' }];
    await expect(runManualDraftPreview({ action: 'reconcile', authorization: auth0Authorization(), identity, ...f, ownerSubject }))
      .rejects.toThrow('RAILWAY_PR_PREVIEW_CREATE_MISMATCH');
    expect(f.receipts).toEqual([]);
    expect(f.calls.some(call => call === 'delete' || call.startsWith('deploy:'))).toBe(false);
  });

  it.each(['synthetic', 'auth0'])('rejects a %s environment appearing between manual inventory reads without adopting it', async profile => {
    const f = fixture(), intruder = fixture();
    const input = profile === 'auth0' ? auth0Authorization() : authorization();
    const name = profile === 'auth0' ? 'pr-a12bc3-1566' : 'pr-676861-1566';
    const raced = await intruder.railway.createEnvironment({ name });
    let inventoryReads = 0;
    f.railway.listEnvironments = async () => ++inventoryReads === 1 ? [] : [raced];
    await expect(runManualDraftPreview({ action: 'reconcile', authorization: input, identity, ...f,
      ...(profile === 'auth0' ? { ownerSubject } : {}) }))
      .rejects.toThrow('RAILWAY_PR_PREVIEW_MANUAL_EXISTING_ENVIRONMENT');
    expect(inventoryReads).toBe(2);
    expect(f.receipts).toEqual([]);
    expect(f.calls.filter(call => call === 'create' || call === 'triggers' || call === 'delete'
      || call.startsWith('configure:') || call.startsWith('deploy:'))).toEqual([]);
  });

  it.each(['synthetic', 'auth0'])('binds %s trigger mutations to the exact newly created receipt identity', async profile => {
    const f = fixture(), input = profile === 'auth0' ? auth0Authorization() : authorization();
    f.railway.readEnvironment = async () => JSON.parse(JSON.stringify(f.target)
      .replaceAll(PREVIEW_ENVIRONMENT_ID, 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'));
    await expect(runManualDraftPreview({ action: 'reconcile', authorization: input, identity, ...f,
      ...(profile === 'auth0' ? { ownerSubject } : {}) }))
      .rejects.toThrow('RAILWAY_PR_PREVIEW_MANUAL_CREATED_SCOPE_REQUIRED');
    expect(f.receipts).toHaveLength(1);
    expect(f.receipts[0].environmentId).toBe(PREVIEW_ENVIRONMENT_ID);
    expect(f.calls.filter(call => call === 'triggers' || call.startsWith('configure:') || call.startsWith('deploy:'))).toEqual([]);
    expect(f.calls.filter(call => call === 'delete')).toHaveLength(1);
    expect(f.target).toBeNull();
  });
});

describe('GitHub PR preview status API', () => {
  const state = 'pending';
  const description = 'Reconciling exact-SHA Railway preview and sealed E2E.';
  const targetUrl = 'https://github.com/pbjustin/Arcanos/actions/runs/123456789';
  const statusUrl = `https://api.github.com/repos/${CONTRACT.repository}/statuses/${HEAD_SHA}`;

  function commitStatusResponse(overrides = {}) {
    return {
      url: statusUrl,
      id: 123456789,
      state,
      description,
      target_url: targetUrl,
      context: CONTRACT.statusContext,
      ...overrides,
    };
  }

  it('accepts GitHub documented commit-status responses without a sha field', async () => {
    let observedRequest;
    const api = new GitHubApi({
      token: 'github-token-for-test-only-000000000000',
      fetchImpl: async (url, init) => {
        observedRequest = { url, init };
        return jsonResponse(commitStatusResponse(), 201);
      },
    });

    await expect(api.writeCommitStatus({
      sha: HEAD_SHA,
      state,
      description,
      targetUrl,
    })).resolves.toBeUndefined();

    expect(observedRequest.url).toBe(statusUrl);
    expect(observedRequest.init.method).toBe('POST');
    expect(JSON.parse(observedRequest.init.body)).toEqual({
      state,
      context: CONTRACT.statusContext,
      description,
      target_url: targetUrl,
    });
  });

  it('rejects a commit-status response for a different exact SHA', async () => {
    const api = new GitHubApi({
      token: 'github-token-for-test-only-000000000000',
      fetchImpl: async () => jsonResponse(commitStatusResponse({
        url: `https://api.github.com/repos/${CONTRACT.repository}/statuses/${'b'.repeat(40)}`,
      }), 201),
    });

    await expect(api.writeCommitStatus({
      sha: HEAD_SHA,
      state,
      description,
      targetUrl,
    })).rejects.toThrow('RAILWAY_PR_PREVIEW_STATUS_WRITE_FAILED');
  });
});

describe('Railway PR preview lifecycle policy', () => {
  it.each(['opened', 'reopened', 'ready_for_review', 'synchronize', 'labeled', 'manual'])(
    'keeps frozen Gaming out of broad Notion acceptance on %s even with the broad label', eventAction => {
      const pr = validateLifecyclePullRequest(pullRequest({ number: 1558 }), 1558);
      expect(decideLifecycleAction({ eventAction, eventLabelName: CONTRACT.optInLabel, pullRequest: pr })).toBe('cleanup');
    }
  );

  it('reconciles only an open, ready, same-repository main PR with the opt-in label', () => {
    const pr = validateLifecyclePullRequest(pullRequest(), PR_NUMBER);
    expect(decideLifecycleAction({ eventAction: 'synchronize', pullRequest: pr })).toBe('reconcile');

    expect(decideLifecycleAction({
      eventAction: 'opened',
      pullRequest: validateLifecyclePullRequest(pullRequest({ draft: true }), PR_NUMBER),
    })).toBe('noop');
    expect(decideLifecycleAction({
      eventAction: 'labeled',
      eventLabelName: 'documentation',
      pullRequest: pr,
    })).toBe('reconcile');
  });

  it('cleans up only the exact opt-in lifecycle transitions', () => {
    const closed = validateLifecyclePullRequest(pullRequest({ state: 'closed' }), PR_NUMBER);
    const draft = validateLifecyclePullRequest(pullRequest({ draft: true }), PR_NUMBER);
    const unlabeled = validateLifecyclePullRequest(pullRequest({ labels: [] }), PR_NUMBER);
    const retargeted = validateLifecyclePullRequest(pullRequest({
      base: { ref: 'develop', repo: { full_name: CONTRACT.repository } },
    }), PR_NUMBER);
    expect(decideLifecycleAction({ eventAction: 'closed', pullRequest: closed })).toBe('cleanup');
    expect(decideLifecycleAction({ eventAction: 'converted_to_draft', pullRequest: draft })).toBe('cleanup');
    expect(decideLifecycleAction({
      eventAction: 'unlabeled',
      eventLabelName: CONTRACT.optInLabel,
      pullRequest: unlabeled,
    })).toBe('cleanup');
    expect(decideLifecycleAction({
      eventAction: 'unlabeled',
      eventLabelName: 'documentation',
      pullRequest: unlabeled,
    })).toBe('noop');
    expect(decideLifecycleAction({
      eventAction: 'edited',
      pullRequest: retargeted,
    })).toBe('cleanup');
    expect(decideLifecycleAction({
      eventAction: 'manual',
      pullRequest: retargeted,
    })).toBe('cleanup');
  });

  it('converges stale destructive events against current PR state', () => {
    const reopened = validateLifecyclePullRequest(pullRequest(), PR_NUMBER);
    expect(decideLifecycleAction({
      eventAction: 'closed',
      pullRequest: reopened,
    })).toBe('reconcile');
    expect(decideLifecycleAction({
      eventAction: 'converted_to_draft',
      pullRequest: reopened,
    })).toBe('reconcile');
    expect(decideLifecycleAction({
      eventAction: 'unlabeled',
      eventLabelName: CONTRACT.optInLabel,
      pullRequest: reopened,
    })).toBe('reconcile');
  });

  it.each([
    ['fork', { head: { ref: 'branch', sha: HEAD_SHA, repo: { full_name: 'attacker/fork' } } }],
    ['wrong number', { number: PR_NUMBER + 1 }],
  ])('rejects a %s before provider access', (_name, overrides) => {
    expect(() => validateLifecyclePullRequest(pullRequest(overrides), PR_NUMBER)).toThrow(
      RailwayPrPreviewLifecycleError
    );
  });

  it.each([
    'feature+preview',
    'feature@preview',
    'fix#1435',
    'feature=preview',
    'feature,preview',
    'hello-$USER',
    'feature;preview',
    'feature/雪',
    '-feature',
    '@',
    'feature/foo./bar',
    'a'.repeat(244),
  ])('accepts the Git-valid branch ref %s', (headRef) => {
    const validated = validateLifecyclePullRequest(pullRequest({
      head: {
        ref: headRef,
        sha: HEAD_SHA,
        repo: { full_name: CONTRACT.repository },
      },
    }), PR_NUMBER);

    expect(validated.headRef).toBe(headRef);
  });

  it.each([
    'feature preview',
    'feature..preview',
    'feature@{preview',
    'feature.lock',
    'feature.lock/preview',
    'feature/.hidden',
    'feature//preview',
    'feature~preview',
    'feature^preview',
    'feature:preview',
    'feature?preview',
    'feature*preview',
    'feature[preview',
    'feature\\preview',
    'feature/preview.',
    'refs/heads/feature',
    'a'.repeat(40),
    'a'.repeat(245),
  ])('rejects the Git-invalid branch ref %s', (headRef) => {
    expect(() => validateLifecyclePullRequest(pullRequest({
      head: {
        ref: headRef,
        sha: HEAD_SHA,
        repo: { full_name: CONTRACT.repository },
      },
    }), PR_NUMBER)).toThrow('RAILWAY_PR_PREVIEW_GITHUB_PR_INVALID');
  });

  it('requires coherent exact authority before and after native lifecycle cutover', () => {
    const authority = {
      apiToken: { workspaces: [{ id: CONTRACT.workspaceId }] },
      project: {
        id: CONTRACT.projectId,
        workspaceId: CONTRACT.workspaceId,
        baseEnvironmentId: null,
        primaryEnvironmentId: CONTRACT.productionEnvironmentId,
        prDeploys: false,
      },
    };
    expect(() => validateLifecycleAuthority(authority, { requireNativeDisabled: true })).not.toThrow();
    expect(() => validateLifecycleAuthority(authority, { requireNativeDisabled: false })).not.toThrow();
    const nativeAuthority = {
      ...authority,
      project: {
        ...authority.project,
        baseEnvironmentId: CONTRACT.baseEnvironmentId,
        prDeploys: true,
      },
    };
    expect(() => validateLifecycleAuthority(nativeAuthority, {
      requireNativeDisabled: false,
    })).not.toThrow();
    expect(() => validateLifecycleAuthority(nativeAuthority, {
      requireNativeDisabled: true,
    })).toThrow('RAILWAY_PR_PREVIEW_NATIVE_LIFECYCLE_ENABLED');
    expect(() => validateLifecycleAuthority({
      ...authority,
      project: {
        ...authority.project,
        baseEnvironmentId: CONTRACT.baseEnvironmentId,
      },
    }, { requireNativeDisabled: false })).toThrow('RAILWAY_PR_PREVIEW_AUTHORITY_MISMATCH');
    expect(() => validateLifecycleAuthority({
      ...nativeAuthority,
      project: {
        ...nativeAuthority.project,
        baseEnvironmentId: null,
      },
    }, { requireNativeDisabled: false })).toThrow('RAILWAY_PR_PREVIEW_AUTHORITY_MISMATCH');
  });

  it('accepts an empty metadata projection only on the IaC-owned base', () => {
    const base = baseEnvironment();
    const meta = {
      prNumber: null, prRepo: null, branch: null, baseBranch: null, prTitle: null,
      prCommentId: null, latestSuccessfulGitHubDeploymentId: null, skippedResourceIds: null,
    };
    const { iacPartials } = base;
    expect(validateBasePreviewEnvironment({ ...base, meta, iacPartials })).toBeDefined();
    for (const key of Object.keys(meta)) {
      const missing = { ...meta };
      delete missing[key];
      for (const invalid of [missing, { ...meta, [key]: 'present' }]) {
        expect(() => validateBasePreviewEnvironment({ ...base, meta: invalid, iacPartials }))
          .toThrow('RAILWAY_PR_PREVIEW_BASE_MISMATCH');
      }
    }
    for (const owners of [undefined, {}, { ...iacPartials, 'service.ARCANOS V2': 'another' },
      { ...iacPartials, 'service.other': 'arcanos-app' }]) {
      for (const projection of [null, meta]) {
        expect(() => validateBasePreviewEnvironment({ ...base, meta: projection, iacPartials: owners }))
          .toThrow('RAILWAY_PR_PREVIEW_BASE_MISMATCH');
      }
    }
    expect(() => validateOwnedPreviewEnvironment({ ...environment(), meta, iacPartials }, {
      headRef: HEAD_REF, prNumber: PR_NUMBER,
    })).toThrow('RAILWAY_PR_PREVIEW_OWNERSHIP_MISMATCH');
  });

  it('attests the exact credential-empty base topology from live provider shape', () => {
    expect(() => validateBasePreviewEnvironment(baseEnvironment())).not.toThrow();
    const wrongAncestor = baseEnvironment();
    wrongAncestor.sourceEnvironment.id = CONTRACT.productionEnvironmentId;
    expect(() => validateBasePreviewEnvironment(wrongAncestor)).toThrow(
      'RAILWAY_PR_PREVIEW_BASE_MISMATCH'
    );
    const wrongRetries = baseEnvironment();
    wrongRetries.serviceInstances.edges[0].node.restartPolicyMaxRetries = 0;
    expect(() => validateBasePreviewEnvironment(wrongRetries)).toThrow(
      'RAILWAY_PR_PREVIEW_BASE_MISMATCH'
    );
  });

  it('rejects base region or replica topology drift', () => {
    const extraRegion = baseEnvironment();
    extraRegion.config.services[CONTRACT.services.worker.id]
      .deploy.multiRegionConfig['us-west2'] = { numReplicas: 1 };
    expect(() => validateBasePreviewEnvironment(extraRegion)).toThrow(
      'RAILWAY_PR_PREVIEW_BASE_MISMATCH'
    );

    const extraReplica = baseEnvironment();
    extraReplica.config.services[CONTRACT.services.web.id]
      .deploy.multiRegionConfig[PREVIEW_REGION].numReplicas = 2;
    expect(() => validateBasePreviewEnvironment(extraReplica)).toThrow(
      'RAILWAY_PR_PREVIEW_BASE_MISMATCH'
    );
  });

  it('accepts only an exact controller-owned, credential-empty two-role environment', () => {
    expect(() => validateOwnedPreviewEnvironment(environment(), {
      headRef: HEAD_REF,
      prNumber: PR_NUMBER,
      requireActiveDomains: true,
    })).not.toThrow();

    const withVolume = environment();
    withVolume.volumeInstances.edges.push({ node: {
      id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
      environmentId: PREVIEW_ENVIRONMENT_ID,
      serviceId: CONTRACT.services.web.id,
      volumeId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
      mountPath: '/data',
      deletedAt: null,
      state: 'READY',
    } });
    expect(() => validateOwnedPreviewEnvironment(withVolume, {
      headRef: HEAD_REF,
      prNumber: PR_NUMBER,
    })).toThrow('RAILWAY_PR_PREVIEW_OWNERSHIP_MISMATCH');

    const withSecret = environment();
    withSecret.config.services[CONTRACT.services.web.id].variables.OPENAI_API_KEY = {
      generator: null,
      value: 'sensitive-test-sentinel',
    };
    expect(() => validateOwnedPreviewEnvironment(withSecret, {
      headRef: HEAD_REF,
      prNumber: PR_NUMBER,
    })).toThrow('RAILWAY_PR_PREVIEW_OWNERSHIP_MISMATCH');

    const withUnexpectedVariableMetadata = environment();
    withUnexpectedVariableMetadata.config.services[CONTRACT.services.web.id]
      .variables.ARCANOS_PROCESS_KIND.generator = null;
    expect(() => validateOwnedPreviewEnvironment(withUnexpectedVariableMetadata, {
      headRef: HEAD_REF,
      prNumber: PR_NUMBER,
    })).toThrow('RAILWAY_PR_PREVIEW_OWNERSHIP_MISMATCH');

    const withForeignTrigger = environment({ triggers: [{
      id: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
      projectId: CONTRACT.projectId,
      environmentId: PREVIEW_ENVIRONMENT_ID,
      serviceId: CONTRACT.services.web.id,
      repository: 'attacker/fork',
      branch: 'main',
      provider: 'github',
      checkSuites: false,
    }] });
    expect(() => validateOwnedPreviewEnvironment(withForeignTrigger, {
      headRef: pullRequest().head.ref,
      prNumber: PR_NUMBER,
    })).toThrow('RAILWAY_PR_PREVIEW_OWNERSHIP_MISMATCH');

    const withNearMissDomain = environment();
    withNearMissDomain.serviceInstances.edges[0].node.domains.serviceDomains[0].domain =
      `arcanos-worker-pr-676862-${PR_NUMBER}.up.railway.app`;
    expect(() => validateOwnedPreviewEnvironment(withNearMissDomain, {
      headRef: HEAD_REF,
      prNumber: PR_NUMBER,
    })).toThrow('RAILWAY_PR_PREVIEW_OWNERSHIP_MISMATCH');
  });

  it.each([
    ['usesConfigAsCode', true], ['usesConfigAsCode', undefined], ['railwayConfigFile', '/railway.json'],
    ['startCommand', 'node scripts/start-railway-service-with-integrity.mjs --pr-preview-safe'],
    ['startCommand', 'node scripts/start-railway-service-with-integrity.mjs'], ['drainingSeconds', null],
    ['buildCommand', null], ['dockerfilePath', 'other'], ['preDeployCommand', ['unsafe']], ['cronSchedule', '* * * * *'],
  ])('rejects unsafe or ambiguous %s on both the base and its fork', (key, value) => {
    const base = baseEnvironment();
    const child = environment();
    for (const target of [base, child]) target.serviceInstances.edges[0].node[key] = value;
    expect(() => validateBasePreviewEnvironment(base)).toThrow('RAILWAY_PR_PREVIEW_BASE_MISMATCH');
    expect(() => validateOwnedPreviewEnvironment(child, { headRef: HEAD_REF, prNumber: PR_NUMBER }))
      .toThrow('RAILWAY_PR_PREVIEW_OWNERSHIP_MISMATCH');
  });

  it('rejects legacy overrides and a changed effective deployment even when the stored service is sealed', () => {
    const options = { deploymentId: WORKER_DEPLOYMENT_ID, environmentId: PREVIEW_ENVIRONMENT_ID,
      serviceId: CONTRACT.services.worker.id, commitSha: HEAD_SHA };
    for (const mutate of [
      meta => { meta.configFile = '/railway.json'; },
      meta => { meta.fileServiceManifest = { deploy: { startCommand: CONTRACT.previewStartCommand } }; },
      meta => { meta.serviceManifest.build.buildCommand = null; },
      meta => { meta.serviceManifest.build.builder = 'RAILPACK'; },
      meta => { meta.serviceManifest.deploy.healthcheckPath = '/healthz'; },
      meta => { meta.serviceManifest.deploy.drainingSeconds = 0; },
      meta => { meta.serviceManifest.deploy.preDeployCommand = ['unsafe']; },
      meta => { meta.serviceManifest.deploy.restartPolicyMaxRetries = 10; },
      meta => { meta.serviceManifest.deploy.restartPolicyType = 'ON_FAILURE'; },
      meta => { meta.commitHash = 'c'.repeat(40); },
    ]) {
      const value = deployment({ id: options.deploymentId, serviceId: options.serviceId });
      mutate(value.meta);
      expect(() => validatePreviewDeployment(value, options)).toThrow('RAILWAY_PR_PREVIEW_DEPLOYMENT_MISMATCH');
    }
  });

  it('attests exact deployment identity and PR-safe manifest', () => {
    expect(() => validatePreviewDeployment(deployment({
      id: WORKER_DEPLOYMENT_ID,
      serviceId: CONTRACT.services.worker.id,
    }), {
      deploymentId: WORKER_DEPLOYMENT_ID,
      environmentId: PREVIEW_ENVIRONMENT_ID,
      serviceId: CONTRACT.services.worker.id,
      commitSha: HEAD_SHA,
    })).not.toThrow();

    const unsafe = deployment({
      id: WORKER_DEPLOYMENT_ID,
      serviceId: CONTRACT.services.worker.id,
    });
    unsafe.meta.serviceManifest.deploy.startCommand = 'npm start';
    expect(() => validatePreviewDeployment(unsafe, {
      deploymentId: WORKER_DEPLOYMENT_ID,
      environmentId: PREVIEW_ENVIRONMENT_ID,
      serviceId: CONTRACT.services.worker.id,
      commitSha: HEAD_SHA,
    })).toThrow('RAILWAY_PR_PREVIEW_DEPLOYMENT_MISMATCH');
  });

  it('rejects a complete legacy PR index even with independently attested sealed settings', () => {
    const options = { deploymentId: WORKER_DEPLOYMENT_ID, environmentId: PREVIEW_ENVIRONMENT_ID,
      serviceId: CONTRACT.services.worker.id, commitSha: HEAD_SHA };
    const good = deployment({ id: options.deploymentId, serviceId: options.serviceId });
    const base = ['build.buildCommand', 'build.builder', 'build.cache', 'build.env', 'deploy.drainingSeconds', 'deploy.env'];
    const pr = ['deploy.healthcheckPath', 'deploy.healthcheckTimeout', 'deploy.restartPolicyMaxRetries', 'deploy.restartPolicyType',
      'deploy.startCommand', 'deploy.preDeployCommand', 'deploy.cronSchedule'];
    good.meta.propertyFileMapping = Object.fromEntries([
      ...base.map(key => [key, '$.' + key]), ...pr.map(key => [key, '$.environments.pr.' + key]),
    ]);
    expect(() => validatePreviewDeployment(good, options)).toThrow('RAILWAY_PR_PREVIEW_DEPLOYMENT_MISMATCH');
    good.meta.propertyFileMapping = {};
    expect(validatePreviewDeployment(good, options)).toBe(good);
    for (const drift of [
      meta => { meta.fileServiceManifest = { deploy: {} }; },
      meta => { meta.propertyFileMapping = []; },
      meta => { meta.propertyFileMapping['deploy.startCommand'] = '$.deploy.startCommand'; },
      meta => { meta.serviceManifest.deploy.startCommand = 'npm start'; },
      meta => { meta.serviceManifest.build.env = {}; },
    ]) {
      const copy = structuredClone(good);
      drift(copy.meta);
      expect(() => validatePreviewDeployment(copy, options)).toThrow('RAILWAY_PR_PREVIEW_DEPLOYMENT_MISMATCH');
    }
  });

  it('rejects unexpected deployment property mapping keys', () => {
    const unexpectedMapping = deployment({
      id: WORKER_DEPLOYMENT_ID,
      serviceId: CONTRACT.services.worker.id,
    });
    unexpectedMapping.meta.propertyFileMapping['deploy.numReplicas'] =
      '$.environments.pr.deploy.numReplicas';

    expect(() => validatePreviewDeployment(unexpectedMapping, {
      deploymentId: WORKER_DEPLOYMENT_ID,
      environmentId: PREVIEW_ENVIRONMENT_ID,
      serviceId: CONTRACT.services.worker.id,
      commitSha: HEAD_SHA,
    })).toThrow('RAILWAY_PR_PREVIEW_DEPLOYMENT_MISMATCH');
  });

  it('rejects realized deployment region or replica topology drift', () => {
    const extraRegion = deployment({
      id: WORKER_DEPLOYMENT_ID,
      serviceId: CONTRACT.services.worker.id,
    });
    extraRegion.meta.serviceManifest.deploy.multiRegionConfig['us-west2'] = {
      numReplicas: 1,
    };
    expect(() => validatePreviewDeployment(extraRegion, {
      deploymentId: WORKER_DEPLOYMENT_ID,
      environmentId: PREVIEW_ENVIRONMENT_ID,
      serviceId: CONTRACT.services.worker.id,
      commitSha: HEAD_SHA,
    })).toThrow('RAILWAY_PR_PREVIEW_DEPLOYMENT_MISMATCH');

    const extraReplica = deployment({
      id: WORKER_DEPLOYMENT_ID,
      serviceId: CONTRACT.services.worker.id,
    });
    extraReplica.meta.serviceManifest.deploy
      .multiRegionConfig[PREVIEW_REGION].numReplicas = 2;
    expect(() => validatePreviewDeployment(extraReplica, {
      deploymentId: WORKER_DEPLOYMENT_ID,
      environmentId: PREVIEW_ENVIRONMENT_ID,
      serviceId: CONTRACT.services.worker.id,
      commitSha: HEAD_SHA,
    })).toThrow('RAILWAY_PR_PREVIEW_DEPLOYMENT_MISMATCH');
  });

  it('ignores a newer failed latest record when the sole active deployment is exact', async () => {
    const worker = deployment({
      id: WORKER_DEPLOYMENT_ID,
      serviceId: CONTRACT.services.worker.id,
    });
    const web = deployment({
      id: WEB_DEPLOYMENT_ID,
      serviceId: CONTRACT.services.web.id,
    });
    const failedLatest = deployment({
      id: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
      serviceId: CONTRACT.services.worker.id,
      status: 'FAILED',
      stopped: true,
    });
    const active = environment({
      workerActive: [worker],
      webActive: [web],
      workerLatest: failedLatest,
      webLatest: web,
    });
    const calls = [];
    const railway = {
      async validateAuthority(options) {
        expect(options).toEqual({ requireNativeDisabled: true });
        calls.push('authority');
      },
      async readBaseEnvironment() { calls.push('base'); return { valid: true }; },
      validateBaseEnvironment(base) { expect(base).toEqual({ valid: true }); },
      async listEnvironments() { calls.push('list'); return [active]; },
      async readEnvironment() { calls.push('environment'); return active; },
      async removeAndVerifyTriggers() { calls.push('triggers'); },
      async deployExact() { throw new Error('Exact active pair must not redeploy.'); },
      async readReadiness({ role }) {
        calls.push(`readiness:${role}`);
        return role === 'worker'
          ? {
              ready: true,
              mode: 'passive-pr-preview',
              processKind: 'worker',
              prNumber: PR_NUMBER,
              sourceCommit: HEAD_SHA,
            }
          : {
              ready: true,
              mode: 'native-pr-application-e2e-v1',
              processKind: 'web',
              prNumber: PR_NUMBER,
              sourceCommit: HEAD_SHA,
              applicationImported: true,
              fixturesSealed: true,
              protectedEffectsEnabled: false,
              protectsMaliciousPr: false,
              requiresPlatformSecretIsolationForUntrustedCode: true,
            };
      },
    };

    const result = await reconcileRailwayPrPreview({
      pullRequest: validateLifecyclePullRequest(pullRequest(), PR_NUMBER),
      railway,
      verifyCurrentPullRequest: async () => {
        calls.push('github');
        return validateLifecyclePullRequest(pullRequest(), PR_NUMBER);
      },
    });

    expect(result).toMatchObject({
      action: 'reconcile',
      headSha: HEAD_SHA,
      workerDeploymentId: WORKER_DEPLOYMENT_ID,
      webDeploymentId: WEB_DEPLOYMENT_ID,
    });
    expect(calls).not.toContain('deploy');
    expect(calls).toEqual(expect.arrayContaining([
      'authority',
      'base',
      'triggers',
      'readiness:worker',
      'readiness:web',
    ]));
  });

  it('resumes an exact pending worker deployment without enqueueing a duplicate', async () => {
    const pendingWorker = deployment({
      id: WORKER_DEPLOYMENT_ID,
      serviceId: CONTRACT.services.worker.id,
      status: 'BUILDING',
      stopped: true,
    });
    const activeWorker = deployment({
      id: WORKER_DEPLOYMENT_ID,
      serviceId: CONTRACT.services.worker.id,
    });
    const activeWeb = deployment({
      id: WEB_DEPLOYMENT_ID,
      serviceId: CONTRACT.services.web.id,
    });
    let current = environment({
      workerLatest: pendingWorker,
    });
    const calls = [];
    const railway = {
      async validateAuthority() {},
      async readBaseEnvironment() { return { valid: true }; },
      validateBaseEnvironment() {},
      async listEnvironments() { return [current]; },
      async readEnvironment() { return current; },
      async removeAndVerifyTriggers() {},
      async deployExact() { throw new Error('must not enqueue a duplicate'); },
      async waitForDeployment({ deploymentId }) {
        calls.push(`wait:${deploymentId}`);
        current = environment({
          workerActive: [activeWorker],
          workerLatest: activeWorker,
          webActive: [activeWeb],
          webLatest: activeWeb,
        });
        return activeWorker;
      },
      async readReadiness({ role }) {
        return role === 'worker'
          ? {
              ready: true,
              mode: 'passive-pr-preview',
              processKind: 'worker',
              prNumber: PR_NUMBER,
              sourceCommit: HEAD_SHA,
            }
          : {
              ready: true,
              mode: 'native-pr-application-e2e-v1',
              processKind: 'web',
              prNumber: PR_NUMBER,
              sourceCommit: HEAD_SHA,
              applicationImported: true,
              fixturesSealed: true,
              protectedEffectsEnabled: false,
              protectsMaliciousPr: false,
              requiresPlatformSecretIsolationForUntrustedCode: true,
            };
      },
    };

    await expect(reconcileRailwayPrPreview({
      pullRequest: validateLifecyclePullRequest(pullRequest(), PR_NUMBER),
      railway,
      verifyCurrentPullRequest: async () =>
        validateLifecyclePullRequest(pullRequest(), PR_NUMBER),
    })).resolves.toMatchObject({
      workerDeploymentId: WORKER_DEPLOYMENT_ID,
      webDeploymentId: WEB_DEPLOYMENT_ID,
    });
    expect(calls).toEqual([`wait:${WORKER_DEPLOYMENT_ID}`]);
  });

  it('fails closed on a pending deployment for a different head', async () => {
    const foreignPending = deployment({
      id: WORKER_DEPLOYMENT_ID,
      serviceId: CONTRACT.services.worker.id,
      commitSha: 'b'.repeat(40),
      status: 'DEPLOYING',
      stopped: true,
    });
    const current = environment({ workerLatest: foreignPending });
    let deployed = false;
    const railway = {
      async validateAuthority() {},
      async readBaseEnvironment() { return { valid: true }; },
      validateBaseEnvironment() {},
      async listEnvironments() { return [current]; },
      async readEnvironment() { return current; },
      async removeAndVerifyTriggers() {},
      async deployExact() { deployed = true; return WORKER_DEPLOYMENT_ID; },
    };

    await expect(reconcileRailwayPrPreview({
      pullRequest: validateLifecyclePullRequest(pullRequest(), PR_NUMBER),
      railway,
      verifyCurrentPullRequest: async () =>
        validateLifecyclePullRequest(pullRequest(), PR_NUMBER),
    })).rejects.toThrow('RAILWAY_PR_PREVIEW_DEPLOYMENT_CONFLICT');
    expect(deployed).toBe(false);
  });

  it('rejects an exact web deployment before the worker is active', async () => {
    const pendingWeb = deployment({
      id: WEB_DEPLOYMENT_ID,
      serviceId: CONTRACT.services.web.id,
      status: 'BUILDING',
      stopped: true,
    });
    const current = environment({ webLatest: pendingWeb });
    let deployed = false;
    const railway = {
      async validateAuthority() {},
      async readBaseEnvironment() { return { valid: true }; },
      validateBaseEnvironment() {},
      async listEnvironments() { return [current]; },
      async readEnvironment() { return current; },
      async removeAndVerifyTriggers() {},
      async deployExact() { deployed = true; return WORKER_DEPLOYMENT_ID; },
    };

    await expect(reconcileRailwayPrPreview({
      pullRequest: validateLifecyclePullRequest(pullRequest(), PR_NUMBER),
      railway,
      verifyCurrentPullRequest: async () =>
        validateLifecyclePullRequest(pullRequest(), PR_NUMBER),
    })).rejects.toThrow('RAILWAY_PR_PREVIEW_WORKER_FIRST_CONFLICT');
    expect(deployed).toBe(false);
  });

  it('fails closed when a cloned trigger survives the quiescence readback', async () => {
    const trigger = {
      id: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
      projectId: CONTRACT.projectId,
      environmentId: PREVIEW_ENVIRONMENT_ID,
      serviceId: CONTRACT.services.worker.id,
      repository: CONTRACT.repository,
      branch: HEAD_REF,
      provider: 'github',
      checkSuites: false,
    };
    const current = environment({ triggers: [trigger] });
    let deployed = false;
    const railway = {
      async validateAuthority() {},
      async readBaseEnvironment() { return { valid: true }; },
      validateBaseEnvironment() {},
      async listEnvironments() { return [current]; },
      async readEnvironment() { return current; },
      async removeAndVerifyTriggers() {},
      async deployExact() { deployed = true; return WORKER_DEPLOYMENT_ID; },
    };

    await expect(reconcileRailwayPrPreview({
      pullRequest: validateLifecyclePullRequest(pullRequest(), PR_NUMBER),
      railway,
      verifyCurrentPullRequest: async () =>
        validateLifecyclePullRequest(pullRequest(), PR_NUMBER),
    })).rejects.toThrow('RAILWAY_PR_PREVIEW_TRIGGER_REAPPEARED');
    expect(deployed).toBe(false);
  });

  it('deletes a newly created environment when trigger quiescence fails', async () => {
    const created = environment();
    let inventoryReads = 0;
    let deletedId;
    let createInput;
    const railway = {
      async validateAuthority() {},
      async readBaseEnvironment() { return { valid: true }; },
      validateBaseEnvironment() {},
      async listEnvironments() {
        inventoryReads += 1;
        return inventoryReads === 1 ? [] : [created];
      },
      async createEnvironment(input) {
        createInput = input;
        return {
          id: created.id,
          name: created.name,
          projectId: CONTRACT.projectId,
          isEphemeral: true,
          sourceEnvironment: { id: CONTRACT.baseEnvironmentId },
        };
      },
      async readEnvironment() { return created; },
      async removeAndVerifyTriggers() {
        throw new RailwayPrPreviewLifecycleError(
          'RAILWAY_PR_PREVIEW_TRIGGER_DELETE_FAILED'
        );
      },
      async deleteAndVerifyEnvironment(target) { deletedId = target.id; },
    };

    await expect(reconcileRailwayPrPreview({
      pullRequest: validateLifecyclePullRequest(pullRequest(), PR_NUMBER),
      railway,
      verifyCurrentPullRequest: async () =>
        validateLifecyclePullRequest(pullRequest(), PR_NUMBER),
    })).rejects.toThrow('RAILWAY_PR_PREVIEW_TRIGGER_DELETE_FAILED');
    expect(createInput).toEqual({
      applyChangesInBackground: false,
      ephemeral: true,
      name: `${CONTRACT.environmentPrefix}${PR_NUMBER}`,
      projectId: CONTRACT.projectId,
      skipInitialDeploys: true,
      sourceEnvironmentId: CONTRACT.baseEnvironmentId,
      stageInitialChanges: false,
    });
    expect(deletedId).toBe(PREVIEW_ENVIRONMENT_ID);
  });

  it('does not create a preview after the PR is retargeted away from main', async () => {
    let created = false;
    const retargeted = validateLifecyclePullRequest(pullRequest({
      base: { ref: 'develop', repo: { full_name: CONTRACT.repository } },
    }), PR_NUMBER);
    await expect(reconcileRailwayPrPreview({
      pullRequest: validateLifecyclePullRequest(pullRequest(), PR_NUMBER),
      railway: {
        async validateAuthority(options) {
          expect(options).toEqual({ requireNativeDisabled: true });
        },
        async readBaseEnvironment() { return { valid: true }; },
        validateBaseEnvironment() {},
        async listEnvironments() { return []; },
        async createEnvironment() { created = true; },
      },
      verifyCurrentPullRequest: async () => retargeted,
    })).rejects.toThrow('RAILWAY_PR_PREVIEW_GITHUB_STATE_CHANGED');
    expect(created).toBe(false);
  });

  it('deploys worker first and never enqueues web after worker failure', async () => {
    const empty = environment();
    const calls = [];
    const railway = {
      async validateAuthority() { calls.push('authority'); },
      async readBaseEnvironment() { return { valid: true }; },
      validateBaseEnvironment() {},
      async listEnvironments() { return [empty]; },
      async readEnvironment() { return empty; },
      async removeAndVerifyTriggers() { calls.push('triggers'); },
      async deployExact({ serviceId }) {
        calls.push(`deploy:${serviceId}`);
        if (serviceId === CONTRACT.services.worker.id) {
          throw new RailwayPrPreviewLifecycleError('RAILWAY_PR_PREVIEW_DEPLOYMENT_FAILED');
        }
        return WEB_DEPLOYMENT_ID;
      },
    };

    await expect(reconcileRailwayPrPreview({
      pullRequest: validateLifecyclePullRequest(pullRequest(), PR_NUMBER),
      railway,
      verifyCurrentPullRequest: async () =>
        validateLifecyclePullRequest(pullRequest(), PR_NUMBER),
    })).rejects.toThrow('RAILWAY_PR_PREVIEW_DEPLOYMENT_FAILED');

    expect(calls).toContain(`deploy:${CONTRACT.services.worker.id}`);
    expect(calls).not.toContain(`deploy:${CONTRACT.services.web.id}`);
  });

  it('discovers only exact opt-in PRs and controller-owned environments', async () => {
    const numbers = await discoverRailwayPrPreviewNumbers({
      github: {
        async listOpenPullRequests() {
          return [
            pullRequest(),
            pullRequest({
              number: PR_NUMBER + 1,
              labels: [{ name: 'documentation' }],
            }),
            pullRequest({
              number: PR_NUMBER + 2,
              head: {
                ref: 'fork',
                sha: 'b'.repeat(40),
                repo: { full_name: 'attacker/fork' },
              },
            }),
          ];
        },
      },
      railway: {
        async validateAuthority(options) {
          expect(options).toEqual({ requireNativeDisabled: false });
        },
        async listEnvironments() {
          return [
            {
              id: PREVIEW_ENVIRONMENT_ID,
              name: `${CONTRACT.environmentPrefix}${PR_NUMBER + 3}`,
              projectId: CONTRACT.projectId,
            },
            {
              id: CONTRACT.baseEnvironmentId,
              name: CONTRACT.baseEnvironmentName,
              projectId: CONTRACT.projectId,
            },
            {
              id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
              name: `Arcanos-pr-${PR_NUMBER + 4}`,
              projectId: CONTRACT.projectId,
            },
          ];
        },
      },
    });

    expect(numbers).toEqual([PR_NUMBER, PR_NUMBER + 3]);
  });

  it('does not delete after an ineligible PR becomes eligible again', async () => {
    const target = environment();
    let deleted = false;
    const closed = validateLifecyclePullRequest(
      pullRequest({ state: 'closed' }),
      PR_NUMBER
    );
    await expect(cleanupRailwayPrPreview({
      pullRequest: closed,
      railway: {
        async validateAuthority() {},
        async listEnvironments() { return [target]; },
        async readEnvironment() { return target; },
        async deleteAndVerifyEnvironment() { deleted = true; },
      },
      verifyCurrentPullRequest: async () =>
        validateLifecyclePullRequest(pullRequest(), PR_NUMBER),
    })).rejects.toThrow('RAILWAY_PR_PREVIEW_GITHUB_STATE_CHANGED');
    expect(deleted).toBe(false);
  });

  it('cleans an exact owned preview after the PR is retargeted away from main', async () => {
    const target = environment();
    const retargeted = validateLifecyclePullRequest(pullRequest({
      base: { ref: 'develop', repo: { full_name: CONTRACT.repository } },
    }), PR_NUMBER);
    let deletedId;
    await expect(cleanupRailwayPrPreview({
      pullRequest: retargeted,
      railway: {
        async validateAuthority(options) {
          expect(options).toEqual({ requireNativeDisabled: false });
        },
        async listEnvironments() { return [target]; },
        async readEnvironment() { return target; },
        async deleteAndVerifyEnvironment(item) { deletedId = item.id; },
      },
      verifyCurrentPullRequest: async () => retargeted,
    })).resolves.toMatchObject({ action: 'cleanup', deleted: true });
    expect(deletedId).toBe(PREVIEW_ENVIRONMENT_ID);
  });

  it('can clean a controller-owned environment after the PR branch is renamed', async () => {
    const target = environment({ triggers: [{
      id: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
      projectId: CONTRACT.projectId,
      environmentId: PREVIEW_ENVIRONMENT_ID,
      serviceId: CONTRACT.services.worker.id,
      repository: CONTRACT.repository,
      branch: 'renamed#branch',
      provider: 'github',
      checkSuites: false,
    }] });
    target.config.services[CONTRACT.services.worker.id].source.branch = 'renamed+branch';
    target.config.services[CONTRACT.services.web.id].source.branch = 'renamed+branch';
    let deletedId;
    const closed = validateLifecyclePullRequest(
      pullRequest({ state: 'closed', head: {
        ref: 'new@branch-name',
        sha: HEAD_SHA,
        repo: { full_name: CONTRACT.repository },
      } }),
      PR_NUMBER
    );
    await expect(cleanupRailwayPrPreview({
      pullRequest: closed,
      railway: {
        async validateAuthority() {},
        async listEnvironments() { return [target]; },
        async readEnvironment() { return target; },
        async deleteAndVerifyEnvironment(item) { deletedId = item.id; },
      },
      verifyCurrentPullRequest: async () => closed,
    })).resolves.toMatchObject({ deleted: true });
    expect(deletedId).toBe(PREVIEW_ENVIRONMENT_ID);
  });

  it('rejects malformed branch identity during cleanup', async () => {
    const target = environment();
    target.config.services[CONTRACT.services.worker.id].source.branch = 123;
    let deleted = false;
    const closed = validateLifecyclePullRequest(
      pullRequest({ state: 'closed' }),
      PR_NUMBER
    );
    await expect(cleanupRailwayPrPreview({
      pullRequest: closed,
      railway: {
        async validateAuthority() {},
        async listEnvironments() { return [target]; },
        async readEnvironment() { return target; },
        async deleteAndVerifyEnvironment() { deleted = true; },
      },
      verifyCurrentPullRequest: async () => closed,
    })).rejects.toThrow('RAILWAY_PR_PREVIEW_OWNERSHIP_MISMATCH');
    expect(deleted).toBe(false);
  });
});

describe('Railway PR preview lifecycle provider client', () => {
  const safeCreateInput = () => ({
    projectId: CONTRACT.projectId,
    name: `${CONTRACT.environmentPrefix}${PR_NUMBER}`,
    sourceEnvironmentId: CONTRACT.baseEnvironmentId,
    ephemeral: true,
    skipInitialDeploys: true,
    stageInitialChanges: false,
    applyChangesInBackground: false,
  });

  it('uses the exact safe clone flags and exact-SHA deployment mutation', async () => {
    const requests = [];
    const api = new RailwayGraphqlApi({
      token: 'workspace-token-for-test-only-000000000000',
      fetchImpl: async (_url, options) => {
        const request = JSON.parse(options.body);
        requests.push({ request, options });
        if (request.query.includes('CreatePreviewLifecycleEnvironment')) {
          return jsonResponse({ data: { environmentCreate: {
            id: PREVIEW_ENVIRONMENT_ID,
            name: `${CONTRACT.environmentPrefix}${PR_NUMBER}`,
            projectId: CONTRACT.projectId,
            isEphemeral: true,
            sourceEnvironment: { id: CONTRACT.baseEnvironmentId },
          } } });
        }
        if (request.query.includes('DeployPreviewLifecycleService')) {
          return jsonResponse({ data: {
            serviceInstanceDeployV2: WORKER_DEPLOYMENT_ID,
          } });
        }
        throw new Error('Unexpected operation.');
      },
    });

    const input = safeCreateInput();
    await expect(api.createEnvironment(input)).resolves.toMatchObject({
      id: PREVIEW_ENVIRONMENT_ID,
    });
    await expect(api.deployExact({
      commitSha: HEAD_SHA,
      environmentId: PREVIEW_ENVIRONMENT_ID,
      serviceId: CONTRACT.services.worker.id,
    })).resolves.toBe(WORKER_DEPLOYMENT_ID);

    expect(requests[0].request.variables).toEqual({ input });
    expect(requests[1].request.variables).toEqual({
      commitSha: HEAD_SHA,
      environmentId: PREVIEW_ENVIRONMENT_ID,
      serviceId: CONTRACT.services.worker.id,
    });
    for (const { options } of requests) {
      expect(options.redirect).toBe('error');
      expect(options.headers.authorization).toBe(
        'Bearer workspace-token-for-test-only-000000000000'
      );
      expect(options.signal).toBeInstanceOf(AbortSignal);
    }
  });

  it('rejects an account-wide token before any project operation', async () => {
    const operations = [];
    const api = new RailwayGraphqlApi({
      token: 'account-token-for-test-only-0000000000000',
      fetchImpl: async (_url, options) => {
        const request = JSON.parse(options.body);
        operations.push(request.query);
        return jsonResponse({ data: { me: { id: 'account-user' } } });
      },
    });

    await expect(api.validateAuthority({
      requireNativeDisabled: true,
    })).rejects.toThrow('RAILWAY_PR_PREVIEW_ACCOUNT_TOKEN_FORBIDDEN');
    expect(operations).toHaveLength(1);
    expect(operations[0]).toContain('PreviewLifecycleTokenType');
  });

  it('caps provider responses without exposing the provider body', async () => {
    const oversized = JSON.stringify({
      data: { padding: 'x'.repeat(2 * 1024 * 1024) },
    });
    const api = new RailwayGraphqlApi({
      token: 'workspace-token-for-test-only-000000000000',
      fetchImpl: async () => new Response(oversized, {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    });

    await expect(api.createEnvironment(safeCreateInput())).rejects.toThrow(
      'RAILWAY_PR_PREVIEW_API_FAILED'
    );
  });

  it('rejects unsafe create, deploy, and delete targets before provider access', async () => {
    let requests = 0;
    const api = new RailwayGraphqlApi({
      token: 'workspace-token-for-test-only-000000000000',
      fetchImpl: async () => {
        requests += 1;
        throw new Error('Provider access should not occur.');
      },
    });

    await expect(api.createEnvironment({
      ...safeCreateInput(),
      skipInitialDeploys: false,
    })).rejects.toThrow('RAILWAY_PR_PREVIEW_CREATE_INPUT_INVALID');
    for (const environmentId of [
      CONTRACT.baseEnvironmentId,
      CONTRACT.productionEnvironmentId,
    ]) {
      await expect(api.deployExact({
        commitSha: HEAD_SHA,
        environmentId,
        serviceId: CONTRACT.services.worker.id,
      })).rejects.toThrow('RAILWAY_PR_PREVIEW_DEPLOY_TARGET_INVALID');
    }
    await expect(api.deleteAndVerifyEnvironment({
      ...environment(),
      name: `Arcanos-pr-${PR_NUMBER}`,
    })).rejects.toThrow('RAILWAY_PR_PREVIEW_DELETE_TARGET_INVALID');
    expect(requests).toBe(0);
  });

  it('fails closed when cleanup identity is ambiguous', async () => {
    const target = environment();
    const railway = {
      async validateAuthority() {},
      async listEnvironments() { return [target, { ...target, id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd' }]; },
      async readEnvironment() { throw new Error('Ambiguity reached target read.'); },
      async deleteAndVerifyEnvironment() { throw new Error('Ambiguity reached deletion.'); },
    };

    const { cleanupRailwayPrPreview } = await import(
      '../scripts/railway-pr-preview-lifecycle.mjs'
    );
    await expect(cleanupRailwayPrPreview({
      pullRequest: validateLifecyclePullRequest(pullRequest({ state: 'closed' }), PR_NUMBER),
      railway,
    })).rejects.toThrow('RAILWAY_PR_PREVIEW_ENVIRONMENT_AMBIGUOUS');
  });
});
