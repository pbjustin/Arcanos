#!/usr/bin/env node

import { appendFileSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const GAMING_CLEAR_POLICY_SOURCE_PATH = 'src/shared/gaming/gamingClearPolicy.ts';
export const GAMING_CLEAR_EVIDENCE_PREFIX = 'GAMING CLEAR DRAINED: ';
export const GAMING_CLEAR_EVIDENCE_MAX_AGE_MS = 24 * 60 * 60 * 1000;

const EVIDENCE_CLOCK_SKEW_MS = 5 * 60 * 1000;
const MAX_EVIDENCE_LENGTH = 512;
const POLICY_PATTERN = /^gaming-clear-policy\/v[1-9][0-9]{0,5}$/u;
const POLICY_DECLARATION_PATTERN =
  /^export const GAMING_CLEAR_POLICY_VERSION = '([^'\n]*)' as const;$/gmu;
const COMMIT_PATTERN = /^[0-9a-f]{40}$/u;
const REPOSITORY_PATTERN = /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/u;
const TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/u;
const EVIDENCE_PATTERN =
  /^GAMING CLEAR DRAINED: (\S+) -> (\S+) at (\S+); writes paused (\S+); queue empty (\S+); evidence (\S+)$/u;
const EVIDENCE_REFERENCE_PATTERN =
  /^https:\/\/github\.com\/([A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100})\/(?:issues|pull)\/[1-9][0-9]{0,9}#issuecomment-[1-9][0-9]{0,19}$/u;

function resolvePolicy(rawPolicy, label) {
  if (typeof rawPolicy !== 'string' || rawPolicy.length === 0) {
    throw new Error(`GAMING_CLEAR_${label}_POLICY_REQUIRED`);
  }
  if (!POLICY_PATTERN.test(rawPolicy)) {
    throw new Error(`GAMING_CLEAR_${label}_POLICY_INVALID`);
  }
  return rawPolicy;
}

/**
 * Read the build's policy version from the checked-out policy module without
 * executing it. Exactly one literal declaration is accepted.
 */
export function parseGamingClearPolicySource(sourceText) {
  if (typeof sourceText !== 'string') {
    throw new Error('GAMING_CLEAR_BUILD_POLICY_UNREADABLE');
  }
  const declarations = [
    ...sourceText.replaceAll('\r\n', '\n').matchAll(POLICY_DECLARATION_PATTERN),
  ];
  if (declarations.length !== 1) {
    throw new Error('GAMING_CLEAR_BUILD_POLICY_UNREADABLE');
  }
  return resolvePolicy(declarations[0][1], 'BUILD');
}

export function buildGamingClearDrainEvidence({
  approvedPolicy,
  buildPolicy,
  deployCommit,
  writesPausedAt,
  queueEmptyAt,
  evidenceUrl,
}) {
  return `${GAMING_CLEAR_EVIDENCE_PREFIX}${approvedPolicy} -> ${buildPolicy} at ${deployCommit}; `
    + `writes paused ${writesPausedAt}; queue empty ${queueEmptyAt}; evidence ${evidenceUrl}`;
}

function parseTimestamp(value) {
  if (!TIMESTAMP_PATTERN.test(value)) {
    throw new Error('GAMING_CLEAR_ROLLOUT_EVIDENCE_TIMESTAMP_INVALID');
  }
  const milliseconds = Date.parse(value);
  if (
    !Number.isFinite(milliseconds)
    || new Date(milliseconds).toISOString() !== value.replace('Z', '.000Z')
  ) {
    throw new Error('GAMING_CLEAR_ROLLOUT_EVIDENCE_TIMESTAMP_INVALID');
  }
  return milliseconds;
}

function verifyDrainEvidence({
  evidence,
  approvedPolicy,
  buildPolicy,
  deployCommit,
  repository,
  now,
}) {
  if (typeof evidence !== 'string' || evidence.length === 0) {
    throw new Error('GAMING_CLEAR_ROLLOUT_EVIDENCE_REQUIRED');
  }
  const fields = evidence.length <= MAX_EVIDENCE_LENGTH
    ? EVIDENCE_PATTERN.exec(evidence)
    : null;
  if (!fields) {
    throw new Error('GAMING_CLEAR_ROLLOUT_EVIDENCE_INVALID');
  }

  const [, fromPolicy, toPolicy, commit, writesPausedAt, queueEmptyAt, evidenceUrl] = fields;
  if (fromPolicy !== approvedPolicy || toPolicy !== buildPolicy) {
    throw new Error('GAMING_CLEAR_ROLLOUT_EVIDENCE_POLICY_MISMATCH');
  }
  if (commit !== deployCommit) {
    throw new Error('GAMING_CLEAR_ROLLOUT_EVIDENCE_COMMIT_MISMATCH');
  }

  const pausedAt = parseTimestamp(writesPausedAt);
  const emptyAt = parseTimestamp(queueEmptyAt);
  if (emptyAt < pausedAt) {
    throw new Error('GAMING_CLEAR_ROLLOUT_EVIDENCE_ORDER_INVALID');
  }
  if (emptyAt > now + EVIDENCE_CLOCK_SKEW_MS) {
    throw new Error('GAMING_CLEAR_ROLLOUT_EVIDENCE_TIMESTAMP_INVALID');
  }
  if (now - emptyAt > GAMING_CLEAR_EVIDENCE_MAX_AGE_MS) {
    throw new Error('GAMING_CLEAR_ROLLOUT_EVIDENCE_STALE');
  }

  const reference = EVIDENCE_REFERENCE_PATTERN.exec(evidenceUrl);
  // GitHub owner and repository names are case-insensitive.
  if (!reference || reference[1].toLowerCase() !== repository.toLowerCase()) {
    throw new Error('GAMING_CLEAR_ROLLOUT_EVIDENCE_REFERENCE_INVALID');
  }

  return buildGamingClearDrainEvidence({
    approvedPolicy,
    buildPolicy,
    deployCommit,
    writesPausedAt,
    queueEmptyAt,
    evidenceUrl,
  });
}

