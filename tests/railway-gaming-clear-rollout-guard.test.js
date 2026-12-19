import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it, jest } from '@jest/globals';
import yaml from 'js-yaml';
import { GAMING_CLEAR_POLICY_VERSION } from '../src/shared/gaming/gamingClearPolicy.js';
import {
  GAMING_CLEAR_EVIDENCE_MAX_AGE_MS,
  GAMING_CLEAR_EVIDENCE_PREFIX,
  GAMING_CLEAR_POLICY_SOURCE_PATH,
  buildGamingClearDrainEvidence,
  evaluateGamingClearRolloutGuard,
  parseGamingClearPolicySource,
  renderGitHubOutputs,
  runFromEnvironment,
} from '../scripts/railway-gaming-clear-rollout-guard.mjs';
import { evaluateCoordinatedRolloutGuard } from '../scripts/railway-coordinated-rollout-guard.mjs';

const APPROVED_POLICY = 'gaming-clear-policy/v10';
const BUILD_POLICY = 'gaming-clear-policy/v11';
const DEPLOY_COMMIT = 'b7285fc127f7dbe4928cffff7df60ab45075618c';
const REPOSITORY = 'pbjustin/Arcanos';
const NOW = Date.parse('2026-12-20T12:00:00Z');
const EVIDENCE_URL = 'https://github.com/pbjustin/Arcanos/issues/1#issuecomment-1';
const GUARD_SCRIPT = 'scripts/railway-gaming-clear-rollout-guard.mjs';
const workflowText = readFileSync(
  '.github/workflows/railway-auto-deploy.yml',
  'utf8',
).replaceAll('\r\n', '\n');
const workflow = yaml.load(workflowText);
const guardText = readFileSync(GUARD_SCRIPT, 'utf8').replaceAll('\r\n', '\n');

function evidence(overrides = {}) {
  return buildGamingClearDrainEvidence({
    approvedPolicy: APPROVED_POLICY,
    buildPolicy: BUILD_POLICY,
    deployCommit: DEPLOY_COMMIT,
    writesPausedAt: '2026-12-20T09:00:00Z',
    queueEmptyAt: '2026-12-20T11:30:00Z',
    evidenceUrl: EVIDENCE_URL,
    ...overrides,
  });
}

function dispatch(overrides = {}) {
  return evaluateGamingClearRolloutGuard({
    eventName: 'workflow_dispatch',
    approvedPolicy: APPROVED_POLICY,
    buildPolicy: BUILD_POLICY,
    deployCommit: DEPLOY_COMMIT,
    repository: REPOSITORY,
    evidence: evidence(),
    now: NOW,
    ...overrides,
  });
}

function isoSeconds(milliseconds) {
  return new Date(milliseconds).toISOString().replace(/\.\d{3}Z$/u, 'Z');
}

function job(name) {
  const value = workflow.jobs?.[name];
  expect(value).toBeDefined();
  return value ?? {};
}

function namedStep(jobName, stepName) {
  const value = job(jobName).steps?.find(step => step.name === stepName);
  expect(value).toBeDefined();
  return value ?? {};
}

