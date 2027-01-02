#!/usr/bin/env node

import { Buffer } from 'node:buffer';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { hasNoFileOverrides } from './railway-deployment-metadata.mjs';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const COMMIT_PATTERN = /^[0-9a-f]{40}$/u;
const GITHUB_OBJECT_ID_PATTERN = /^[0-9a-f]{40}$/iu;
const POSITIVE_INTEGER_PATTERN = /^[1-9][0-9]*$/u;
const GITHUB_HEAD_REF_PREFIX = 'refs/heads/';
const GITHUB_REF_LIMIT_BYTES = 255;
const GIT_REF_FORBIDDEN_CHARACTERS = new Set(['~', '^', ':', '?', '*', '[', '\\']);
const RAILWAY_API_URL = 'https://backboard.railway.com/graphql/v2';
const GITHUB_API_URL = 'https://api.github.com';
const API_TIMEOUT_MS = 10_000;
const API_RESPONSE_LIMIT_BYTES = 2 * 1024 * 1024;
const GITHUB_RESPONSE_LIMIT_BYTES = 512 * 1024;
const READINESS_RESPONSE_LIMIT_BYTES = 64 * 1024;
const DEPLOYMENT_POLL_INTERVAL_MS = 10_000;
const DEPLOYMENT_POLL_ATTEMPTS = 270;
const PROJECTION_POLL_INTERVAL_MS = 5_000;
const PROJECTION_POLL_ATTEMPTS = 24;
const READINESS_POLL_INTERVAL_MS = 2_000;
const READINESS_POLL_ATTEMPTS = 15;
const DELETE_POLL_INTERVAL_MS = 5_000;
const DELETE_POLL_ATTEMPTS = 12;
const TRIGGER_QUIESCENCE_INTERVAL_MS = 2_000;
const PREVIEW_REGION = 'us-east4-eqdc4a';

const settings = JSON.parse(readFileSync(new URL('../.railway/settings.json', import.meta.url), 'utf8'));
const services = Object.freeze({
  worker: Object.freeze({
    baseInstanceId: '40b099b2-e883-4fd1-969b-17a5bf5706e5',
    id: '1765befb-b805-4051-9af9-28634e986886',
    name: 'ARCANOS Worker',
    role: 'worker',
  }),
  web: Object.freeze({
    baseInstanceId: '83a7bff0-b5a7-45b0-bdec-277da4d0a2c2',
    id: 'c4ade025-3f13-4fca-9309-5d0dd81396fe',
    name: 'ARCANOS V2',
    role: 'web',
  }),
});

export const RAILWAY_PR_PREVIEW_CONTRACT = Object.freeze({
  repository: 'pbjustin/Arcanos',
  baseBranch: 'main',
  optInLabel: 'railway-preview',
  statusContext: 'Railway PR Preview E2E',
  workspaceId: '1c9265a3-986f-4304-ad3e-5a874caab039',
  projectId: '7faf44e5-519c-4e73-8d7a-da9f389e6187',
  baseEnvironmentId: '8d5594c5-075e-4ad5-8fad-9e6e0866032d',
  baseEnvironmentName: 'pr-preview-base-20260812',
  baseSourceEnvironmentId: '4800907a-2c12-4739-b384-4f3ac06a9620',
  productionEnvironmentId: 'fb583147-6c39-4343-9267-500f357d25ab',
  environmentPrefix: 'pr-676861-',
  serviceGroupId: '6f8cef49-8ec0-4e31-8205-c93c266ba439',
  previewStartCommand: settings.preview.startCommand,
  buildCommand: settings.build.buildCommand,
  services,
});

const CONTRACT = RAILWAY_PR_PREVIEW_CONTRACT;
const manualDraftSnapshots = new WeakMap();
const manualDraftPullRequests = new WeakMap();
const BOOKER_AUTH0_PROFILE = 'auth0-discovery-v1';
const BOOKER_AUTH0_MODE_VARIABLE = 'ARCANOS_PREVIEW_BOOKER_AUTH0_DISCOVERY';
const BOOKER_AUTH0_OWNER_VARIABLE = 'ARCANOS_PREVIEW_BOOKER_AUTH0_OWNER_SUBJECT';
const ENVIRONMENT_PREFIX_PATTERN = escapeRegex(CONTRACT.environmentPrefix);
const PROTECTED_ENVIRONMENT_IDS = new Set([
  CONTRACT.baseEnvironmentId,
  CONTRACT.productionEnvironmentId,
]);
const SERVICE_IDS = new Set(Object.values(CONTRACT.services).map(({ id }) => id));
const PENDING_DEPLOYMENT_STATUSES = new Set([
  'INITIALIZING',
  'QUEUED',
  'BUILDING',
  'DEPLOYING',
  'WAITING',
  'NEEDS_APPROVAL',
]);
const FAILED_DEPLOYMENT_STATUSES = new Set([
  'FAILED',
  'CRASHED',
  'REMOVED',
  'REMOVING',
  'SKIPPED',
  'SLEEPING',
]);
const TOKEN_TYPE_QUERY = `
  query PreviewLifecycleTokenType {
    me {
      id
    }
  }
`;

const AUTHORITY_QUERY = `
  query PreviewLifecycleAuthority($projectId: String!) {
    apiToken {
      workspaces {
        id
      }
    }
    project(id: $projectId) {
      id
      workspaceId
      baseEnvironmentId
      primaryEnvironmentId
      prDeploys
      botPrEnvironments
      focusedPrEnvironments
    }
  }
`;

const ENVIRONMENTS_QUERY = `
  query PreviewLifecycleEnvironments($projectId: String!, $after: String) {
    environments(projectId: $projectId, first: 100, after: $after) {
      edges {
        cursor
        node {
          id
          name
          projectId
          isEphemeral
          deletedAt
          sourceEnvironment {
            id
          }
          meta {
            prNumber
            prRepo
            branch
            baseBranch
          }
        }
      }
      pageInfo {
        endCursor
        hasNextPage
      }
    }
  }
`;

const ENVIRONMENT_QUERY = `
  query PreviewLifecycleEnvironment($projectId: String!, $environmentId: String!) {
    environment(id: $environmentId, projectId: $projectId) {
      id
      name
      projectId
      isEphemeral
      deletedAt
      sourceEnvironment {
        id
      }
      meta {
        prNumber
        prRepo
        branch
        baseBranch
        prTitle
        prCommentId
        latestSuccessfulGitHubDeploymentId
        skippedResourceIds
      }
      iacPartials
      config(decryptVariables: true)
      deploymentTriggers(first: 100) {
        edges {
          node {
            id
            projectId
            environmentId
            serviceId
            repository
            branch
            provider
            checkSuites
          }
        }
        pageInfo {
          endCursor
          hasNextPage
        }
      }
      serviceInstances(first: 100) {
        edges {
          node {
            id
            serviceId
            serviceName
            environmentId
            deletedAt
            source {
              repo
              image
            }
            railwayConfigFile
            usesConfigAsCode
            buildCommand
            preDeployCommand
            cronSchedule
            rootDirectory
            dockerfilePath
            startCommand
            healthcheckPath
            healthcheckTimeout
            drainingSeconds
            restartPolicyType
            restartPolicyMaxRetries
            latestDeployment {
              id
              projectId
              environmentId
              serviceId
              status
              deploymentStopped
              meta
            }
            activeDeployments {
              id
              projectId
              environmentId
              serviceId
              status
              deploymentStopped
              meta
            }
            domains {
              serviceDomains {
                id
                domain
                environmentId
                serviceId
                deletedAt
                syncStatus
              }
              customDomains {
                id
                domain
                environmentId
                serviceId
                deletedAt
                isRailwayDomain
              }
            }
          }
        }
        pageInfo {
          endCursor
          hasNextPage
        }
      }
      volumeInstances(first: 100) {
        edges {
          node {
            id
            environmentId
            serviceId
            volumeId
            mountPath
            deletedAt
            state
          }
        }
        pageInfo {
          endCursor
          hasNextPage
        }
      }
    }
  }
`;

const CREATE_ENVIRONMENT_MUTATION = `
  mutation CreatePreviewLifecycleEnvironment($input: EnvironmentCreateInput!) {
    environmentCreate(input: $input) {
      id
      name
      projectId
      isEphemeral
      sourceEnvironment {
        id
      }
    }
  }
`;

const DELETE_TRIGGER_MUTATION = `
  mutation DeletePreviewLifecycleTrigger($id: String!) {
    deploymentTriggerDelete(id: $id)
  }
`;

const CONFIGURE_BOOKER_AUTH0_MUTATION = `
  mutation ConfigurePreviewBookerAuth0($input: VariableUpsertInput!) {
    variableUpsert(input: $input)
  }
`;

const DEPLOY_SERVICE_MUTATION = `
  mutation DeployPreviewLifecycleService(
    $environmentId: String!
    $serviceId: String!
    $commitSha: String!
  ) {
    serviceInstanceDeployV2(
      environmentId: $environmentId
      serviceId: $serviceId
      commitSha: $commitSha
    )
  }
`;

const DEPLOYMENT_QUERY = `
  query PreviewLifecycleDeployment($id: String!) {
    deployment(id: $id) {
      id
      projectId
      environmentId
      serviceId
      status
      deploymentStopped
      createdAt
      statusUpdatedAt
      meta
    }
  }
`;

const DELETE_ENVIRONMENT_MUTATION = `
  mutation DeletePreviewLifecycleEnvironment($id: String!) {
    environmentDelete(id: $id)
  }
`;

// Only controller-owned operation names and categories may enter failure logs.
// Never derive a diagnostic label from provider text, variables, or request IDs.
const API_OPERATIONS = new Map([
  [TOKEN_TYPE_QUERY, 'PreviewLifecycleTokenType'],
  [AUTHORITY_QUERY, 'PreviewLifecycleAuthority'],
  [ENVIRONMENTS_QUERY, 'PreviewLifecycleEnvironments'],
  [ENVIRONMENT_QUERY, 'PreviewLifecycleEnvironment'],
  [CREATE_ENVIRONMENT_MUTATION, 'CreatePreviewLifecycleEnvironment'],
  [DELETE_TRIGGER_MUTATION, 'DeletePreviewLifecycleTrigger'],
  [CONFIGURE_BOOKER_AUTH0_MUTATION, 'ConfigurePreviewBookerAuth0'],
  [DEPLOY_SERVICE_MUTATION, 'DeployPreviewLifecycleService'],
  [DEPLOYMENT_QUERY, 'PreviewLifecycleDeployment'],
  [DELETE_ENVIRONMENT_MUTATION, 'DeletePreviewLifecycleEnvironment'],
]);
const API_FAILURE_CATEGORIES = new Set([
  'RAILWAY_PREVIEW_NETWORK_FAILURE',
  'RAILWAY_PREVIEW_REQUEST_TIMEOUT',
  'RAILWAY_PREVIEW_AUTHENTICATION_FAILED',
  'RAILWAY_PREVIEW_AUTHORIZATION_FAILED',
  'RAILWAY_PREVIEW_GRAPHQL_VALIDATION_FAILED',
  'RAILWAY_PREVIEW_RESPONSE_INVALID',
  'RAILWAY_PREVIEW_API_UNEXPECTED_FAILURE',
  'RAILWAY_PREVIEW_RATE_LIMITED',
]);

export class RailwayPrPreviewLifecycleError extends Error {
  constructor(code, diagnostic = undefined) {
    super(code);
    this.name = 'RailwayPrPreviewLifecycleError';
    this.code = code;
    if (code === 'RAILWAY_PR_PREVIEW_API_FAILED'
      && API_FAILURE_CATEGORIES.has(diagnostic?.category)) {
      this.diagnostic = Object.freeze({
        category: diagnostic.category,
        operation: [...API_OPERATIONS.values()].includes(diagnostic.operation)
          ? diagnostic.operation : 'unknown',
        ...(Number.isInteger(diagnostic.httpStatus)
          && diagnostic.httpStatus >= 100 && diagnostic.httpStatus <= 599
          ? { httpStatus: diagnostic.httpStatus } : {}),
      });
    }
  }
}

function failApi(category, query, httpStatus = undefined) {
  throw new RailwayPrPreviewLifecycleError('RAILWAY_PR_PREVIEW_API_FAILED', {
    category,
    operation: API_OPERATIONS.get(query) ?? 'unknown',
    httpStatus,
  });
}

function transportFailureCategory(error, signal) {
  if (signal.aborted || error?.name === 'TimeoutError' || error?.name === 'AbortError') {
    return 'RAILWAY_PREVIEW_REQUEST_TIMEOUT';
  }
  return error instanceof TypeError
    ? 'RAILWAY_PREVIEW_NETWORK_FAILURE' : 'RAILWAY_PREVIEW_API_UNEXPECTED_FAILURE';
}

function graphqlFailureCategory(errors) {
  if (!Array.isArray(errors) || errors.length === 0
    || errors.some((error) => !isRecord(error) || typeof error.message !== 'string')) {
    return 'RAILWAY_PREVIEW_RESPONSE_INVALID';
  }
  if (errors.some((error) => error.extensions?.code === 'UNAUTHENTICATED')) {
    return 'RAILWAY_PREVIEW_AUTHENTICATION_FAILED';
  }
  if (errors.some((error) => ['FORBIDDEN', 'UNAUTHORIZED'].includes(error.extensions?.code))) {
    return 'RAILWAY_PREVIEW_AUTHORIZATION_FAILED';
  }
  if (errors.some((error) => [
    'GRAPHQL_PARSE_FAILED', 'GRAPHQL_VALIDATION_FAILED', 'BAD_USER_INPUT',
  ].includes(error.extensions?.code))) {
    return 'RAILWAY_PREVIEW_GRAPHQL_VALIDATION_FAILED';
  }
  return 'RAILWAY_PREVIEW_API_UNEXPECTED_FAILURE';
}