/**
 * Decide whether the Railway deployment job may start for this build's Gaming
 * CLEAR policy.
 *
 * The approved policy marker is repository-owned and fail-closed: a missing,
 * blank, or malformed value is an error. A build whose policy equals the
 * marker passes unchanged. A differing build skips automatic promotion. A
 * manual dispatch may pass only with an operator-recorded drain evidence
 * record bound to both policy versions and the exact deploy commit. The gate
 * validates that record; it cannot observe the pause, the queue, or replicas.
 */
export function evaluateGamingClearRolloutGuard({
  eventName,
  approvedPolicy,
  buildPolicy,
  deployCommit,
  repository,
  evidence = '',
  now,
}) {
  const resolvedApproved = resolvePolicy(approvedPolicy, 'APPROVED');
  const resolvedBuild = resolvePolicy(buildPolicy, 'BUILD');
  const decision = {
    approvedPolicy: resolvedApproved,
    buildPolicy: resolvedBuild,
  };

  if (resolvedApproved === resolvedBuild) {
    return {
      shouldDeploy: true,
      transitionPending: false,
      ...decision,
      reason: 'policy_unchanged',
    };
  }

  if (eventName === 'workflow_run') {
    return {
      shouldDeploy: false,
      transitionPending: true,
      ...decision,
      reason: 'automatic_promotion_blocked',
    };
  }

  if (eventName !== 'workflow_dispatch') {
    throw new Error('GAMING_CLEAR_ROLLOUT_EVENT_INVALID');
  }
  if (typeof deployCommit !== 'string' || !COMMIT_PATTERN.test(deployCommit)) {
    throw new Error('GAMING_CLEAR_ROLLOUT_COMMIT_INVALID');
  }
  if (typeof repository !== 'string' || !REPOSITORY_PATTERN.test(repository)) {
    throw new Error('GAMING_CLEAR_ROLLOUT_REPOSITORY_INVALID');
  }
  if (!Number.isFinite(now)) {
    throw new Error('GAMING_CLEAR_ROLLOUT_CLOCK_INVALID');
  }

  const acceptedEvidence = verifyDrainEvidence({
    evidence,
    approvedPolicy: resolvedApproved,
    buildPolicy: resolvedBuild,
    deployCommit,
    repository,
    now,
  });

  return {
    shouldDeploy: true,
    transitionPending: true,
    ...decision,
    reason: 'manual_drain_evidence_accepted',
    acceptedEvidence,
  };
}

export function renderGitHubOutputs(result) {
  return [
    `should_deploy=${result.shouldDeploy ? 'true' : 'false'}`,
    `transition_pending=${result.transitionPending ? 'true' : 'false'}`,
    `approved_policy=${result.approvedPolicy}`,
    `build_policy=${result.buildPolicy}`,
    `reason=${result.reason}`,
    '',
  ].join('\n');
}

export function runFromEnvironment(
  env = process.env,
  {
    now = Date.now(),
    readPolicySource = () => readFileSync(GAMING_CLEAR_POLICY_SOURCE_PATH, 'utf8'),
  } = {},
) {
  const outputPath = env.GITHUB_OUTPUT?.trim();
  if (!outputPath) {
    throw new Error('GITHUB_OUTPUT_REQUIRED');
  }

  let policySource;
  try {
    policySource = readPolicySource();
  } catch {
    throw new Error('GAMING_CLEAR_BUILD_POLICY_UNREADABLE');
  }

  const result = evaluateGamingClearRolloutGuard({
    eventName: env.ARCANOS_DEPLOY_EVENT_NAME,
    approvedPolicy: env.ARCANOS_GAMING_CLEAR_APPROVED_POLICY,
    buildPolicy: parseGamingClearPolicySource(policySource),
    deployCommit: env.ARCANOS_DEPLOY_COMMIT_SHA,
    repository: env.ARCANOS_DEPLOY_REPOSITORY,
    evidence: env.ARCANOS_GAMING_CLEAR_ROLLOUT_EVIDENCE ?? '',
    now,
  });

  appendFileSync(outputPath, renderGitHubOutputs(result), 'utf8');

  if (result.reason === 'automatic_promotion_blocked') {
    console.log(
      `[railway-gaming-clear-guard] Automatic promotion skipped: build Gaming CLEAR policy "${result.buildPolicy}" differs from approved "${result.approvedPolicy}".`,
    );
    return result;
  }

  if (result.reason === 'manual_drain_evidence_accepted') {
    // Every field was validated above; the run log retains the accepted record.
    console.log(
      `[railway-gaming-clear-guard] Recorded drain evidence accepted: ${result.acceptedEvidence}`,
    );
    return result;
  }

  console.log(
    `[railway-gaming-clear-guard] Deployment policy accepted (${result.reason}).`,
  );
  return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    runFromEnvironment();
  } catch (error) {
    const message = error instanceof Error ? error.message : 'UNKNOWN_ERROR';
    console.error(`[railway-gaming-clear-guard] ${message}`);
    process.exitCode = 1;
  }
}