function withOutputFile(callback) {
  const directory = mkdtempSync(path.join(tmpdir(), 'gaming-clear-guard-'));
  try {
    return callback(path.join(directory, 'github-output'));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function runGuardScript(outputPath, overrides) {
  return spawnSync(process.execPath, [GUARD_SCRIPT], {
    cwd: process.cwd(),
    encoding: 'utf8',
    env: {
      PATH: process.env.PATH ?? '',
      GITHUB_OUTPUT: outputPath,
      ARCANOS_DEPLOY_COMMIT_SHA: DEPLOY_COMMIT,
      ARCANOS_DEPLOY_REPOSITORY: REPOSITORY,
      ...overrides,
    },
    timeout: 30_000,
  });
}

// Any value that differs from the real build policy keeps a transition pending.
const OTHER_POLICY = GAMING_CLEAR_POLICY_VERSION === 'gaming-clear-policy/v1'
  ? 'gaming-clear-policy/v2'
  : 'gaming-clear-policy/v1';

describe('Railway Gaming CLEAR policy rollout gate', () => {
  it('fails closed when the approved marker or build policy is absent or malformed', () => {
    for (const malformed of [
      undefined,
      '',
      ' gaming-clear-policy/v10',
      'gaming-clear-policy/v10 ',
      'GAMING-CLEAR-POLICY/V10',
      'gaming-clear-policy/v0',
      'gaming-clear-policy/10',
      'gaming-clear-policy/v1.0',
      'none',
    ]) {
      expect(() =>
        evaluateGamingClearRolloutGuard({
          eventName: 'workflow_run',
          approvedPolicy: malformed,
          buildPolicy: BUILD_POLICY,
        }),
      ).toThrow(/^GAMING_CLEAR_APPROVED_POLICY_(?:REQUIRED|INVALID)$/u);
      expect(() =>
        evaluateGamingClearRolloutGuard({
          eventName: 'workflow_run',
          approvedPolicy: APPROVED_POLICY,
          buildPolicy: malformed,
        }),
      ).toThrow(/^GAMING_CLEAR_BUILD_POLICY_(?:REQUIRED|INVALID)$/u);
    }
  });

  it('passes a build whose policy equals the approved marker without evidence', () => {
    for (const eventName of ['workflow_run', 'workflow_dispatch']) {
      expect(
        evaluateGamingClearRolloutGuard({
          eventName,
          approvedPolicy: BUILD_POLICY,
          buildPolicy: BUILD_POLICY,
        }),
      ).toEqual({
        shouldDeploy: true,
        transitionPending: false,
        approvedPolicy: BUILD_POLICY,
        buildPolicy: BUILD_POLICY,
        reason: 'policy_unchanged',
      });
    }
  });

  it('skips automatic promotion of a differing build even when evidence is present', () => {
    for (const [approvedPolicy, buildPolicy] of [
      [APPROVED_POLICY, BUILD_POLICY],
      [BUILD_POLICY, APPROVED_POLICY],
    ]) {
      expect(
        evaluateGamingClearRolloutGuard({
          eventName: 'workflow_run',
          approvedPolicy,
          buildPolicy,
          deployCommit: DEPLOY_COMMIT,
          repository: REPOSITORY,
          evidence: evidence({ approvedPolicy, buildPolicy }),
          now: NOW,
        }),
      ).toEqual({
        shouldDeploy: false,
        transitionPending: true,
        approvedPolicy,
        buildPolicy,
        reason: 'automatic_promotion_blocked',
      });
    }
  });

  it('rejects any other event while a policy transition is pending', () => {
    for (const eventName of [undefined, '', 'push', 'pull_request', 'WORKFLOW_DISPATCH']) {
      expect(() => dispatch({ eventName })).toThrow(
        'GAMING_CLEAR_ROLLOUT_EVENT_INVALID',
      );
    }
  });

  it('requires a valid deploy commit, repository and clock before reading evidence', () => {
    for (const deployCommit of [undefined, '', DEPLOY_COMMIT.slice(0, 12), DEPLOY_COMMIT.toUpperCase()]) {
      expect(() => dispatch({ deployCommit })).toThrow(
        'GAMING_CLEAR_ROLLOUT_COMMIT_INVALID',
      );
    }
    for (const repository of [undefined, '', 'Arcanos', 'pbjustin/Arcanos/extra']) {
      expect(() => dispatch({ repository })).toThrow(
        'GAMING_CLEAR_ROLLOUT_REPOSITORY_INVALID',
      );
    }
    for (const now of [undefined, Number.NaN, '2026-12-20T12:00:00Z']) {
      expect(() => dispatch({ now })).toThrow('GAMING_CLEAR_ROLLOUT_CLOCK_INVALID');
    }
  });

  it('requires recorded drain evidence for a manual dispatch', () => {
    for (const missing of [undefined, '']) {
      expect(() => dispatch({ evidence: missing })).toThrow(
        'GAMING_CLEAR_ROLLOUT_EVIDENCE_REQUIRED',
      );
    }
  });

  it('rejects evidence that does not follow the exact record grammar', () => {
    const exact = evidence();
    for (const malformed of [
      ' ',
      'GAMING CLEAR DRAINED',
      'COORDINATED WRITERS DRAINED: 20260830-job-events-worker-budget-v1',
      exact.toLowerCase(),
      ` ${exact}`,
      `${exact} `,
      `${exact}\n`,
      exact.replace('; queue empty', ';  queue empty'),
      exact.replace(' -> ', ' => '),
      exact.slice(0, exact.indexOf('; evidence')),
      `${exact.slice(0, exact.indexOf('; evidence'))}; evidence ${EVIDENCE_URL}; extra`,
      exact.replace(EVIDENCE_URL, `${EVIDENCE_URL}${'0'.repeat(512)}`),
    ]) {
      expect(() => dispatch({ evidence: malformed })).toThrow(
        'GAMING_CLEAR_ROLLOUT_EVIDENCE_INVALID',
      );
    }
  });

  it('binds evidence to the approved and build policy versions', () => {
    for (const [approvedPolicy, buildPolicy] of [
      ['gaming-clear-policy/v9', BUILD_POLICY],
      [APPROVED_POLICY, 'gaming-clear-policy/v12'],
      [BUILD_POLICY, APPROVED_POLICY],
      [BUILD_POLICY, BUILD_POLICY],
    ]) {
      expect(() =>
        dispatch({ evidence: evidence({ approvedPolicy, buildPolicy }) }),
      ).toThrow('GAMING_CLEAR_ROLLOUT_EVIDENCE_POLICY_MISMATCH');
    }
  });

  it('binds evidence to the exact deploy commit', () => {
    for (const deployCommit of [
      '0'.repeat(40),
      DEPLOY_COMMIT.toUpperCase(),
      DEPLOY_COMMIT.slice(0, 7),
      'HEAD',
    ]) {
      expect(() => dispatch({ evidence: evidence({ deployCommit }) })).toThrow(
        'GAMING_CLEAR_ROLLOUT_EVIDENCE_COMMIT_MISMATCH',
      );
    }
  });

  it('requires real UTC times, a queue inventory after the pause, and fresh evidence', () => {
    for (const writesPausedAt of [
      '2026-02-30T09:00:00Z',
      '2026-12-20T24:00:00Z',
      '2026-12-20T09:00:00.000Z',
      '2026-12-20T09:00:00+00:00',
      '2026-12-20T09:00Z',
    ]) {
      expect(() => dispatch({ evidence: evidence({ writesPausedAt }) })).toThrow(
        'GAMING_CLEAR_ROLLOUT_EVIDENCE_TIMESTAMP_INVALID',
      );
    }
    expect(() =>
      dispatch({
        evidence: evidence({
          writesPausedAt: '2026-12-20T11:30:01Z',
          queueEmptyAt: '2026-12-20T11:30:00Z',
        }),
      }),
    ).toThrow('GAMING_CLEAR_ROLLOUT_EVIDENCE_ORDER_INVALID');
    expect(() =>
      dispatch({ evidence: evidence({ queueEmptyAt: isoSeconds(NOW + 6 * 60_000) }) }),
    ).toThrow('GAMING_CLEAR_ROLLOUT_EVIDENCE_TIMESTAMP_INVALID');
    expect(() =>
      dispatch({
        evidence: evidence({
          writesPausedAt: isoSeconds(NOW - GAMING_CLEAR_EVIDENCE_MAX_AGE_MS - 2_000),
          queueEmptyAt: isoSeconds(NOW - GAMING_CLEAR_EVIDENCE_MAX_AGE_MS - 1_000),
        }),
      }),
    ).toThrow('GAMING_CLEAR_ROLLOUT_EVIDENCE_STALE');

    for (const [writesPausedAt, queueEmptyAt] of [
      ['2026-12-20T11:30:00Z', '2026-12-20T11:30:00Z'],
      [isoSeconds(NOW - GAMING_CLEAR_EVIDENCE_MAX_AGE_MS), isoSeconds(NOW - GAMING_CLEAR_EVIDENCE_MAX_AGE_MS)],
      ['2026-12-01T00:00:00Z', isoSeconds(NOW + 4 * 60_000)],
    ]) {
      expect(dispatch({ evidence: evidence({ writesPausedAt, queueEmptyAt }) }).shouldDeploy).toBe(true);
    }
  });

  it('requires an issue or pull request comment permalink in the deploying repository', () => {
    for (const evidenceUrl of [
      'https://github.com/someone-else/Arcanos/issues/1#issuecomment-1',
      'https://github.com/pbjustin/Arcanos-fork/issues/1#issuecomment-1',
      'http://github.com/pbjustin/Arcanos/issues/1#issuecomment-1',
      'https://github.com/pbjustin/Arcanos/issues/1',
      'https://github.com/pbjustin/Arcanos/issues/1#issuecomment-1?x=1',
      'https://github.com/pbjustin/Arcanos/discussions/1#discussioncomment-1',
      'https://github.com/pbjustin/Arcanos/actions/runs/1',
      'https://user@github.com/pbjustin/Arcanos/issues/1#issuecomment-1',
      'https://github.com.example/pbjustin/Arcanos/issues/1#issuecomment-1',
      'https://gist.github.com/pbjustin/1',
      'evidence-recorded-elsewhere',
    ]) {
      expect(() => dispatch({ evidence: evidence({ evidenceUrl }) })).toThrow(
        'GAMING_CLEAR_ROLLOUT_EVIDENCE_REFERENCE_INVALID',
      );
    }
    for (const evidenceUrl of [
      'https://github.com/pbjustin/Arcanos/pull/1629#issuecomment-987654321',
      'https://github.com/pbjustin/arcanos/issues/1#issuecomment-1',
    ]) {
      expect(dispatch({ evidence: evidence({ evidenceUrl }) }).shouldDeploy).toBe(true);
    }
  });

  it('accepts a complete record bound to this transition and commit', () => {
    expect(dispatch()).toEqual({
      shouldDeploy: true,
      transitionPending: true,
      approvedPolicy: APPROVED_POLICY,
      buildPolicy: BUILD_POLICY,
      reason: 'manual_drain_evidence_accepted',
      acceptedEvidence: evidence(),
    });
    expect(evidence().startsWith(GAMING_CLEAR_EVIDENCE_PREFIX)).toBe(true);

    const downgrade = evidence({ approvedPolicy: BUILD_POLICY, buildPolicy: APPROVED_POLICY });
    expect(
      dispatch({
        approvedPolicy: BUILD_POLICY,
        buildPolicy: APPROVED_POLICY,
        evidence: downgrade,
      }),
    ).toMatchObject({ shouldDeploy: true, reason: 'manual_drain_evidence_accepted' });
  });

  it('emits only bounded workflow outputs and never reflects evidence input', () => {
    const output = renderGitHubOutputs(dispatch());

    expect(output).toBe(
      [
        'should_deploy=true',
        'transition_pending=true',
        `approved_policy=${APPROVED_POLICY}`,
        `build_policy=${BUILD_POLICY}`,
        'reason=manual_drain_evidence_accepted',
        '',
      ].join('\n'),
    );
    expect(output).not.toContain('GAMING CLEAR DRAINED');
    expect(output).not.toContain(DEPLOY_COMMIT);
    expect(output).not.toContain('github.com');
  });

  it('reads exactly one literal policy declaration from the build source', () => {
    const declaration = `export const GAMING_CLEAR_POLICY_VERSION = '${BUILD_POLICY}' as const;`;

    expect(parseGamingClearPolicySource(`import x from 'y';\n${declaration}\n`)).toBe(BUILD_POLICY);
    expect(parseGamingClearPolicySource(`${declaration}\r\nexport const OTHER = 1;\r\n`)).toBe(BUILD_POLICY);
    for (const source of [
      undefined,
      '',
      `${declaration}\n${declaration}\n`,
      `// ${declaration}\n`,
      `export const GAMING_CLEAR_POLICY_VERSION = \`${BUILD_POLICY}\` as const;\n`,
      `export const GAMING_CLEAR_POLICY_VERSION = "${BUILD_POLICY}" as const;\n`,
      `export let GAMING_CLEAR_POLICY_VERSION = '${BUILD_POLICY}' as const;\n`,
    ]) {
      expect(() => parseGamingClearPolicySource(source)).toThrow(
        'GAMING_CLEAR_BUILD_POLICY_UNREADABLE',
      );
    }
    expect(() =>
      parseGamingClearPolicySource(
        "export const GAMING_CLEAR_POLICY_VERSION = 'gaming-clear-policy/v11 ' as const;\n",
      ),
    ).toThrow('GAMING_CLEAR_BUILD_POLICY_INVALID');
  });

  it('reads the same policy version that the build module exports', () => {
    expect(
      parseGamingClearPolicySource(readFileSync(GAMING_CLEAR_POLICY_SOURCE_PATH, 'utf8')),
    ).toBe(GAMING_CLEAR_POLICY_VERSION);
  });

  it('decides without credentials, network, process, or deployment access', () => {
    expect(guardText).not.toMatch(
      /node:(?:child_process|https?|net|tls|dns)|\bfetch\(|\bimport\(|\brequire\(|RAILWAY_TOKEN|DATABASE_URL/u,
    );
    expect(guardText.match(/^import .*$/gmu)).toEqual([
      "import { appendFileSync, readFileSync } from 'node:fs';",
      "import { pathToFileURL } from 'node:url';",
    ]);
  });
});

describe('Railway Gaming CLEAR policy rollout workflow wiring', () => {
  it('keeps the marker at the last approved policy so this build cannot promote automatically', () => {
    const marker = workflow.env?.ARCANOS_GAMING_CLEAR_APPROVED_POLICY;
    const buildPolicy = parseGamingClearPolicySource(
      readFileSync(GAMING_CLEAR_POLICY_SOURCE_PATH, 'utf8'),
    );

    expect(marker).toBe(APPROVED_POLICY);
    expect(
      evaluateGamingClearRolloutGuard({
        eventName: 'workflow_run',
        approvedPolicy: marker,
        buildPolicy,
      }),
    ).toEqual({
      shouldDeploy: false,
      transitionPending: true,
      approvedPolicy: APPROVED_POLICY,
      buildPolicy,
      reason: 'automatic_promotion_blocked',
    });
  });

  it('runs the gate after the coordinated hold and requires both decisions before deploy', () => {
    const policyJob = job('rollout-policy');
    const deployJob = job('deploy-production');
    const gateStep = namedStep(
      'rollout-policy',
      'Enforce Gaming CLEAR policy rollout gate',
    );

    expect((policyJob.steps ?? []).map(step => step.name)).toEqual([
      'Checkout rollout policy',
      'Setup Node.js',
      'Enforce coordinated writer rollout policy',
      'Enforce Gaming CLEAR policy rollout gate',
    ]);
    expect(gateStep.id).toBe('gaming_clear_guard');
    expect(gateStep.run).toBe(`node ${GUARD_SCRIPT}`);
    expect(gateStep.env).toEqual({
      ARCANOS_DEPLOY_EVENT_NAME: '${{ github.event_name }}',
      ARCANOS_DEPLOY_COMMIT_SHA: '${{ github.sha }}',
      ARCANOS_DEPLOY_REPOSITORY: '${{ github.repository }}',
      ARCANOS_GAMING_CLEAR_APPROVED_POLICY:
        '${{ env.ARCANOS_GAMING_CLEAR_APPROVED_POLICY }}',
      ARCANOS_GAMING_CLEAR_ROLLOUT_EVIDENCE:
        "${{ github.event.inputs.gaming_clear_rollout_evidence || '' }}",
    });
    expect(policyJob.outputs).toMatchObject({
      should_deploy: '${{ steps.rollout_guard.outputs.should_deploy }}',
      gaming_clear_should_deploy:
        '${{ steps.gaming_clear_guard.outputs.should_deploy }}',
      gaming_clear_transition_pending:
        '${{ steps.gaming_clear_guard.outputs.transition_pending }}',
      gaming_clear_reason: '${{ steps.gaming_clear_guard.outputs.reason }}',
    });
    // The deploy job reads the policy job checkout's commit, so the evidence
    // commit binding and the deployed revision are the same value.
    expect(deployJob.env?.DEPLOY_REF).toBe('${{ github.sha }}');
    expect(namedStep('rollout-policy', 'Checkout rollout policy').with?.ref).toBe(
      '${{ github.sha }}',
    );
    expect(deployJob.needs).toBe('rollout-policy');
    expect(deployJob.if.startsWith(
      "needs.rollout-policy.outputs.should_deploy == 'true' "
      + "&& needs.rollout-policy.outputs.gaming_clear_should_deploy == 'true' && ",
    )).toBe(true);
    expect(job('inspect-production').if).not.toContain('gaming_clear');
  });

  it('adds one optional dispatch input and no trigger', () => {
    expect(Object.keys(workflow.on ?? {})).toEqual(['workflow_run', 'workflow_dispatch']);
    expect(workflow.on.workflow_run).toEqual({
      workflows: ['CI/CD Pipeline'],
      types: ['completed'],
      branches: ['main'],
    });
    expect(Object.keys(workflow.on.workflow_dispatch?.inputs ?? {})).toEqual([
      'operation',
      'coordinated_writer_rollout_confirmation',
      'gaming_clear_rollout_evidence',
    ]);

    const input = workflow.on.workflow_dispatch.inputs.gaming_clear_rollout_evidence;
    expect(input.required).toBe(false);
    expect(input.type).toBe('string');
    expect(input.default).toBeUndefined();
    expect(input.description).toContain(
      buildGamingClearDrainEvidence({
        approvedPolicy: '<approved>',
        buildPolicy: '<build>',
        deployCommit: '<commit>',
        writesPausedAt: '<UTC>',
        queueEmptyAt: '<UTC>',
        evidenceUrl: '<issue comment URL>',
      }),
    );
  });

  it('cannot relax the coordinated writer hold', () => {
    const hold = workflow.env?.ARCANOS_COORDINATED_WRITER_ROLLOUT_HOLD;
    expect(hold).toBe('20260830-job-events-worker-budget-v1');
    expect(
      evaluateCoordinatedRolloutGuard({ eventName: 'workflow_run', holdId: hold }).shouldDeploy,
    ).toBe(false);
    expect(namedStep('rollout-policy', 'Enforce coordinated writer rollout policy').run).toBe(
      'node scripts/railway-coordinated-rollout-guard.mjs',
    );
    expect(job('deploy-production').if).toContain(
      "needs.rollout-policy.outputs.should_deploy == 'true'",
    );
  });
});

describe('Railway Gaming CLEAR policy rollout gate entry point', () => {
  it('records a bounded skip for an automatic run of a differing build', () => {
    withOutputFile(outputPath => {
      const result = runGuardScript(outputPath, {
        ARCANOS_DEPLOY_EVENT_NAME: 'workflow_run',
        ARCANOS_GAMING_CLEAR_APPROVED_POLICY: OTHER_POLICY,
      });

      expect(result.status).toBe(0);
      expect(readFileSync(outputPath, 'utf8')).toBe(
        [
          'should_deploy=false',
          'transition_pending=true',
          `approved_policy=${OTHER_POLICY}`,
          `build_policy=${GAMING_CLEAR_POLICY_VERSION}`,
          'reason=automatic_promotion_blocked',
          '',
        ].join('\n'),
      );
    });
  });

  it('fails closed with only a bounded code when a dispatch lacks valid evidence', () => {
    withOutputFile(outputPath => {
      for (const [supplied, code] of [
        ['', 'GAMING_CLEAR_ROLLOUT_EVIDENCE_REQUIRED'],
        [`${GAMING_CLEAR_EVIDENCE_PREFIX}operator-typed-marker-7731`, 'GAMING_CLEAR_ROLLOUT_EVIDENCE_INVALID'],
      ]) {
        const result = runGuardScript(outputPath, {
          ARCANOS_DEPLOY_EVENT_NAME: 'workflow_dispatch',
          ARCANOS_GAMING_CLEAR_APPROVED_POLICY: OTHER_POLICY,
          ARCANOS_GAMING_CLEAR_ROLLOUT_EVIDENCE: supplied,
        });

        expect(result.status).toBe(1);
        expect(result.stderr.trim()).toBe(`[railway-gaming-clear-guard] ${code}`);
        expect(`${result.stdout}${result.stderr}`).not.toContain('operator-typed-marker-7731');
        expect(existsSync(outputPath)).toBe(false);
      }

      const missingMarker = runGuardScript(outputPath, {
        ARCANOS_DEPLOY_EVENT_NAME: 'workflow_run',
      });
      expect(missingMarker.status).toBe(1);
      expect(missingMarker.stderr.trim()).toBe(
        '[railway-gaming-clear-guard] GAMING_CLEAR_APPROVED_POLICY_REQUIRED',
      );
      expect(existsSync(outputPath)).toBe(false);
    });
  });

  it('accepts recorded evidence for the exact commit and logs the bound record', () => {
    withOutputFile(outputPath => {
      const now = Date.now();
      const record = buildGamingClearDrainEvidence({
        approvedPolicy: OTHER_POLICY,
        buildPolicy: GAMING_CLEAR_POLICY_VERSION,
        deployCommit: DEPLOY_COMMIT,
        writesPausedAt: isoSeconds(now - 2 * 60 * 60_000),
        queueEmptyAt: isoSeconds(now - 60 * 60_000),
        evidenceUrl: EVIDENCE_URL,
      });
      const result = runGuardScript(outputPath, {
        ARCANOS_DEPLOY_EVENT_NAME: 'workflow_dispatch',
        ARCANOS_GAMING_CLEAR_APPROVED_POLICY: OTHER_POLICY,
        ARCANOS_GAMING_CLEAR_ROLLOUT_EVIDENCE: record,
      });

      expect(result.status).toBe(0);
      expect(result.stdout.trim()).toBe(
        `[railway-gaming-clear-guard] Recorded drain evidence accepted: ${record}`,
      );
      expect(readFileSync(outputPath, 'utf8')).toBe(
        [
          'should_deploy=true',
          'transition_pending=true',
          `approved_policy=${OTHER_POLICY}`,
          `build_policy=${GAMING_CLEAR_POLICY_VERSION}`,
          'reason=manual_drain_evidence_accepted',
          '',
        ].join('\n'),
      );
    });
  });

  it('fails closed when the output path or build policy source is unavailable', () => {
    const log = jest.spyOn(console, 'log').mockImplementation(() => {});
    expect(() => runFromEnvironment({}, { now: NOW, readPolicySource: () => '' })).toThrow(
      'GITHUB_OUTPUT_REQUIRED',
    );
    withOutputFile(outputPath => {
      const env = {
        GITHUB_OUTPUT: outputPath,
        ARCANOS_DEPLOY_EVENT_NAME: 'workflow_run',
        ARCANOS_GAMING_CLEAR_APPROVED_POLICY: APPROVED_POLICY,
      };
      expect(() =>
        runFromEnvironment(env, {
          now: NOW,
          readPolicySource: () => {
            throw new Error('ENOENT: no such file');
          },
        }),
      ).toThrow(/^GAMING_CLEAR_BUILD_POLICY_UNREADABLE$/u);
      expect(() =>
        runFromEnvironment(env, { now: NOW, readPolicySource: () => 'export const X = 1;\n' }),
      ).toThrow('GAMING_CLEAR_BUILD_POLICY_UNREADABLE');
      expect(existsSync(outputPath)).toBe(false);

      writeFileSync(outputPath, '');
      expect(
        runFromEnvironment(
          { ...env, ARCANOS_GAMING_CLEAR_APPROVED_POLICY: BUILD_POLICY },
          {
            now: NOW,
            readPolicySource: () =>
              `export const GAMING_CLEAR_POLICY_VERSION = '${BUILD_POLICY}' as const;\n`,
          },
        ).reason,
      ).toBe('policy_unchanged');
      expect(readFileSync(outputPath, 'utf8')).toContain('reason=policy_unchanged');
    });
    expect(log).toHaveBeenCalledWith(
      '[railway-gaming-clear-guard] Deployment policy accepted (policy_unchanged).',
    );
  });
});