function fail(code) {
  throw new RailwayPrPreviewLifecycleError(code);
}

function requireCondition(condition, code) {
  if (!condition) {
    fail(code);
  }
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function hasExactKeys(value, expectedKeys) {
  if (!isRecord(value)) {
    return false;
  }
  const actual = Object.keys(value).sort();
  const expected = [...expectedKeys].sort();
  return actual.length === expected.length
    && actual.every((key, index) => key === expected[index]);
}

function hasExactPreviewRegionConfig(value) {
  return hasExactKeys(value, [PREVIEW_REGION])
    && hasExactKeys(value[PREVIEW_REGION], ['numReplicas'])
    && value[PREVIEW_REGION].numReplicas === 1;
}

function isValidGitHubHeadRef(value) {
  if (typeof value !== 'string' || value.length === 0) {
    return false;
  }
  if (
    Buffer.byteLength(`${GITHUB_HEAD_REF_PREFIX}${value}`, 'utf8') > GITHUB_REF_LIMIT_BYTES
    || value.startsWith('refs/')
    || GITHUB_OBJECT_ID_PATTERN.test(value)
    || value.includes('..')
    || value.includes('@{')
    || value.endsWith('.')
  ) {
    return false;
  }
  for (const character of value) {
    const codePoint = character.codePointAt(0);
    if (
      codePoint <= 0x20
      || codePoint === 0x7f
      || GIT_REF_FORBIDDEN_CHARACTERS.has(character)
    ) {
      return false;
    }
  }
  return value.split('/').every(component =>
    component.length > 0
    && !component.startsWith('.')
    && !component.endsWith('.lock'));
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

function isUuid(value) {
  return typeof value === 'string' && UUID_PATTERN.test(value);
}

function requireUuid(value, code) {
  requireCondition(isUuid(value), code);
  return value;
}

function requireCommit(value, code) {
  requireCondition(typeof value === 'string' && COMMIT_PATTERN.test(value), code);
  return value;
}

function readConnection(connection, code) {
  requireCondition(
    isRecord(connection)
      && Array.isArray(connection.edges)
      && isRecord(connection.pageInfo)
      && connection.pageInfo.hasNextPage === false,
    code
  );
  const nodes = connection.edges.map((edge) => edge?.node);
  requireCondition(nodes.every(isRecord), code);
  return nodes;
}

function readLabels(rawLabels) {
  requireCondition(Array.isArray(rawLabels), 'RAILWAY_PR_PREVIEW_GITHUB_PR_INVALID');
  const labels = rawLabels.map((label) =>
    typeof label === 'string' ? label : label?.name);
  requireCondition(
    labels.every((label) =>
      typeof label === 'string'
      && label.length > 0
      && label.length <= 100
      && label.trim() === label),
    'RAILWAY_PR_PREVIEW_GITHUB_PR_INVALID'
  );
  return [...new Set(labels)];
}

export function validateLifecyclePullRequest(rawPullRequest, expectedPrNumber) {
  requireCondition(
    Number.isSafeInteger(expectedPrNumber) && expectedPrNumber > 0,
    'RAILWAY_PR_PREVIEW_PR_NUMBER_INVALID'
  );
  requireCondition(
    isRecord(rawPullRequest)
      && rawPullRequest.number === expectedPrNumber
      && (rawPullRequest.state === 'open' || rawPullRequest.state === 'closed')
      && typeof rawPullRequest.draft === 'boolean'
      && typeof rawPullRequest.base?.ref === 'string'
      && isValidGitHubHeadRef(rawPullRequest.base.ref)
      && rawPullRequest.base?.repo?.full_name === CONTRACT.repository
      && rawPullRequest.head?.repo?.full_name === CONTRACT.repository
      && typeof rawPullRequest.head?.ref === 'string'
      && isValidGitHubHeadRef(rawPullRequest.head.ref)
      && typeof rawPullRequest.head?.sha === 'string'
      && COMMIT_PATTERN.test(rawPullRequest.head.sha.toLowerCase()),
    'RAILWAY_PR_PREVIEW_GITHUB_PR_INVALID'
  );
  return Object.freeze({
    number: expectedPrNumber,
    state: rawPullRequest.state,
    draft: rawPullRequest.draft,
    baseRef: rawPullRequest.base.ref,
    headRef: rawPullRequest.head.ref,
    headSha: rawPullRequest.head.sha.toLowerCase(),
    repository: rawPullRequest.head.repo.full_name,
    labels: Object.freeze(readLabels(rawPullRequest.labels)),
  });
}

export function decideLifecycleAction({
  eventAction,
  eventLabelName = '',
  pullRequest,
}) {
  requireCondition(isRecord(pullRequest), 'RAILWAY_PR_PREVIEW_GITHUB_PR_INVALID');
  const optedIn = pullRequest.labels.includes(CONTRACT.optInLabel);
  const eligible = pullRequest.state === 'open'
    && !pullRequest.draft
    && pullRequest.baseRef === CONTRACT.baseBranch
    // Frozen Gaming has a separate owner-dispatched, provider-free lane.
    && pullRequest.number !== 1558
    && optedIn;

  requireCondition([
    'manual',
    'closed',
    'converted_to_draft',
    'edited',
    'unlabeled',
    'labeled',
    'opened',
    'reopened',
    'ready_for_review',
    'synchronize',
  ].includes(eventAction), 'RAILWAY_PR_PREVIEW_EVENT_ACTION_INVALID');
  if (eligible) {
    return 'reconcile';
  }
  const canOwnAControllerPreview = pullRequest.number === 1558
    || eventAction === 'closed'
    || eventAction === 'converted_to_draft'
    || eventAction === 'manual'
    || (eventAction === 'edited' && pullRequest.baseRef !== CONTRACT.baseBranch)
    || (eventAction === 'unlabeled' && eventLabelName === CONTRACT.optInLabel);
  return canOwnAControllerPreview ? 'cleanup' : 'noop';
}

export function validateLifecycleAuthority(authority, {
  requireNativeDisabled = false,
} = {}) {
  const workspaces = authority?.apiToken?.workspaces;
  const project = authority?.project;
  requireCondition(
    Array.isArray(workspaces)
      && workspaces.length === 1
      && workspaces[0]?.id === CONTRACT.workspaceId,
    'RAILWAY_PR_PREVIEW_AUTHORITY_MISMATCH'
  );
  requireCondition(
    isRecord(project)
      && project.id === CONTRACT.projectId
      && project.workspaceId === CONTRACT.workspaceId
      && project.primaryEnvironmentId === CONTRACT.productionEnvironmentId,
    'RAILWAY_PR_PREVIEW_AUTHORITY_MISMATCH'
  );
  const nativeLifecycleEnabled = project.prDeploys === true
    && project.baseEnvironmentId === CONTRACT.baseEnvironmentId;
  const nativeLifecycleDisabled = project.prDeploys === false
    && project.baseEnvironmentId === null;
  requireCondition(
    nativeLifecycleEnabled || nativeLifecycleDisabled,
    'RAILWAY_PR_PREVIEW_AUTHORITY_MISMATCH'
  );
  if (requireNativeDisabled) {
    requireCondition(
      nativeLifecycleDisabled,
      'RAILWAY_PR_PREVIEW_NATIVE_LIFECYCLE_ENABLED'
    );
  }
  return project;
}

function validateEnvironmentConfig(config, {
  allowAnyBranch = false,
  expectedBranches,
  allowCheckSuites,
  manualAuthorization,
  requireAuth0Config = false,
  errorCode = 'RAILWAY_PR_PREVIEW_OWNERSHIP_MISMATCH',
} = {}) {
  const expectedGroup = {
    color: 'blue',
    icon: null,
    isCollapsed: false,
    name: 'arcanos',
  };
  requireCondition(
    hasExactKeys(config, [
      'groups',
      'privateNetworkDisabled',
      'services',
      'sharedVariables',
    ])
      && isRecord(config.groups)
      && hasExactKeys(config.groups, [CONTRACT.serviceGroupId])
      && hasExactKeys(config.groups[CONTRACT.serviceGroupId], Object.keys(expectedGroup))
      && Object.entries(expectedGroup).every(
        ([key, value]) => config.groups[CONTRACT.serviceGroupId][key] === value
      )
      && config.privateNetworkDisabled === false
      && isRecord(config.services)
      && isRecord(config.sharedVariables)
      && Object.keys(config.sharedVariables).length === 0
      && hasExactKeys(config.services, [...SERVICE_IDS]),
    errorCode
  );
  for (const [role, service] of Object.entries(CONTRACT.services)) {
    const serviceConfig = config.services[service.id];
    const auth0Web = manualAuthorization?.profile === BOOKER_AUTH0_PROFILE && role === 'web';
    const auth0Keys = auth0Web ? [BOOKER_AUTH0_MODE_VARIABLE, BOOKER_AUTH0_OWNER_VARIABLE] : [];
    const configuredKeys = auth0Keys.filter(key => Object.hasOwn(serviceConfig?.variables ?? {}, key));
    const sourceHasExpectedKeys = hasExactKeys(
      serviceConfig?.source,
      ['branch', 'repo']
    ) || (allowCheckSuites && hasExactKeys(
      serviceConfig?.source,
      ['branch', 'checkSuites', 'repo']
    ));
    requireCondition(
      hasExactKeys(serviceConfig, [
        'build',
        ...(serviceConfig?.configFile === '' ? ['configFile'] : []),
        'deploy',
        'groupId',
        'networking',
        'source',
        'variables',
      ])
        && serviceConfig.build?.builder === 'DOCKERFILE'
        && serviceConfig.build.dockerfilePath === 'Dockerfile'
        && serviceConfig.build.buildCommand === CONTRACT.buildCommand
        && serviceConfig.deploy?.startCommand === CONTRACT.previewStartCommand
        && serviceConfig.deploy.healthcheckPath === '/readyz'
        && serviceConfig.deploy.healthcheckTimeout === 300
        && serviceConfig.deploy.drainingSeconds === 60
        && serviceConfig.deploy.restartPolicyType === 'NEVER'
        && serviceConfig.deploy.preDeployCommand == null
        && serviceConfig.deploy.cronSchedule == null
        && hasExactPreviewRegionConfig(serviceConfig.deploy.multiRegionConfig)
        && serviceConfig.groupId === CONTRACT.serviceGroupId
        && isRecord(serviceConfig.networking)
        && sourceHasExpectedKeys
        && typeof serviceConfig.source.branch === 'string'
        && (allowAnyBranch
          ? isValidGitHubHeadRef(serviceConfig.source.branch)
          : expectedBranches.includes(serviceConfig.source.branch))
        && serviceConfig.source.repo === CONTRACT.repository
        && (serviceConfig.source.checkSuites === undefined
          || serviceConfig.source.checkSuites === false)
        && hasExactKeys(serviceConfig.variables, ['ARCANOS_PROCESS_KIND', ...configuredKeys])
        && hasExactKeys(
          serviceConfig.variables.ARCANOS_PROCESS_KIND,
          ['value']
        )
        && serviceConfig.variables.ARCANOS_PROCESS_KIND.value === role,
      errorCode
    );
    if (auth0Web) {
      // Only receipt-bound cleanup may accept an interrupted strict subset; deployment requires both settings.
      requireCondition((!requireAuth0Config || configuredKeys.length === 2)
        && configuredKeys.every(key => hasExactKeys(serviceConfig.variables[key], ['value']))
        && (!configuredKeys.includes(BOOKER_AUTH0_MODE_VARIABLE)
          || serviceConfig.variables[BOOKER_AUTH0_MODE_VARIABLE].value === 'v1')
        && (!configuredKeys.includes(BOOKER_AUTH0_OWNER_VARIABLE)
          || validBookerOwnerSubject(serviceConfig.variables[BOOKER_AUTH0_OWNER_VARIABLE].value,
            manualAuthorization.ownerSubjectSha256)), errorCode);
    }
  }
}

function validatePreviewDomain(domain, {
  environmentId,
  requireActive,
  serviceId,
  prNumber,
  manualAuthorization,
}) {
  const hostname = domain?.domain;
  const marker = new RegExp(
    `(?:^|[.-])${escapeRegex(previewEnvironmentName(prNumber, manualAuthorization))}(?:[.-]|$)`,
    'iu'
  );
  requireCondition(
    isRecord(domain)
      && isUuid(domain.id)
      && domain.environmentId === environmentId
      && domain.serviceId === serviceId
      && domain.deletedAt === null
      && (requireActive
        ? domain.syncStatus === 'ACTIVE'
        : ['CREATING', 'UPDATING', 'ACTIVE'].includes(domain.syncStatus))
      && typeof hostname === 'string'
      && hostname === hostname.toLowerCase()
      && hostname.endsWith('.up.railway.app')
      && marker.test(hostname)
      && !/(?:^|[.-])production(?:[.-]|$)/iu.test(hostname),
    'RAILWAY_PR_PREVIEW_OWNERSHIP_MISMATCH'
  );
  return hostname;
}

// The base is prepared once, before admitting new forks. A null stored path on its
// own is insufficient because Railway can auto-detect a root configuration file.
function hasSealedServiceSettings(node) {
  return node.usesConfigAsCode === false
    && (node.railwayConfigFile === null || node.railwayConfigFile === '')
    && node.rootDirectory === null
    && node.dockerfilePath === 'Dockerfile'
    && node.buildCommand === CONTRACT.buildCommand
    && node.startCommand === CONTRACT.previewStartCommand
    && node.healthcheckPath === '/readyz'
    && node.healthcheckTimeout === 300
    && node.drainingSeconds === 60
    && node.restartPolicyType === 'NEVER'
    // Railway's saved default is 10 even under NEVER. The effective manifest must have null.
    && node.restartPolicyMaxRetries === 10
    && node.preDeployCommand === null
    && node.cronSchedule === null;
}

function validateServiceNode(node, {
  environmentId,
  prNumber,
  requireActiveDomains,
  role,
  manualAuthorization,
}) {
  const service = CONTRACT.services[role];
  requireCondition(
    isRecord(node)
      && isUuid(node.id)
      && node.serviceId === service.id
      && node.serviceName === service.name
      && node.environmentId === environmentId
      && node.deletedAt === null
      && node.source?.repo === CONTRACT.repository
      && node.source?.image === null
      && hasSealedServiceSettings(node)
      && (node.latestDeployment === null || isRecord(node.latestDeployment))
      && Array.isArray(node.activeDeployments)
      && node.activeDeployments.length <= 1
      && node.activeDeployments.every(isRecord)
      && isRecord(node.domains)
      && Array.isArray(node.domains.serviceDomains)
      && Array.isArray(node.domains.customDomains)
      && node.domains.customDomains.length === 0,
    'RAILWAY_PR_PREVIEW_OWNERSHIP_MISMATCH'
  );
  const domains = node.domains.serviceDomains;
  requireCondition(
    requireActiveDomains ? domains.length === 1 : domains.length <= 1,
    'RAILWAY_PR_PREVIEW_OWNERSHIP_MISMATCH'
  );
  const hostname = domains.length === 1
    ? validatePreviewDomain(domains[0], {
        environmentId,
        requireActive: requireActiveDomains,
        serviceId: service.id,
        prNumber,
        manualAuthorization,
      })
    : null;
  return { hostname, node };
}

export function validateOwnedPreviewEnvironment(environment, {
  allowAnyHeadRef = false,
  headRef = undefined,
  prNumber,
  requireActiveDomains = false,
  manualAuthorization,
  requireAuth0Config = false,
} = {}) {
  requireCondition(
    Number.isSafeInteger(prNumber) && prNumber > 0,
    'RAILWAY_PR_PREVIEW_PR_NUMBER_INVALID'
  );
  const expectedName = previewEnvironmentName(prNumber, manualAuthorization);
  requireCondition(
    isRecord(environment)
      && isUuid(environment.id)
      && !PROTECTED_ENVIRONMENT_IDS.has(environment.id)
      && environment.name === expectedName
      && environment.projectId === CONTRACT.projectId
      && environment.isEphemeral === true
      && environment.deletedAt === null
      && environment.sourceEnvironment?.id === CONTRACT.baseEnvironmentId
      && environment.meta === null,
    'RAILWAY_PR_PREVIEW_OWNERSHIP_MISMATCH'
  );
  validateEnvironmentConfig(environment.config, {
    allowAnyBranch: allowAnyHeadRef,
    allowCheckSuites: true,
    expectedBranches: [CONTRACT.baseBranch, headRef],
    manualAuthorization,
    requireAuth0Config,
  });
  const serviceNodes = readConnection(
    environment.serviceInstances,
    'RAILWAY_PR_PREVIEW_OWNERSHIP_MISMATCH'
  );
  const volumeNodes = readConnection(
    environment.volumeInstances,
    'RAILWAY_PR_PREVIEW_OWNERSHIP_MISMATCH'
  );
  const triggerNodes = readConnection(
    environment.deploymentTriggers,
    'RAILWAY_PR_PREVIEW_OWNERSHIP_MISMATCH'
  );
  requireCondition(
    volumeNodes.length === 0
      && serviceNodes.length === 2
      && new Set(serviceNodes.map((node) => node.id)).size === 2
      && new Set(serviceNodes.map((node) => node.serviceId)).size === 2
      && serviceNodes.every((node) => SERVICE_IDS.has(node.serviceId)),
    'RAILWAY_PR_PREVIEW_OWNERSHIP_MISMATCH'
  );
  const triggerIds = new Set();
  for (const trigger of triggerNodes) {
    requireCondition(
      isUuid(trigger.id)
        && !triggerIds.has(trigger.id)
        && trigger.projectId === CONTRACT.projectId
        && trigger.environmentId === environment.id
        && SERVICE_IDS.has(trigger.serviceId)
        && trigger.repository === CONTRACT.repository
        && typeof trigger.branch === 'string'
        && (allowAnyHeadRef
          ? isValidGitHubHeadRef(trigger.branch)
          : trigger.branch === CONTRACT.baseBranch
          || (headRef !== undefined && trigger.branch === headRef))
        && trigger.provider === 'github'
        && trigger.checkSuites === false,
      'RAILWAY_PR_PREVIEW_OWNERSHIP_MISMATCH'
    );
    triggerIds.add(trigger.id);
  }
  const byServiceId = new Map(serviceNodes.map((node) => [node.serviceId, node]));
  const worker = validateServiceNode(byServiceId.get(CONTRACT.services.worker.id), {
    environmentId: environment.id,
    prNumber,
    requireActiveDomains,
    role: 'worker',
    manualAuthorization,
  });
  const web = validateServiceNode(byServiceId.get(CONTRACT.services.web.id), {
    environmentId: environment.id,
    prNumber,
    requireActiveDomains,
    role: 'web',
    manualAuthorization,
  });
  return Object.freeze({
    environmentId: environment.id,
    worker,
    web,
  });
}

// Claiming the IaC partial can materialize an otherwise empty metadata object.
// Only the pinned base may use this shape. Fork ownership is checked separately.
function hasOwnedBaseMetadata({ meta, iacPartials }) {
  const addresses = Object.values(CONTRACT.services).map(service => `service.${service.name}`);
  if (!hasExactKeys(iacPartials, addresses)
    || !addresses.every(address => iacPartials[address] === 'arcanos-app')) return false;
  return meta === null || (hasExactKeys(meta, [
    'prNumber', 'prRepo', 'branch', 'baseBranch', 'prTitle', 'prCommentId',
    'latestSuccessfulGitHubDeploymentId', 'skippedResourceIds',
  ]) && Object.values(meta).every(value => value === null));
}

export function validateBasePreviewEnvironment(environment) {
  requireCondition(
    isRecord(environment)
      && environment.id === CONTRACT.baseEnvironmentId
      && environment.name === CONTRACT.baseEnvironmentName
      && environment.projectId === CONTRACT.projectId
      && environment.isEphemeral === false
      && environment.deletedAt === null
      && environment.sourceEnvironment?.id === CONTRACT.baseSourceEnvironmentId
      && hasOwnedBaseMetadata(environment),
    'RAILWAY_PR_PREVIEW_BASE_MISMATCH'
  );
  validateEnvironmentConfig(environment.config, {
    allowCheckSuites: false,
    errorCode: 'RAILWAY_PR_PREVIEW_BASE_MISMATCH',
    expectedBranches: [CONTRACT.baseBranch],
  });
  const triggers = readConnection(
    environment.deploymentTriggers,
    'RAILWAY_PR_PREVIEW_BASE_MISMATCH'
  );
  const servicesForBase = readConnection(
    environment.serviceInstances,
    'RAILWAY_PR_PREVIEW_BASE_MISMATCH'
  );
  const volumes = readConnection(
    environment.volumeInstances,
    'RAILWAY_PR_PREVIEW_BASE_MISMATCH'
  );
  requireCondition(
    triggers.length === 0
      && volumes.length === 0
      && servicesForBase.length === 2
      && new Set(servicesForBase.map((node) => node.serviceId)).size === 2,
    'RAILWAY_PR_PREVIEW_BASE_MISMATCH'
  );
  for (const [role, service] of Object.entries(CONTRACT.services)) {
    const nodes = servicesForBase.filter((node) => node.serviceId === service.id);
    requireCondition(nodes.length === 1, 'RAILWAY_PR_PREVIEW_BASE_MISMATCH');
    const node = nodes[0];
    const expectedDomain = role === 'worker'
      ? 'arcanos-worker-pr-preview-base-20260812.up.railway.app'
      : 'arcanos-v2-pr-preview-base-20260812.up.railway.app';
    requireCondition(
      node.id === service.baseInstanceId
        && node.environmentId === CONTRACT.baseEnvironmentId
        && node.serviceName === service.name
        && node.deletedAt === null
        && node.source?.repo === CONTRACT.repository
        && node.source?.image === null
        && hasSealedServiceSettings(node)
        && node.latestDeployment === null
        && Array.isArray(node.activeDeployments)
        && node.activeDeployments.length === 0
        && Array.isArray(node.domains?.serviceDomains)
        && node.domains.serviceDomains.length === 1
        && isUuid(node.domains.serviceDomains[0]?.id)
        && node.domains.serviceDomains[0]?.domain === expectedDomain
        && node.domains.serviceDomains[0]?.environmentId === CONTRACT.baseEnvironmentId
        && node.domains.serviceDomains[0]?.serviceId === service.id
        && node.domains.serviceDomains[0]?.deletedAt === null
        && node.domains.serviceDomains[0]?.syncStatus === 'ACTIVE'
        && Array.isArray(node.domains?.customDomains)
        && node.domains.customDomains.length === 0
        && role === service.role,
      'RAILWAY_PR_PREVIEW_BASE_MISMATCH'
    );
  }
  return environment;
}

export function validatePreviewDeployment(deployment, {
  deploymentId,
  environmentId,
  serviceId,
  commitSha,
}) {
  requireUuid(deploymentId, 'RAILWAY_PR_PREVIEW_DEPLOYMENT_MISMATCH');
  requireUuid(environmentId, 'RAILWAY_PR_PREVIEW_DEPLOYMENT_MISMATCH');
  requireCondition(SERVICE_IDS.has(serviceId), 'RAILWAY_PR_PREVIEW_DEPLOYMENT_MISMATCH');
  requireCommit(commitSha, 'RAILWAY_PR_PREVIEW_DEPLOYMENT_MISMATCH');
  const meta = deployment?.meta;
  const manifest = meta?.serviceManifest;
  const build = manifest?.build;
  const deploy = manifest?.deploy;
  requireCondition(
    isRecord(deployment)
      && deployment.id === deploymentId
      && deployment.projectId === CONTRACT.projectId
      && deployment.environmentId === environmentId
      && deployment.serviceId === serviceId
      && deployment.status === 'SUCCESS'
      && deployment.deploymentStopped === false
      && isRecord(meta)
      && meta.repo === CONTRACT.repository
      && meta.commitHash?.toLowerCase() === commitSha
      && hasNoFileOverrides(meta, true)
      && meta.buildOnly === false
      && meta.reason === 'deploy'
      && meta.rootDirectory === null
      && Array.isArray(meta.volumeMounts)
      && meta.volumeMounts.length === 0
      && isRecord(build)
      && build.builder === 'DOCKERFILE'
      && build.dockerfilePath === 'Dockerfile'
      && build.buildCommand === CONTRACT.buildCommand
      && build.buildEnvironment === 'V3'
      && Array.isArray(build.watchPatterns)
      && build.watchPatterns.length === 0
      && isRecord(deploy)
      && deploy.startCommand === CONTRACT.previewStartCommand
      && deploy.healthcheckPath === '/readyz'
      && deploy.healthcheckTimeout === 300
      && deploy.drainingSeconds === 60
      && deploy.restartPolicyType === 'NEVER'
      && deploy.restartPolicyMaxRetries === null
      && deploy.preDeployCommand === null
      && deploy.cronSchedule === null
      && deploy.runtime === 'V2'
      && deploy.numReplicas === 1
      && hasExactPreviewRegionConfig(deploy.multiRegionConfig)
      && deploy.requiredMountPath === null,
    'RAILWAY_PR_PREVIEW_DEPLOYMENT_MISMATCH'
  );
  return deployment;
}

function readRoleNode(environment, role) {
  const serviceId = CONTRACT.services[role].id;
  const servicesInEnvironment = readConnection(
    environment.serviceInstances,
    'RAILWAY_PR_PREVIEW_OWNERSHIP_MISMATCH'
  );
  const matches = servicesInEnvironment.filter((node) => node.serviceId === serviceId);
  requireCondition(matches.length === 1, 'RAILWAY_PR_PREVIEW_OWNERSHIP_MISMATCH');
  return matches[0];
}

function validateObservedDeploymentIdentity(deployment, {
  environmentId,
  serviceId,
  code = 'RAILWAY_PR_PREVIEW_ACTIVE_DEPLOYMENT_AMBIGUOUS',
}) {
  requireCondition(
    isRecord(deployment)
      && isUuid(deployment.id)
      && deployment.projectId === CONTRACT.projectId
      && deployment.environmentId === environmentId
      && deployment.serviceId === serviceId
      && deployment.meta?.repo === CONTRACT.repository
      && typeof deployment.meta?.commitHash === 'string'
      && COMMIT_PATTERN.test(deployment.meta.commitHash.toLowerCase()),
    code
  );
  return deployment;
}

function validatePriorActiveDeployment(deployment, options) {
  validateObservedDeploymentIdentity(deployment, options);
  requireCondition(
    deployment.status === 'SUCCESS' && deployment.deploymentStopped === false,
    'RAILWAY_PR_PREVIEW_ACTIVE_DEPLOYMENT_AMBIGUOUS'
  );
}

function selectRoleDeployment(environment, role, commitSha) {
  const node = readRoleNode(environment, role);
  const active = node.activeDeployments;
  requireCondition(
    Array.isArray(active) && active.length <= 1,
    'RAILWAY_PR_PREVIEW_ACTIVE_DEPLOYMENT_AMBIGUOUS'
  );
  const serviceId = CONTRACT.services[role].id;
  const activeDeployment = active[0] ?? null;
  if (activeDeployment) {
    validatePriorActiveDeployment(activeDeployment, {
      environmentId: environment.id,
      serviceId,
    });
  }
  const latest = node.latestDeployment;
  if (latest !== null) {
    validateObservedDeploymentIdentity(latest, {
      environmentId: environment.id,
      serviceId,
      code: 'RAILWAY_PR_PREVIEW_DEPLOYMENT_CONFLICT',
    });
    const latestCommit = latest.meta.commitHash.toLowerCase();
    if (latest.id !== activeDeployment?.id) {
      if (PENDING_DEPLOYMENT_STATUSES.has(latest.status)) {
        requireCondition(
          latestCommit === commitSha,
          'RAILWAY_PR_PREVIEW_DEPLOYMENT_CONFLICT'
        );
        return { deployment: latest, state: 'pending' };
      }
      if (latest.status === 'SUCCESS') {
        requireCondition(
          latestCommit === commitSha && latest.deploymentStopped === false,
          'RAILWAY_PR_PREVIEW_DEPLOYMENT_CONFLICT'
        );
        return { deployment: latest, state: 'pending' };
      }
      requireCondition(
        FAILED_DEPLOYMENT_STATUSES.has(latest.status),
        'RAILWAY_PR_PREVIEW_DEPLOYMENT_STATUS_UNKNOWN'
      );
    }
  }
  if (activeDeployment?.meta.commitHash.toLowerCase() !== commitSha) {
    return null;
  }
  validatePreviewDeployment(activeDeployment, {
    deploymentId: activeDeployment.id,
    environmentId: environment.id,
    serviceId,
    commitSha,
  });
  return { deployment: activeDeployment, state: 'active' };
}

function assertWorkerFirstState(environment, commitSha) {
  const worker = selectRoleDeployment(environment, 'worker', commitSha);
  const web = selectRoleDeployment(environment, 'web', commitSha);
  if (web !== null) {
    requireCondition(
      worker?.state === 'active',
      'RAILWAY_PR_PREVIEW_WORKER_FIRST_CONFLICT'
    );
  }
}

function validateReadiness(readiness, {
  role,
  prNumber,
  commitSha,
}) {
  const shared = isRecord(readiness)
    && readiness.ready === true
    && readiness.processKind === role
    && readiness.prNumber === prNumber
    && readiness.sourceCommit === commitSha;
  if (role === 'worker') {
    requireCondition(
      shared && readiness.mode === 'passive-pr-preview',
      'RAILWAY_PR_PREVIEW_READINESS_MISMATCH'
    );
    return;
  }
  requireCondition(
    shared
      && readiness.mode === 'native-pr-application-e2e-v1'
      && readiness.applicationImported === true
      && readiness.fixturesSealed === true
      && readiness.protectedEffectsEnabled === false
      && readiness.protectsMaliciousPr === false
      && readiness.requiresPlatformSecretIsolationForUntrustedCode === true,
    'RAILWAY_PR_PREVIEW_READINESS_MISMATCH'
  );
}

async function requireCurrentPullRequest({
  expected,
  verifyCurrentPullRequest,
}) {
  requireCondition(
    typeof verifyCurrentPullRequest === 'function',
    'RAILWAY_PR_PREVIEW_GITHUB_REVALIDATION_REQUIRED'
  );
  const current = await verifyCurrentPullRequest();
  const manualAuthorization = manualDraftPullRequests.get(expected);
  if (manualAuthorization) {
    requireManualDraftAuthorization(manualAuthorization);
  }
  requireCondition(
    current.number === expected.number
      && current.number !== 1558
      && current.state === 'open'
      && (manualAuthorization
        ? current.draft === true && manualDraftPullRequests.get(current) === manualAuthorization
        : current.draft === false)
      && expected.baseRef === CONTRACT.baseBranch
      && current.baseRef === CONTRACT.baseBranch
      && current.repository === CONTRACT.repository
      && current.headRef === expected.headRef
      && current.headSha === expected.headSha
      && (manualAuthorization || current.labels.includes(CONTRACT.optInLabel)),
    'RAILWAY_PR_PREVIEW_GITHUB_STATE_CHANGED'
  );
  return current;
}

function previewMatches(environments, expectedName) {
  requireCondition(Array.isArray(environments), 'RAILWAY_PR_PREVIEW_INVENTORY_INVALID');
  return environments.filter((environment) => environment?.name === expectedName);
}

function assertNoInitialDeploymentRace(environment) {
  for (const role of ['worker', 'web']) {
    const node = readRoleNode(environment, role);
    requireCondition(
      node.latestDeployment === null
        && Array.isArray(node.activeDeployments)
        && node.activeDeployments.length === 0,
      'RAILWAY_PR_PREVIEW_TRIGGER_RACE'
    );
  }
}

function readObservedDeploymentIds(environment) {
  const ids = new Set();
  for (const role of ['worker', 'web']) {
    const node = readRoleNode(environment, role);
    const observed = [
      node.latestDeployment,
      ...(Array.isArray(node.activeDeployments) ? node.activeDeployments : []),
    ].filter((deployment) => deployment !== null);
    for (const deployment of observed) {
      requireCondition(
        isRecord(deployment) && isUuid(deployment.id),
        'RAILWAY_PR_PREVIEW_DEPLOYMENT_MISMATCH'
      );
      ids.add(deployment.id);
    }
  }
  return ids;
}

async function sleepProjection(railway, milliseconds) {
  if (typeof railway.sleep === 'function') {
    await railway.sleep(milliseconds);
  }
}

async function waitForOwnedEnvironment({
  environmentId,
  headRef,
  prNumber,
  railway,
  requireActiveDomains = false,
  expectedDeployments = undefined,
  commitSha = undefined,
  manualAuthorization,
  requireAuth0Config = false,
}) {
  let lastProjectionError;
  for (let attempt = 0; attempt < PROJECTION_POLL_ATTEMPTS; attempt += 1) {
    try {
      const environment = await railway.readEnvironment(environmentId);
      const ownership = validateOwnedPreviewEnvironment(environment, {
        headRef,
        prNumber,
        requireActiveDomains,
        manualAuthorization,
        requireAuth0Config,
      });
      if (expectedDeployments) {
        for (const [role, deploymentId] of Object.entries(expectedDeployments)) {
          assertExactActiveRole(environment, {
            role,
            deploymentId,
            commitSha,
          });
        }
      }
      return { environment, ownership };
    } catch (error) {
      if (!(error instanceof RailwayPrPreviewLifecycleError)) {
        throw error;
      }
      lastProjectionError = error;
    }
    await sleepProjection(railway, PROJECTION_POLL_INTERVAL_MS);
  }
  throw lastProjectionError
    ?? new RailwayPrPreviewLifecycleError('RAILWAY_PR_PREVIEW_PROJECTION_TIMEOUT');
}

async function waitForEnvironmentInventory({
  environmentId,
  expectedName,
  railway,
}) {
  let lastReadError;
  for (let attempt = 0; attempt < PROJECTION_POLL_ATTEMPTS; attempt += 1) {
    try {
      const matches = previewMatches(await railway.listEnvironments(), expectedName);
      requireCondition(matches.length <= 1, 'RAILWAY_PR_PREVIEW_ENVIRONMENT_AMBIGUOUS');
      if (matches.length === 1) {
        requireCondition(
          matches[0].id === environmentId,
          'RAILWAY_PR_PREVIEW_CREATE_MISMATCH'
        );
        return matches[0];
      }
    } catch (error) {
      if (!(error instanceof RailwayPrPreviewLifecycleError)) {
        throw error;
      }
      lastReadError = error;
    }
    await sleepProjection(railway, PROJECTION_POLL_INTERVAL_MS);
  }
  throw lastReadError
    ?? new RailwayPrPreviewLifecycleError(
      'RAILWAY_PR_PREVIEW_CREATE_VISIBILITY_TIMEOUT'
    );
}

async function quiesceTriggers({ environment, pullRequest, railway, requireAuth0Config = false }) {
  const before = readObservedDeploymentIds(environment);
  await railway.removeAndVerifyTriggers(environment, pullRequest);
  const { environment: latest } = await waitForOwnedEnvironment({
    environmentId: environment.id,
    headRef: pullRequest.headRef,
    prNumber: pullRequest.number,
    railway,
    manualAuthorization: manualDraftPullRequests.get(pullRequest),
    requireAuth0Config,
  });
  const triggers = readConnection(
    latest.deploymentTriggers,
    'RAILWAY_PR_PREVIEW_TRIGGER_MISMATCH'
  );
  requireCondition(triggers.length === 0, 'RAILWAY_PR_PREVIEW_TRIGGER_REAPPEARED');
  const after = readObservedDeploymentIds(latest);
  requireCondition(
    [...after].every((deploymentId) => before.has(deploymentId)),
    'RAILWAY_PR_PREVIEW_TRIGGER_RACE'
  );
  return latest;
}

async function waitForReadiness({
  baseUrl,
  commitSha,
  prNumber,
  railway,
  role,
}) {
  let lastError;
  for (let attempt = 0; attempt < READINESS_POLL_ATTEMPTS; attempt += 1) {
    try {
      const readiness = await railway.readReadiness({
        baseUrl,
        commitSha,
        prNumber,
        role,
      });
      validateReadiness(readiness, { role, prNumber, commitSha });
      return readiness;
    } catch (error) {
      if (!(error instanceof RailwayPrPreviewLifecycleError)) {
        throw error;
      }
      lastError = error;
    }
    await sleepProjection(railway, READINESS_POLL_INTERVAL_MS);
  }
  throw lastError
    ?? new RailwayPrPreviewLifecycleError('RAILWAY_PR_PREVIEW_READINESS_TIMEOUT');
}

async function ensureRoleDeployment({
  environment,
  role,
  pullRequest,
  railway,
  verifyCurrentPullRequest,
}) {
  const existing = selectRoleDeployment(
    environment,
    role,
    pullRequest.headSha
  );
  const serviceId = CONTRACT.services[role].id;
  if (existing?.state === 'active') {
    return existing.deployment.id;
  }
  if (existing?.state === 'pending') {
    const observed = await railway.waitForDeployment({
      commitSha: pullRequest.headSha,
      deploymentId: existing.deployment.id,
      environmentId: environment.id,
      serviceId,
    });
    validatePreviewDeployment(observed, {
      deploymentId: existing.deployment.id,
      environmentId: environment.id,
      serviceId,
      commitSha: pullRequest.headSha,
    });
    return existing.deployment.id;
  }
  await requireCurrentPullRequest({ expected: pullRequest, verifyCurrentPullRequest });
  const deploymentId = await railway.deployExact({
    commitSha: pullRequest.headSha,
    environmentId: environment.id,
    serviceId,
  });
  requireUuid(deploymentId, 'RAILWAY_PR_PREVIEW_DEPLOYMENT_ID_INVALID');
  const observed = await railway.waitForDeployment({
    commitSha: pullRequest.headSha,
    deploymentId,
    environmentId: environment.id,
    serviceId,
  });
  validatePreviewDeployment(observed, {
    deploymentId,
    environmentId: environment.id,
    serviceId,
    commitSha: pullRequest.headSha,
  });
  return deploymentId;
}

function assertExactActiveRole(environment, {
  role,
  deploymentId,
  commitSha,
}) {
  const node = readRoleNode(environment, role);
  requireCondition(
    Array.isArray(node.activeDeployments)
      && node.activeDeployments.length === 1
      && node.activeDeployments[0]?.id === deploymentId,
    'RAILWAY_PR_PREVIEW_ACTIVE_DEPLOYMENT_AMBIGUOUS'
  );
  validatePreviewDeployment(node.activeDeployments[0], {
    deploymentId,
    environmentId: environment.id,
    serviceId: CONTRACT.services[role].id,
    commitSha,
  });
  if (node.latestDeployment !== null && node.latestDeployment.id !== deploymentId) {
    validateObservedDeploymentIdentity(node.latestDeployment, {
      environmentId: environment.id,
      serviceId: CONTRACT.services[role].id,
      code: 'RAILWAY_PR_PREVIEW_DEPLOYMENT_CONFLICT',
    });
    requireCondition(
      FAILED_DEPLOYMENT_STATUSES.has(node.latestDeployment.status),
      'RAILWAY_PR_PREVIEW_DEPLOYMENT_CONFLICT'
    );
  }
}

export async function reconcileRailwayPrPreview({
  pullRequest,
  railway,
  verifyCurrentPullRequest,
}) {
  requireCondition(isRecord(railway), 'RAILWAY_PR_PREVIEW_ADAPTER_INVALID');
  await railway.validateAuthority({ requireNativeDisabled: true });
  const base = await railway.readBaseEnvironment();
  if (typeof railway.validateBaseEnvironment === 'function') {
    railway.validateBaseEnvironment(base);
  } else {
    validateBasePreviewEnvironment(base);
  }

  const manualAuthorization = manualDraftPullRequests.get(pullRequest);
  const expectedName = previewEnvironmentName(pullRequest.number, manualAuthorization);
  let requireAuth0Config = false;
  let matches = previewMatches(await railway.listEnvironments(), expectedName);
  requireCondition(matches.length <= 1, 'RAILWAY_PR_PREVIEW_ENVIRONMENT_AMBIGUOUS');
  requireCondition(!manualAuthorization || matches.length === 0, 'RAILWAY_PR_PREVIEW_MANUAL_EXISTING_ENVIRONMENT');
  let target;
  if (matches.length === 0) {
    await requireCurrentPullRequest({ expected: pullRequest, verifyCurrentPullRequest });
    const created = await railway.createEnvironment({
      projectId: CONTRACT.projectId,
      name: expectedName,
      sourceEnvironmentId: CONTRACT.baseEnvironmentId,
      ephemeral: true,
      skipInitialDeploys: true,
      stageInitialChanges: false,
      applyChangesInBackground: false,
    }, manualAuthorization);
    requireCondition(
      isRecord(created)
        && isUuid(created.id)
        && created.name === expectedName
        && created.projectId === CONTRACT.projectId
        && created.isEphemeral === true
        && created.sourceEnvironment?.id === CONTRACT.baseEnvironmentId,
      'RAILWAY_PR_PREVIEW_CREATE_MISMATCH'
    );
    try {
      await waitForEnvironmentInventory({
        environmentId: created.id,
        expectedName,
        railway,
      });
      ({ environment: target } = await waitForOwnedEnvironment({
        environmentId: created.id,
        headRef: pullRequest.headRef,
        prNumber: pullRequest.number,
        railway,
        manualAuthorization,
      }));
      assertNoInitialDeploymentRace(target);
      target = await quiesceTriggers({ environment: target, pullRequest, railway });
      assertNoInitialDeploymentRace(target);
    } catch (error) {
      if (typeof railway.deleteAndVerifyEnvironment === 'function') {
        await railway.deleteAndVerifyEnvironment(created, manualAuthorization);
      }
      throw error;
    }
  } else {
    ({ environment: target } = await waitForOwnedEnvironment({
      environmentId: matches[0].id,
      headRef: pullRequest.headRef,
      prNumber: pullRequest.number,
      railway,
      manualAuthorization,
    }));
    target = await quiesceTriggers({ environment: target, pullRequest, railway });
  }

  if (manualAuthorization?.profile === BOOKER_AUTH0_PROFILE) {
    await requireCurrentPullRequest({ expected: pullRequest, verifyCurrentPullRequest });
    await railway.configureManualBookerAuth0({ environment: target, authorization: manualAuthorization });
    requireAuth0Config = true;
  }
  assertWorkerFirstState(target, pullRequest.headSha);

  const workerDeploymentId = await ensureRoleDeployment({
    environment: target,
    role: 'worker',
    pullRequest,
    railway,
    verifyCurrentPullRequest,
  });
  ({ environment: target } = await waitForOwnedEnvironment({
    commitSha: pullRequest.headSha,
    environmentId: target.id,
    expectedDeployments: { worker: workerDeploymentId },
    headRef: pullRequest.headRef,
    prNumber: pullRequest.number,
    railway,
    manualAuthorization,
    requireAuth0Config,
  }));
  target = await quiesceTriggers({ environment: target, pullRequest, railway, requireAuth0Config });
  assertExactActiveRole(target, {
    commitSha: pullRequest.headSha,
    deploymentId: workerDeploymentId,
    role: 'worker',
  });

  await requireCurrentPullRequest({ expected: pullRequest, verifyCurrentPullRequest });
  const webDeploymentId = await ensureRoleDeployment({
    environment: target,
    role: 'web',
    pullRequest,
    railway,
    verifyCurrentPullRequest,
  });
  await requireCurrentPullRequest({ expected: pullRequest, verifyCurrentPullRequest });
  let readyProjection = await waitForOwnedEnvironment({
    commitSha: pullRequest.headSha,
    environmentId: target.id,
    expectedDeployments: {
      web: webDeploymentId,
      worker: workerDeploymentId,
    },
    headRef: pullRequest.headRef,
    prNumber: pullRequest.number,
    railway,
    requireActiveDomains: true,
    manualAuthorization,
    requireAuth0Config,
  });
  target = await quiesceTriggers({
    environment: readyProjection.environment,
    pullRequest,
    railway,
    requireAuth0Config,
  });
  await requireCurrentPullRequest({ expected: pullRequest, verifyCurrentPullRequest });
  readyProjection = await waitForOwnedEnvironment({
    commitSha: pullRequest.headSha,
    environmentId: target.id,
    expectedDeployments: {
      web: webDeploymentId,
      worker: workerDeploymentId,
    },
    headRef: pullRequest.headRef,
    prNumber: pullRequest.number,
    railway,
    requireActiveDomains: true,
    manualAuthorization,
    requireAuth0Config,
  });
  const ownership = readyProjection.ownership;
  requireCondition(
    readConnection(
      readyProjection.environment.deploymentTriggers,
      'RAILWAY_PR_PREVIEW_TRIGGER_MISMATCH'
    ).length === 0,
    'RAILWAY_PR_PREVIEW_TRIGGER_REAPPEARED'
  );

  await waitForReadiness({
    baseUrl: `https://${ownership.worker.hostname}`,
    commitSha: pullRequest.headSha,
    prNumber: pullRequest.number,
    railway,
    role: 'worker',
  });
  await waitForReadiness({
    baseUrl: `https://${ownership.web.hostname}`,
    commitSha: pullRequest.headSha,
    prNumber: pullRequest.number,
    railway,
    role: 'web',
  });

  return Object.freeze({
    action: 'reconcile',
    environmentId: target.id,
    headSha: pullRequest.headSha,
    prNumber: pullRequest.number,
    webBaseUrl: `https://${ownership.web.hostname}`,
    webDeploymentId,
    workerBaseUrl: `https://${ownership.worker.hostname}`,
    workerDeploymentId,
  });
}

export async function cleanupRailwayPrPreview({
  pullRequest,
  railway,
  verifyCurrentPullRequest = undefined,
}) {
  await railway.validateAuthority({ requireNativeDisabled: false });
  const expectedName = `${CONTRACT.environmentPrefix}${pullRequest.number}`;
  const matches = previewMatches(await railway.listEnvironments(), expectedName);
  requireCondition(matches.length <= 1, 'RAILWAY_PR_PREVIEW_ENVIRONMENT_AMBIGUOUS');
  if (matches.length === 0) {
    return Object.freeze({
      action: 'cleanup',
      deleted: false,
      prNumber: pullRequest.number,
    });
  }
  requireCondition(
    typeof verifyCurrentPullRequest === 'function',
    'RAILWAY_PR_PREVIEW_GITHUB_REVALIDATION_REQUIRED'
  );
  const target = await railway.readEnvironment(matches[0].id);
  validateOwnedPreviewEnvironment(target, {
    allowAnyHeadRef: true,
    headRef: pullRequest.headRef,
    prNumber: pullRequest.number,
  });
  const current = await verifyCurrentPullRequest();
  requireCondition(
    current.number === pullRequest.number
      && current.repository === CONTRACT.repository
      && current.headRef === pullRequest.headRef
      && current.headSha === pullRequest.headSha
      && decideLifecycleAction({
        eventAction: 'manual',
        pullRequest: current,
      }) !== 'reconcile',
    'RAILWAY_PR_PREVIEW_GITHUB_STATE_CHANGED'
  );
  await railway.deleteAndVerifyEnvironment(target);
  return Object.freeze({
    action: 'cleanup',
    deleted: true,
    environmentId: target.id,
    prNumber: pullRequest.number,
  });
}

export async function discoverRailwayPrPreviewNumbers({ github, railway }) {
  requireCondition(
    isRecord(github) && isRecord(railway),
    'RAILWAY_PR_PREVIEW_ADAPTER_INVALID'
  );
  await railway.validateAuthority({ requireNativeDisabled: false });
  const numbers = new Set();
  const prefixPattern = new RegExp(
    `^${ENVIRONMENT_PREFIX_PATTERN}([1-9][0-9]*)$`,
    'u'
  );
  for (const environment of await railway.listEnvironments()) {
    const match = prefixPattern.exec(environment.name);
    if (!match) {
      continue;
    }
    const prNumber = Number.parseInt(match[1], 10);
    requireCondition(
      Number.isSafeInteger(prNumber) && prNumber > 0,
      'RAILWAY_PR_PREVIEW_PR_NUMBER_INVALID'
    );
    numbers.add(prNumber);
  }
  for (const rawPullRequest of await github.listOpenPullRequests()) {
    const inScope = rawPullRequest?.base?.ref === CONTRACT.baseBranch
      && rawPullRequest.base?.repo?.full_name === CONTRACT.repository
      && rawPullRequest.head?.repo?.full_name === CONTRACT.repository
      && Array.isArray(rawPullRequest.labels)
      && rawPullRequest.labels.some((label) => label?.name === CONTRACT.optInLabel);
    if (!inScope) {
      continue;
    }
    const pullRequest = validateLifecyclePullRequest(
      rawPullRequest,
      rawPullRequest.number
    );
    numbers.add(pullRequest.number);
  }
  requireCondition(numbers.size <= 100, 'RAILWAY_PR_PREVIEW_SWEEP_LIMIT_EXCEEDED');
  return Object.freeze([...numbers].sort((left, right) => left - right));
}

async function readBoundedJson(response, maxBytes, code) {
  requireCondition(response?.body && typeof response.body.getReader === 'function', code);
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    total += value.byteLength;
    requireCondition(total <= maxBytes, code);
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    fail(code);
  }
}

export class RailwayGraphqlApi {
  constructor({ token, fetchImpl = globalThis.fetch, sleepImpl = undefined }) {
    requireCondition(
      typeof token === 'string'
        && token.length >= 20
        && token.trim() === token,
      'RAILWAY_PR_PREVIEW_TOKEN_INVALID'
    );
    requireCondition(typeof fetchImpl === 'function', 'RAILWAY_PR_PREVIEW_FETCH_UNAVAILABLE');
    this.token = token;
    this.fetchImpl = fetchImpl;
    this.sleepImpl = sleepImpl ?? ((milliseconds) =>
      new Promise((resolve) => setTimeout(resolve, milliseconds)));
  }

  async requestRaw(query, variables = {}) {
    let response;
    const signal = AbortSignal.timeout(API_TIMEOUT_MS);
    try {
      response = await this.fetchImpl(RAILWAY_API_URL, {
        method: 'POST',
        redirect: 'error',
        signal,
        headers: {
          authorization: `Bearer ${this.token}`,
          'content-type': 'application/json',
          'user-agent': 'arcanos-railway-pr-preview-lifecycle/1',
        },
        body: JSON.stringify({ query, variables }),
      });
    } catch (error) {
      failApi(transportFailureCategory(error, signal), query);
    }
    if (!response || typeof response.ok !== 'boolean'
      || !Number.isInteger(response.status) || response.status < 100 || response.status > 599) {
      failApi('RAILWAY_PREVIEW_RESPONSE_INVALID', query);
    }
    // These HTTP statuses are sufficient evidence even when the error body is
    // absent or malformed. Do not echo or depend on its private contents.
    const httpCategory = response.status === 401 ? 'RAILWAY_PREVIEW_AUTHENTICATION_FAILED'
      : response.status === 403 ? 'RAILWAY_PREVIEW_AUTHORIZATION_FAILED'
        : response.status === 429 ? 'RAILWAY_PREVIEW_RATE_LIMITED'
          : response.status >= 500 ? 'RAILWAY_PREVIEW_API_UNEXPECTED_FAILURE' : undefined;
    if (httpCategory) {
      // Discard unread error content and release its transport without logging it.
      void response.body?.cancel?.().catch(() => {});
      failApi(httpCategory, query, response.status);
    }
    let body;
    try {
      body = await readBoundedJson(
        response,
        API_RESPONSE_LIMIT_BYTES,
        'RAILWAY_PR_PREVIEW_API_FAILED'
      );
    } catch (error) {
      failApi(error instanceof RailwayPrPreviewLifecycleError
        ? 'RAILWAY_PREVIEW_RESPONSE_INVALID' : transportFailureCategory(error, signal),
      query, response.status);
    }
    if (!isRecord(body)) {
      failApi('RAILWAY_PREVIEW_RESPONSE_INVALID', query, response.status);
    }
    if (!response.ok) {
      failApi(body.errors === undefined ? 'RAILWAY_PREVIEW_API_UNEXPECTED_FAILURE'
        : graphqlFailureCategory(body.errors), query, response.status);
    }
    return { body, httpStatus: response.status };
  }

  async graphql(query, variables = {}) {
    const { body, httpStatus } = await this.requestRaw(query, variables);
    if (body.errors !== undefined && (!Array.isArray(body.errors) || body.errors.length > 0)) {
      failApi(graphqlFailureCategory(body.errors), query, httpStatus);
    }
    if (!isRecord(body.data)) {
      failApi('RAILWAY_PREVIEW_RESPONSE_INVALID', query, httpStatus);
    }
    return body.data;
  }

  async validateTokenType() {
    const { body } = await this.requestRaw(TOKEN_TYPE_QUERY);
    requireCondition(
      body.data?.me == null
        && Array.isArray(body.errors)
        && body.errors.length > 0,
      body.data?.me?.id
        ? 'RAILWAY_PR_PREVIEW_ACCOUNT_TOKEN_FORBIDDEN'
        : 'RAILWAY_PR_PREVIEW_WORKSPACE_TOKEN_UNPROVEN'
    );
  }

  async validateAuthority({ requireNativeDisabled }) {
    await this.validateTokenType();
    const data = await this.graphql(AUTHORITY_QUERY, {
      projectId: CONTRACT.projectId,
    });
    return validateLifecycleAuthority(data, { requireNativeDisabled });
  }

  async readBaseEnvironment() {
    return this.readEnvironment(CONTRACT.baseEnvironmentId);
  }

  validateBaseEnvironment(environment) {
    return validateBasePreviewEnvironment(environment);
  }

  async sleep(milliseconds) {
    await this.sleepImpl(milliseconds);
  }

  async listEnvironments() {
    const environments = [];
    const ids = new Set();
    let after = null;
    for (let page = 0; page < 20; page += 1) {
      const data = await this.graphql(ENVIRONMENTS_QUERY, {
        projectId: CONTRACT.projectId,
        after,
      });
      const connection = data.environments;
      requireCondition(
        isRecord(connection)
          && Array.isArray(connection.edges)
          && isRecord(connection.pageInfo),
        'RAILWAY_PR_PREVIEW_INVENTORY_INVALID'
      );
      for (const edge of connection.edges) {
        const node = edge?.node;
        requireCondition(
          isRecord(node)
            && isUuid(node.id)
            && typeof node.name === 'string'
            && node.name.length > 0
            && node.projectId === CONTRACT.projectId
            && !ids.has(node.id),
          'RAILWAY_PR_PREVIEW_INVENTORY_INVALID'
        );
        ids.add(node.id);
        environments.push(node);
      }
      if (connection.pageInfo.hasNextPage === false) {
        requireCondition(
          ids.has(CONTRACT.baseEnvironmentId)
            && ids.has(CONTRACT.productionEnvironmentId),
          'RAILWAY_PR_PREVIEW_INVENTORY_VISIBILITY_INSUFFICIENT'
        );
        return environments;
      }
      requireCondition(
        connection.pageInfo.hasNextPage === true
          && typeof connection.pageInfo.endCursor === 'string'
          && connection.pageInfo.endCursor.length > 0,
        'RAILWAY_PR_PREVIEW_INVENTORY_INVALID'
      );
      after = connection.pageInfo.endCursor;
    }
    fail('RAILWAY_PR_PREVIEW_INVENTORY_LIMIT_EXCEEDED');
  }

  async readEnvironment(environmentId) {
    requireUuid(environmentId, 'RAILWAY_PR_PREVIEW_ENVIRONMENT_ID_INVALID');
    const data = await this.graphql(ENVIRONMENT_QUERY, {
      projectId: CONTRACT.projectId,
      environmentId,
    });
    requireCondition(isRecord(data.environment), 'RAILWAY_PR_PREVIEW_ENVIRONMENT_INVALID');
    return data.environment;
  }

  async createEnvironment(input, manualAuthorization) {
    const expectedNamePattern = new RegExp(
      `^${ENVIRONMENT_PREFIX_PATTERN}[1-9][0-9]*$`,
      'u'
    );
    requireCondition(
      isRecord(input)
        && hasExactKeys(input, [
          'applyChangesInBackground',
          'ephemeral',
          'name',
          'projectId',
          'skipInitialDeploys',
          'sourceEnvironmentId',
          'stageInitialChanges',
        ])
        && input.projectId === CONTRACT.projectId
        && input.sourceEnvironmentId === CONTRACT.baseEnvironmentId
        && input.ephemeral === true
        && input.skipInitialDeploys === true
        && input.stageInitialChanges === false
        && input.applyChangesInBackground === false
        && typeof input.name === 'string'
        && (manualAuthorization?.profile === BOOKER_AUTH0_PROFILE
          ? input.name === previewEnvironmentName(1566, manualAuthorization)
          : expectedNamePattern.test(input.name)),
      'RAILWAY_PR_PREVIEW_CREATE_INPUT_INVALID'
    );
    const data = await this.graphql(CREATE_ENVIRONMENT_MUTATION, { input });
    return data.environmentCreate;
  }

  async removeAndVerifyTriggers(environment, pullRequest) {
    const triggerNodes = readConnection(
      environment.deploymentTriggers,
      'RAILWAY_PR_PREVIEW_TRIGGER_MISMATCH'
    );
    const triggerIds = new Set();
    for (const trigger of triggerNodes) {
      requireCondition(
        isUuid(trigger.id)
          && !triggerIds.has(trigger.id)
          && trigger.projectId === CONTRACT.projectId
          && trigger.environmentId === environment.id
          && SERVICE_IDS.has(trigger.serviceId)
          && trigger.repository === CONTRACT.repository
          && (trigger.branch === CONTRACT.baseBranch
            || trigger.branch === pullRequest.headRef)
          && trigger.provider === 'github'
          && trigger.checkSuites === false,
        'RAILWAY_PR_PREVIEW_TRIGGER_MISMATCH'
      );
      triggerIds.add(trigger.id);
      const data = await this.graphql(DELETE_TRIGGER_MUTATION, { id: trigger.id });
      requireCondition(
        data.deploymentTriggerDelete === true,
        'RAILWAY_PR_PREVIEW_TRIGGER_DELETE_FAILED'
      );
    }

    let latest = environment;
    for (let observation = 0; observation < 2; observation += 1) {
      latest = await this.readEnvironment(environment.id);
      validateOwnedPreviewEnvironment(latest, {
        headRef: pullRequest.headRef,
        prNumber: pullRequest.number,
        manualAuthorization: manualDraftPullRequests.get(pullRequest),
      });
      requireCondition(
        readConnection(
          latest.deploymentTriggers,
          'RAILWAY_PR_PREVIEW_TRIGGER_MISMATCH'
        ).length === 0,
        'RAILWAY_PR_PREVIEW_TRIGGER_REAPPEARED'
      );
      if (observation === 0) {
        await this.sleepImpl(TRIGGER_QUIESCENCE_INTERVAL_MS);
      }
    }
    return latest;
  }

  async deployExact({ commitSha, environmentId, serviceId }) {
    requireCommit(commitSha, 'RAILWAY_PR_PREVIEW_COMMIT_INVALID');
    requireUuid(environmentId, 'RAILWAY_PR_PREVIEW_ENVIRONMENT_ID_INVALID');
    requireCondition(
      !PROTECTED_ENVIRONMENT_IDS.has(environmentId),
      'RAILWAY_PR_PREVIEW_DEPLOY_TARGET_INVALID'
    );
    requireCondition(SERVICE_IDS.has(serviceId), 'RAILWAY_PR_PREVIEW_SERVICE_ID_INVALID');
    const data = await this.graphql(DEPLOY_SERVICE_MUTATION, {
      environmentId,
      serviceId,
      commitSha,
    });
    requireUuid(
      data.serviceInstanceDeployV2,
      'RAILWAY_PR_PREVIEW_DEPLOYMENT_ID_INVALID'
    );
    return data.serviceInstanceDeployV2;
  }

  async configureManualBookerAuth0({ environment, authorization }, { ownerSubject, verifyCurrentPullRequest }) {
    requireCondition(authorization?.profile === BOOKER_AUTH0_PROFILE
      && validBookerOwnerSubject(ownerSubject, authorization.ownerSubjectSha256),
    'RAILWAY_PR_PREVIEW_MANUAL_AUTH0_CONFIG_INVALID');
    validateOwnedPreviewEnvironment(environment, { headRef: 'feat/backstage-booker-mcp', prNumber: 1566,
      manualAuthorization: authorization });
    assertNoInitialDeploymentRace(environment);
    requireCondition(readConnection(environment.deploymentTriggers, 'RAILWAY_PR_PREVIEW_TRIGGER_MISMATCH').length === 0
      && hasExactKeys(environment.config.services[CONTRACT.services.web.id].variables, ['ARCANOS_PROCESS_KIND'])
      && typeof verifyCurrentPullRequest === 'function', 'RAILWAY_PR_PREVIEW_MANUAL_AUTH0_CONFIG_INVALID');
    for (const [name, value] of [[BOOKER_AUTH0_MODE_VARIABLE, 'v1'], [BOOKER_AUTH0_OWNER_VARIABLE, ownerSubject]]) {
      await verifyCurrentPullRequest();
      requireManualDraftAuthorization(authorization);
      const data = await this.graphql(CONFIGURE_BOOKER_AUTH0_MUTATION, { input: {
        projectId: CONTRACT.projectId, environmentId: environment.id, serviceId: CONTRACT.services.web.id,
        name, value, skipDeploys: true,
      } });
      requireCondition(data.variableUpsert === true, 'RAILWAY_PR_PREVIEW_MANUAL_AUTH0_CONFIG_FAILED');
    }
    await waitForOwnedEnvironment({ environmentId: environment.id, headRef: 'feat/backstage-booker-mcp',
      prNumber: 1566, railway: this, manualAuthorization: authorization, requireAuth0Config: true });
  }

  async waitForDeployment({ deploymentId, environmentId, serviceId, commitSha }) {
    let transientReadFailures = 0;
    for (let attempt = 0; attempt < DEPLOYMENT_POLL_ATTEMPTS; attempt += 1) {
      let data;
      try {
        data = await this.graphql(DEPLOYMENT_QUERY, { id: deploymentId });
      } catch (error) {
        if (!(error instanceof RailwayPrPreviewLifecycleError)
          || error.code !== 'RAILWAY_PR_PREVIEW_API_FAILED') {
          throw error;
        }
        transientReadFailures += 1;
        requireCondition(
          transientReadFailures <= 5,
          'RAILWAY_PR_PREVIEW_DEPLOYMENT_OBSERVATION_FAILED'
        );
        await this.sleepImpl(DEPLOYMENT_POLL_INTERVAL_MS);
        continue;
      }
      transientReadFailures = 0;
      const observed = data.deployment;
      requireCondition(
        isRecord(observed)
          && observed.id === deploymentId
          && observed.projectId === CONTRACT.projectId
          && observed.environmentId === environmentId
          && observed.serviceId === serviceId,
        'RAILWAY_PR_PREVIEW_DEPLOYMENT_MISMATCH'
      );
      if (observed.status === 'SUCCESS') {
        return validatePreviewDeployment(observed, {
          deploymentId,
          environmentId,
          serviceId,
          commitSha,
        });
      }
      if (FAILED_DEPLOYMENT_STATUSES.has(observed.status)) {
        fail('RAILWAY_PR_PREVIEW_DEPLOYMENT_FAILED');
      }
      requireCondition(
        PENDING_DEPLOYMENT_STATUSES.has(observed.status),
        'RAILWAY_PR_PREVIEW_DEPLOYMENT_STATUS_UNKNOWN'
      );
      await this.sleepImpl(DEPLOYMENT_POLL_INTERVAL_MS);
    }
    fail('RAILWAY_PR_PREVIEW_DEPLOYMENT_TIMEOUT');
  }

  async readReadiness({ baseUrl }) {
    let parsed;
    try {
      parsed = new URL(baseUrl);
    } catch {
      fail('RAILWAY_PR_PREVIEW_READINESS_TARGET_INVALID');
    }
    requireCondition(
      parsed.protocol === 'https:'
        && !parsed.username
        && !parsed.password
        && !parsed.port
        && (parsed.pathname === '' || parsed.pathname === '/')
        && !parsed.search
        && !parsed.hash
        && parsed.hostname.endsWith('.up.railway.app')
        && !/(?:^|[.-])production(?:[.-]|$)/iu.test(parsed.hostname),
      'RAILWAY_PR_PREVIEW_READINESS_TARGET_INVALID'
    );
    let response;
    try {
      response = await this.fetchImpl(`${parsed.origin}/readyz`, {
        method: 'GET',
        redirect: 'error',
        signal: AbortSignal.timeout(API_TIMEOUT_MS),
        headers: {
          accept: 'application/json',
          'user-agent': 'arcanos-railway-pr-preview-lifecycle/1',
        },
      });
    } catch {
      fail('RAILWAY_PR_PREVIEW_READINESS_FAILED');
    }
    requireCondition(
      response.ok
        && response.status === 200
        && response.headers.get('cache-control') === 'no-store'
        && response.headers.get('content-type')?.toLowerCase().startsWith('application/json'),
      'RAILWAY_PR_PREVIEW_READINESS_FAILED'
    );
    return readBoundedJson(
      response,
      READINESS_RESPONSE_LIMIT_BYTES,
      'RAILWAY_PR_PREVIEW_READINESS_FAILED'
    );
  }

  async deleteAndVerifyEnvironment(environment, manualAuthorization) {
    const ownedNamePattern = new RegExp(
      `^${ENVIRONMENT_PREFIX_PATTERN}[1-9][0-9]*$`,
      'u'
    );
    requireCondition(
      isRecord(environment)
        && isUuid(environment.id)
        && !PROTECTED_ENVIRONMENT_IDS.has(environment.id)
        && typeof environment.name === 'string'
        && (manualAuthorization?.profile === BOOKER_AUTH0_PROFILE
          ? environment.name === previewEnvironmentName(1566, manualAuthorization)
          : ownedNamePattern.test(environment.name))
        && environment.projectId === CONTRACT.projectId
        && environment.isEphemeral === true
        && environment.sourceEnvironment?.id === CONTRACT.baseEnvironmentId
        && (environment.deletedAt === undefined || environment.deletedAt === null),
      'RAILWAY_PR_PREVIEW_DELETE_TARGET_INVALID'
    );
    const data = await this.graphql(DELETE_ENVIRONMENT_MUTATION, {
      id: environment.id,
    });
    requireCondition(
      data.environmentDelete === true,
      'RAILWAY_PR_PREVIEW_DELETE_FAILED'
    );
    for (let attempt = 0; attempt < DELETE_POLL_ATTEMPTS; attempt += 1) {
      const environments = await this.listEnvironments();
      const sameId = environments.some((item) => item.id === environment.id);
      const sameName = environments.filter((item) => item.name === environment.name);
      if (!sameId && sameName.length === 0) {
        return;
      }
      requireCondition(
        sameName.every((item) => item.id === environment.id),
        'RAILWAY_PR_PREVIEW_DELETE_IDENTITY_CHANGED'
      );
      await this.sleepImpl(DELETE_POLL_INTERVAL_MS);
    }
    fail('RAILWAY_PR_PREVIEW_DELETE_TIMEOUT');
  }
}

export class GitHubApi {
  constructor({ token, fetchImpl = globalThis.fetch, manualOwnerContext = undefined }) {
    requireCondition(
      typeof token === 'string'
        && token.length >= 20
        && token.trim() === token,
      'RAILWAY_PR_PREVIEW_GITHUB_TOKEN_INVALID'
    );
    requireCondition(typeof fetchImpl === 'function', 'RAILWAY_PR_PREVIEW_FETCH_UNAVAILABLE');
    this.token = token;
    this.fetchImpl = fetchImpl;
    this.manualOwnerContext = manualOwnerContext;
  }

  async request(pathname, { method = 'GET', body = undefined } = {}) {
    requireCondition(
      typeof pathname === 'string' && (pathname.startsWith('/repos/pbjustin/Arcanos/')
        || pathname === '/user' && method === 'GET' && body === undefined),
      'RAILWAY_PR_PREVIEW_GITHUB_REQUEST_INVALID'
    );
    let response;
    try {
      response = await this.fetchImpl(`${GITHUB_API_URL}${pathname}`, {
        method,
        redirect: 'error',
        signal: AbortSignal.timeout(API_TIMEOUT_MS),
        headers: {
          accept: 'application/vnd.github+json',
          authorization: `Bearer ${this.token}`,
          'content-type': 'application/json',
          'user-agent': 'arcanos-railway-pr-preview-lifecycle/1',
          'x-github-api-version': '2022-11-28',
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch {
      fail('RAILWAY_PR_PREVIEW_GITHUB_API_FAILED');
    }
    const parsed = await readBoundedJson(
      response,
      GITHUB_RESPONSE_LIMIT_BYTES,
      'RAILWAY_PR_PREVIEW_GITHUB_API_FAILED'
    );
    requireCondition(
      response.ok && (isRecord(parsed) || Array.isArray(parsed)),
      'RAILWAY_PR_PREVIEW_GITHUB_API_FAILED'
    );
    return parsed;
  }

  async readPullRequest(prNumber) {
    return this.request(`/repos/${CONTRACT.repository}/pulls/${prNumber}`);
  }

  async readManualPreviewOwner() {
    if (this.manualOwnerContext) {
      const context = this.manualOwnerContext;
      requireCondition(context.actor === 'pbjustin' && context.triggeringActor === 'pbjustin'
        && context.eventName === 'workflow_dispatch' && context.runAttempt === '1'
        && POSITIVE_INTEGER_PATTERN.test(context.runId ?? '')
        && context.workflowRef === `${CONTRACT.repository}/.github/workflows/railway-pr-preview-lifecycle.yml@refs/heads/feat/backstage-booker-mcp`
        && COMMIT_PATTERN.test(context.controllerSha ?? ''), 'RAILWAY_PR_PREVIEW_MANUAL_OWNER_REQUIRED');
      const run = await this.request(`/repos/${CONTRACT.repository}/actions/runs/${context.runId}`);
      requireCondition(run.actor?.login === 'pbjustin' && run.triggering_actor?.login === 'pbjustin'
        && run.event === 'workflow_dispatch' && run.run_attempt === 1 && run.status === 'in_progress'
        && run.head_sha === context.controllerSha && run.head_branch === 'feat/backstage-booker-mcp'
        && run.path === '.github/workflows/railway-pr-preview-lifecycle.yml'
        && run.repository?.full_name === CONTRACT.repository, 'RAILWAY_PR_PREVIEW_MANUAL_OWNER_REQUIRED');
      return;
    }
    const user = await this.request('/user');
    const permission = await this.request(`/repos/${CONTRACT.repository}/collaborators/pbjustin/permission`);
    requireCondition(user.login === 'pbjustin' && permission.user?.login === 'pbjustin'
      && permission.permission === 'admin', 'RAILWAY_PR_PREVIEW_MANUAL_OWNER_REQUIRED');
  }

  async listOpenPullRequests() {
    const pullRequests = [];
    for (let page = 1; page <= 20; page += 1) {
      const observed = await this.request(
        `/repos/${CONTRACT.repository}/pulls?state=open&per_page=100&page=${page}`
      );
      requireCondition(
        Array.isArray(observed) && observed.every(isRecord),
        'RAILWAY_PR_PREVIEW_GITHUB_API_FAILED'
      );
      pullRequests.push(...observed);
      if (observed.length < 100) {
        return pullRequests;
      }
    }
    fail('RAILWAY_PR_PREVIEW_GITHUB_PAGINATION_LIMIT_EXCEEDED');
  }

  async writeCommitStatus({ sha, state, description, targetUrl }) {
    requireCommit(sha, 'RAILWAY_PR_PREVIEW_COMMIT_INVALID');
    requireCondition(
      ['pending', 'success', 'failure'].includes(state)
        && typeof description === 'string'
        && description.length > 0
        && description.length <= 140
        && typeof targetUrl === 'string'
        && /^https:\/\/github\.com\/pbjustin\/Arcanos\/actions\/runs\/[1-9][0-9]*$/u
          .test(targetUrl),
      'RAILWAY_PR_PREVIEW_STATUS_INVALID'
    );
    const result = await this.request(
      `/repos/${CONTRACT.repository}/statuses/${sha}`,
      {
        method: 'POST',
        body: {
          state,
          context: CONTRACT.statusContext,
          description,
          target_url: targetUrl,
        },
      }
    );
    const expectedStatusUrl = `${GITHUB_API_URL}/repos/${CONTRACT.repository}/statuses/${sha}`;
    requireCondition(
      Number.isSafeInteger(result.id)
        && result.id > 0
        && result.url === expectedStatusUrl
        && result.state === state
        && result.context === CONTRACT.statusContext
        && result.description === description
        && result.target_url === targetUrl,
      'RAILWAY_PR_PREVIEW_STATUS_WRITE_FAILED'
    );
  }
}

function readPrNumber(raw) {
  requireCondition(
    typeof raw === 'string' && POSITIVE_INTEGER_PATTERN.test(raw),
    'RAILWAY_PR_PREVIEW_PR_NUMBER_INVALID'
  );
  const number = Number.parseInt(raw, 10);
  requireCondition(Number.isSafeInteger(number), 'RAILWAY_PR_PREVIEW_PR_NUMBER_INVALID');
  return number;
}

function validBookerOwnerSubject(subject, expectedSha256) {
  return typeof subject === 'string' && subject.length > 0 && subject.length <= 256
    && subject === subject.trim() && !/[\u0000-\u001f\u007f]/u.test(subject)
    && createHash('sha256').update(subject).digest('hex') === expectedSha256;
}

export function bookerAuth0PreviewConfigDigest({ profile, attemptId, ownerSubjectSha256 }) {
  requireCondition(profile === BOOKER_AUTH0_PROFILE && typeof attemptId === 'string' && /^[0-9a-f]{6}$/u.test(attemptId)
    && attemptId !== '676861' && typeof ownerSubjectSha256 === 'string' && /^[0-9a-f]{64}$/u.test(ownerSubjectSha256),
  'RAILWAY_PR_PREVIEW_MANUAL_AUTH0_CONFIG_INVALID');
  return createHash('sha256').update(JSON.stringify({ profile, attemptId, ownerSubjectSha256 })).digest('hex');
}

function previewEnvironmentName(prNumber, authorization) {
  if (authorization !== undefined) {
    requireCondition(manualDraftSnapshots.has(authorization) && prNumber === 1566,
      'RAILWAY_PR_PREVIEW_MANUAL_SNAPSHOT_REQUIRED');
  }
  return authorization?.profile === BOOKER_AUTH0_PROFILE
    ? `pr-${authorization.attemptId}-1566` : `${CONTRACT.environmentPrefix}${prNumber}`;
}

/** A local, explicitly authorized Booker rehearsal does not change PR-event admission. */
export function validateManualDraftPreviewAuthorization(raw, identity, { now = Date.now, allowExpired = false } = {}) {
  const keys = ['version', 'repository', 'prNumber', 'headSha', 'baseSha', 'controllerSha',
    'controllerScriptSha256', 'issuedAt', 'expiresAt'];
  if (raw?.profile === BOOKER_AUTH0_PROFILE) keys.push('profile', 'attemptId', 'ownerSubjectSha256', 'configDigest');
  requireCondition(isRecord(raw) && Object.keys(raw).sort().join('|') === keys.sort().join('|')
    && raw.version === 1 && raw.repository === CONTRACT.repository && raw.prNumber === 1566
    && [raw.headSha, raw.baseSha, raw.controllerSha].every(value => typeof value === 'string' && COMMIT_PATTERN.test(value))
    && /^[0-9a-f]{64}$/u.test(raw.controllerScriptSha256 ?? '')
    && raw.headSha === raw.controllerSha && raw.controllerSha === identity?.controllerSha
    && raw.controllerScriptSha256 === identity?.controllerScriptSha256,
  'RAILWAY_PR_PREVIEW_MANUAL_AUTHORIZATION_INVALID');
  if (raw.profile === BOOKER_AUTH0_PROFILE) {
    requireCondition(raw.configDigest === bookerAuth0PreviewConfigDigest(raw),
      'RAILWAY_PR_PREVIEW_MANUAL_AUTH0_CONFIG_INVALID');
  }
  const issued = Date.parse(raw.issuedAt), expires = Date.parse(raw.expiresAt), time = now();
  requireCondition([raw.issuedAt, raw.expiresAt].every(value => typeof value === 'string'
    && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(value))
    && Number.isSafeInteger(time) && Number.isSafeInteger(issued) && Number.isSafeInteger(expires)
    && new Date(issued).toISOString() === raw.issuedAt && new Date(expires).toISOString() === raw.expiresAt
    && issued <= time && expires > issued && expires - issued <= 2 * 60 * 60 * 1000,
  'RAILWAY_PR_PREVIEW_MANUAL_EXPIRY_INVALID');
  const snapshot = Object.freeze({ ...raw });
  manualDraftSnapshots.set(snapshot, now);
  if (!allowExpired) requireManualDraftAuthorization(snapshot);
  return snapshot;
}

function requireManualDraftAuthorization(authorization) {
  const now = manualDraftSnapshots.get(authorization);
  requireCondition(typeof now === 'function', 'RAILWAY_PR_PREVIEW_MANUAL_SNAPSHOT_REQUIRED');
  requireCondition(Date.parse(authorization.expiresAt) > now(), 'RAILWAY_PR_PREVIEW_MANUAL_AUTHORIZATION_EXPIRED');
}

export async function runManualDraftPreview({ action, authorization: raw, identity, github, railway,
  deploymentReceipt, ownerSubject, now = Date.now, onReceipt = () => {} }) {
  requireCondition(['reconcile', 'cleanup'].includes(action), 'RAILWAY_PR_PREVIEW_MANUAL_ACTION_INVALID');
  const authorization = validateManualDraftPreviewAuthorization(raw, identity, { now, allowExpired: action === 'cleanup' });
  const auth0 = authorization.profile === BOOKER_AUTH0_PROFILE;
  const environmentName = previewEnvironmentName(1566, authorization);
  const profileBinding = auth0 ? { profile: authorization.profile, attemptId: authorization.attemptId,
    ownerSubjectSha256: authorization.ownerSubjectSha256, configDigest: authorization.configDigest, environmentName,
    issuedAt: authorization.issuedAt, expiresAt: authorization.expiresAt } : {};
  const receiptKind = auth0 ? 'manual_booker_auth0_discovery_preview' : 'manual_booker_synthetic_preview';
  if (auth0 && action === 'reconcile') requireCondition(validBookerOwnerSubject(ownerSubject, authorization.ownerSubjectSha256),
    'RAILWAY_PR_PREVIEW_MANUAL_AUTH0_CONFIG_INVALID');
  const readCurrent = async () => {
    await github.readManualPreviewOwner();
    requireManualDraftAuthorization(authorization);
    const observed = await github.readPullRequest(1566);
    const current = validateLifecyclePullRequest(observed, 1566);
    requireCondition(current.state === 'open' && current.draft === true && current.baseRef === 'main'
      && current.headRef === 'feat/backstage-booker-mcp'
      && current.headSha === authorization.headSha && observed.base.sha === authorization.baseSha,
    'RAILWAY_PR_PREVIEW_MANUAL_PR_DRIFT');
    manualDraftPullRequests.set(current, authorization);
    return current;
  };
  const authorizationSha256 = createHash('sha256').update(JSON.stringify(authorization)).digest('hex');
  await github.readManualPreviewOwner();
  if (action === 'cleanup') {
    const receipt = deploymentReceipt;
    requireCondition(isRecord(receipt) && receipt.version === 1 && receipt.kind === receiptKind
      && receipt.authorizationSha256 === authorizationSha256 && receipt.prNumber === 1566
      && receipt.headSha === authorization.headSha && receipt.projectId === CONTRACT.projectId
      && receipt.baseEnvironmentId === CONTRACT.baseEnvironmentId && isUuid(receipt.environmentId)
      && !PROTECTED_ENVIRONMENT_IDS.has(receipt.environmentId) && isValidGitHubHeadRef(receipt.headRef)
      && Object.entries(profileBinding).every(([key, value]) => receipt[key] === value),
    'RAILWAY_PR_PREVIEW_MANUAL_RECEIPT_INVALID');
    await railway.validateAuthority({ requireNativeDisabled: false });
    const name = environmentName;
    const matches = (await railway.listEnvironments()).filter(item => item.id === receipt.environmentId || item.name === name);
    requireCondition(matches.length <= 1 && (matches.length === 0 || matches[0].id === receipt.environmentId),
      'RAILWAY_PR_PREVIEW_MANUAL_CLEANUP_TARGET_INVALID');
    if (matches.length) {
      const target = await railway.readEnvironment(receipt.environmentId);
      validateOwnedPreviewEnvironment(target, { headRef: receipt.headRef, prNumber: 1566, manualAuthorization: authorization });
      await github.readManualPreviewOwner();
      await railway.deleteAndVerifyEnvironment(target, authorization);
    }
    const result = Object.freeze({ ...receipt, action: 'cleanup', status: 'VERIFIED', deleted: matches.length > 0,
      alreadyAbsent: matches.length === 0 });
    onReceipt(result);
    return result;
  }
  const pullRequest = await readCurrent();
  await railway.validateAuthority({ requireNativeDisabled: true });
  const originalEnvironments = await railway.listEnvironments();
  requireCondition(previewMatches(originalEnvironments, environmentName).length === 0,
    'RAILWAY_PR_PREVIEW_MANUAL_EXISTING_ENVIRONMENT');
  let receipt = { version: 1, kind: receiptKind, status: 'NOT_VERIFIED', ...profileBinding,
    authorizationSha256, prNumber: 1566, headSha: authorization.headSha, headRef: pullRequest.headRef,
    controllerSha: authorization.controllerSha, projectId: CONTRACT.projectId,
    baseEnvironmentId: CONTRACT.baseEnvironmentId, environmentId: null };
  const guarded = new Proxy(railway, { get(target, property) {
    const value = Reflect.get(target, property);
    if (typeof value !== 'function') return value;
    if (!['createEnvironment', 'removeAndVerifyTriggers', 'deployExact', 'deleteAndVerifyEnvironment', 'configureManualBookerAuth0'].includes(property)) {
      return value.bind(target);
    }
    return async (...args) => {
      if (['createEnvironment', 'removeAndVerifyTriggers', 'deployExact', 'configureManualBookerAuth0'].includes(property)) await readCurrent();
      // Already-created resources remain removable after expiry or source drift.
      if (property === 'deleteAndVerifyEnvironment') await github.readManualPreviewOwner();
      if (property !== 'createEnvironment') {
        const environmentId = property === 'deployExact' ? args[0]?.environmentId
          : property === 'configureManualBookerAuth0' ? args[0]?.environment?.id : args[0]?.id;
        requireCondition(isUuid(receipt.environmentId) && environmentId === receipt.environmentId,
          'RAILWAY_PR_PREVIEW_MANUAL_CREATED_SCOPE_REQUIRED');
      }
      if (property === 'createEnvironment') {
        requireCondition(previewMatches(await target.listEnvironments(), environmentName).length === 0,
          'RAILWAY_PR_PREVIEW_MANUAL_EXISTING_ENVIRONMENT');
      }
      if (auth0 && property === 'configureManualBookerAuth0') {
        requireCondition(args[0]?.environment?.id === receipt.environmentId && args[0]?.authorization === authorization,
          'RAILWAY_PR_PREVIEW_MANUAL_AUTH0_CONFIG_INVALID');
        args[1] = { ownerSubject, verifyCurrentPullRequest: readCurrent };
      }
      if (auth0 && property === 'deployExact') {
        requireCondition(args[0]?.environmentId === receipt.environmentId && args[0]?.commitSha === authorization.headSha,
          'RAILWAY_PR_PREVIEW_MANUAL_AUTH0_CONFIG_INVALID');
        validateOwnedPreviewEnvironment(await target.readEnvironment(receipt.environmentId), {
          prNumber: 1566, headRef: pullRequest.headRef, manualAuthorization: authorization, requireAuth0Config: true });
      }
      const result = await value.apply(target, args);
      if (property === 'createEnvironment') {
        requireCondition(result?.name === environmentName && isUuid(result.id)
          && (!auth0 || !originalEnvironments.some(item => item.id === result.id))
          && result.projectId === CONTRACT.projectId && result.sourceEnvironment?.id === CONTRACT.baseEnvironmentId,
        'RAILWAY_PR_PREVIEW_CREATE_MISMATCH');
        receipt = { ...receipt, environmentId: result.id };
        onReceipt(Object.freeze({ ...receipt }));
      } else if (property === 'deployExact') {
        receipt = { ...receipt, [args[0].serviceId === CONTRACT.services.worker.id
          ? 'workerDeploymentId' : 'webDeploymentId']: result };
        onReceipt(Object.freeze({ ...receipt }));
      }
      return result;
    };
  } });
  const result = await reconcileRailwayPrPreview({ pullRequest, railway: guarded, verifyCurrentPullRequest: readCurrent });
  await readCurrent();
  receipt = Object.freeze({ ...receipt, ...result, status: 'VERIFIED' });
  onReceipt(receipt);
  return receipt;
}

function runManualDraftCli(args, env) {
  const options = {};
  requireCondition(args.length % 2 === 0, 'RAILWAY_PR_PREVIEW_MANUAL_CLI_INVALID');
  for (let index = 0; index < args.length; index += 2) {
    requireCondition(['--action', '--authorization', '--output', '--deployment'].includes(args[index])
      && !Object.hasOwn(options, args[index]), 'RAILWAY_PR_PREVIEW_MANUAL_CLI_INVALID');
    options[args[index]] = args[index + 1];
  }
  requireCondition(options['--authorization'] && options['--output'], 'RAILWAY_PR_PREVIEW_MANUAL_CLI_INVALID');
  const read = path => {
    const bytes = readFileSync(path);
    requireCondition(bytes.length <= 16_384, 'RAILWAY_PR_PREVIEW_MANUAL_INPUT_TOO_LARGE');
    return JSON.parse(bytes.toString('utf8'));
  };
  const identity = { controllerSha: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8', timeout: 10_000 }).trim(),
    // Git checks out CRLF on Windows and LF on Actions; hash the same reviewed source text.
    controllerScriptSha256: createHash('sha256').update(readFileSync(new URL(import.meta.url), 'utf8').replaceAll('\r\n', '\n')).digest('hex') };
  return runManualDraftPreview({ action: options['--action'], authorization: read(options['--authorization']), identity,
    github: new GitHubApi({ token: env.GITHUB_TOKEN, manualOwnerContext: env.GITHUB_ACTIONS === 'true' ? {
      actor: env.GITHUB_ACTOR, triggeringActor: env.GITHUB_TRIGGERING_ACTOR, eventName: env.GITHUB_EVENT_NAME,
      runId: env.GITHUB_RUN_ID, runAttempt: env.GITHUB_RUN_ATTEMPT, workflowRef: env.GITHUB_WORKFLOW_REF,
      controllerSha: identity.controllerSha,
    } : undefined }), railway: new RailwayGraphqlApi({ token: env.RAILWAY_API_TOKEN }),
    deploymentReceipt: options['--deployment'] ? read(options['--deployment']) : undefined,
    ownerSubject: env[BOOKER_AUTH0_OWNER_VARIABLE],
    onReceipt: receipt => writeFileSync(options['--output'], `${JSON.stringify(receipt, null, 2)}\n`, { mode: 0o600 }),
  });
}

function readEventInput(env) {
  requireCondition(
    env.GITHUB_REPOSITORY === CONTRACT.repository
      && env.EXPECTED_OPT_IN_LABEL === CONTRACT.optInLabel,
    'RAILWAY_PR_PREVIEW_REPOSITORY_MISMATCH'
  );
  const eventAction = env.EVENT_ACTION ?? '';
  const eventLabelName = env.EVENT_LABEL_NAME ?? '';
  const eventHeadSha = (env.EVENT_HEAD_SHA ?? '').toLowerCase();
  requireCondition(
    eventHeadSha === '' || COMMIT_PATTERN.test(eventHeadSha),
    'RAILWAY_PR_PREVIEW_COMMIT_INVALID'
  );
  requireCondition(
    eventLabelName.length <= 100 && eventLabelName.trim() === eventLabelName,
    'RAILWAY_PR_PREVIEW_EVENT_LABEL_INVALID'
  );
  return {
    eventAction,
    eventHeadSha,
    eventLabelName,
    prNumber: readPrNumber(env.PR_NUMBER),
  };
}

function writeGithubOutputs(values, outputPath = process.env.GITHUB_OUTPUT) {
  if (!outputPath) {
    return;
  }
  const lines = [];
  for (const [name, rawValue] of Object.entries(values)) {
    const value = String(rawValue ?? '');
    requireCondition(
      /^[a-z_][a-z0-9_]*$/u.test(name)
        && !value.includes('\n')
        && !value.includes('\r'),
      'RAILWAY_PR_PREVIEW_OUTPUT_INVALID'
    );
    lines.push(`${name}=${value}`);
  }
  appendFileSync(outputPath, `${lines.join('\n')}\n`, { encoding: 'utf8' });
}

function lifecycleOutputs(result, pullRequest) {
  return {
    action: result.action,
    preview_ready: result.action === 'reconcile' ? 'true' : 'false',
    pr_number: pullRequest.number,
    head_sha: pullRequest.headSha,
    environment_id: result.environmentId ?? '',
    worker_deployment_id: result.workerDeploymentId ?? '',
    web_deployment_id: result.webDeploymentId ?? '',
    worker_base_url: result.workerBaseUrl ?? '',
    web_base_url: result.webBaseUrl ?? '',
  };
}

async function runEventCli(env = process.env) {
  const input = readEventInput(env);
  const github = new GitHubApi({ token: env.GITHUB_TOKEN });
  const readCurrent = async () => validateLifecyclePullRequest(
    await github.readPullRequest(input.prNumber),
    input.prNumber
  );
  const pullRequest = await readCurrent();
  const action = decideLifecycleAction({
    eventAction: input.eventAction,
    eventLabelName: input.eventLabelName,
    pullRequest,
  });
  if (action === 'noop') {
    const result = { action: 'noop', reason: 'not-opted-in' };
    writeGithubOutputs(lifecycleOutputs(result, pullRequest), env.GITHUB_OUTPUT);
    return result;
  }
  if (action === 'reconcile') {
    await github.writeCommitStatus({
      sha: pullRequest.headSha,
      state: 'pending',
      description: 'Reconciling exact-SHA Railway preview and sealed E2E.',
      targetUrl: env.RUN_URL,
    });
  }
  let result;
  try {
    const railway = new RailwayGraphqlApi({ token: env.RAILWAY_API_TOKEN });
    result = action === 'reconcile'
      ? await reconcileRailwayPrPreview({
          pullRequest,
          railway,
          verifyCurrentPullRequest: readCurrent,
        })
      : await cleanupRailwayPrPreview({
          pullRequest,
          railway,
          verifyCurrentPullRequest: readCurrent,
        });
  } catch (error) {
    if (action === 'reconcile') {
      const current = await readCurrent().catch(() => null);
      if (current?.headSha === pullRequest.headSha) {
        await github.writeCommitStatus({
          sha: pullRequest.headSha,
          state: 'failure',
          description: 'Railway preview lifecycle failed before sealed E2E.',
          targetUrl: env.RUN_URL,
        }).catch(() => undefined);
      }
    }
    throw error;
  }
  writeGithubOutputs(lifecycleOutputs(result, pullRequest), env.GITHUB_OUTPUT);
  return result;
}

async function runReportStatusCli(env = process.env) {
  const input = readEventInput(env);
  const github = new GitHubApi({ token: env.GITHUB_TOKEN });
  const pullRequest = validateLifecyclePullRequest(
    await github.readPullRequest(input.prNumber),
    input.prNumber
  );
  const lifecycleHeadSha = (env.LIFECYCLE_HEAD_SHA ?? '').toLowerCase();
  requireCondition(
    lifecycleHeadSha === '' || COMMIT_PATTERN.test(lifecycleHeadSha),
    'RAILWAY_PR_PREVIEW_COMMIT_INVALID'
  );
  const expectedHeadSha = lifecycleHeadSha || input.eventHeadSha;
  if (!expectedHeadSha || expectedHeadSha !== pullRequest.headSha) {
    return { action: 'status-skipped', reason: 'stale-event' };
  }
  const desired = decideLifecycleAction({
    eventAction: input.eventAction,
    eventLabelName: input.eventLabelName,
    pullRequest,
  });
  if (desired !== 'reconcile') {
    return { action: 'status-skipped', reason: 'not-reconcile' };
  }
  const succeeded = desired === 'reconcile'
    && env.LIFECYCLE_RESULT === 'success'
    && env.PREVIEW_READY === 'true'
    && env.E2E_RESULT === 'success';
  await github.writeCommitStatus({
    sha: pullRequest.headSha,
    state: succeeded ? 'success' : 'failure',
    description: succeeded
      ? 'Exact-SHA Railway preview and sealed E2E passed.'
      : 'Railway preview lifecycle or sealed E2E failed.',
    targetUrl: env.RUN_URL,
  });
  return {
    action: 'status-written',
    headSha: pullRequest.headSha,
    state: succeeded ? 'success' : 'failure',
  };
}

async function runDiscoverCli(env = process.env) {
  requireCondition(
    env.GITHUB_REPOSITORY === CONTRACT.repository,
    'RAILWAY_PR_PREVIEW_REPOSITORY_MISMATCH'
  );
  const github = new GitHubApi({ token: env.GITHUB_TOKEN });
  const railway = new RailwayGraphqlApi({ token: env.RAILWAY_API_TOKEN });
  const prNumbers = await discoverRailwayPrPreviewNumbers({ github, railway });
  writeGithubOutputs({ pr_numbers: JSON.stringify(prNumbers) }, env.GITHUB_OUTPUT);
  return {
    action: 'discover',
    prNumberCount: prNumbers.length,
  };
}

async function runCli() {
  try {
    const command = process.argv[2] ?? 'event';
    const result = command === 'event'
      ? await runEventCli()
      : command === 'report-status'
        ? await runReportStatusCli()
        : command === 'discover'
          ? await runDiscoverCli()
          : command === 'manual-draft'
            ? await runManualDraftCli(process.argv.slice(3), process.env)
            : fail('RAILWAY_PR_PREVIEW_COMMAND_INVALID');
    process.stdout.write(`${JSON.stringify({
      schemaVersion: 1,
      kind: 'railway_pr_preview_lifecycle',
      summary: {
        status: 'PASS',
        action: result.action,
        ...(result.reason ? { reason: result.reason } : {}),
        ...(result.prNumber ? { prNumber: result.prNumber } : {}),
        ...(result.headSha ? { headSha: result.headSha } : {}),
      },
    })}\n`);
  } catch (error) {
    const failure = error instanceof RailwayPrPreviewLifecycleError
      ? error
      : new RailwayPrPreviewLifecycleError('RAILWAY_PR_PREVIEW_UNEXPECTED_FAILURE');
    process.stderr.write(`${JSON.stringify({
      schemaVersion: 1,
      kind: 'railway_pr_preview_lifecycle',
      summary: {
        status: 'FAIL',
        code: failure.code,
        ...(failure.diagnostic ? { diagnostic: failure.diagnostic } : {}),
      },
    })}\n`);
    process.exitCode = 1;
  }
}

if (
  process.argv[1]
  && import.meta.url === pathToFileURL(process.argv[1]).href
) {
  await runCli();
}
