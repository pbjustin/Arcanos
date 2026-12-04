# Governance

This folder contains human-readable governance artifacts for ARCANOS self-improving loops.

The [loop contract](../contracts/loop_contract.v1.json) records the policy. The
[controller](../src/services/selfImprove/controller.ts) consumes its prohibited
paths for patch proposals and records the rollback policy in its evidence. The
operating requirements below also include evidence that reviewers must collect
separately from the runtime receipt.

## Versioning and release evidence

Version prompts, routing rules, thresholds, tool permissions, controllers, evaluators, and loop contracts in git. Every self-improve cycle must record:

- the before and after git SHAs when a change is made;
- the environment and autonomy level;
- the decision output and evaluator results, including PRAssistant, CLEAR, and self-tests; and
- the rollback plan and, when triggered, rollback result.

Autonomy Level 2 or higher requires a staged rollout: validate a staging canary first, then promote to production with an evidence pack.

## Rollback rules

The policy calls for rollback assessment after a failed post-change health
check or self-test, or when CLEAR falls below its minimum. Revert the affected
soft configuration or prompt under the applicable change authorization, freeze
self-improvement at Autonomy Level 0, and escalate to human review. The
controller records `ROLLBACK` and freezes on high-severity drift. That receipt
proves a rollback posture. A verified revert requires separate effect evidence.
The runtime can propose a patch and, in explicitly configured PR-bot mode,
open a PR after its analysis gate. The autonomy tier alone grants no authority
to merge, deploy, or automatically apply the proposed change.

Each rollback evidence pack must record the trigger, decision, applied changes,
verification results, and rollback outcome. The writer uses
`SELF_IMPROVE_EVIDENCE_DIR` (default `governance/evidence_packs`) and prunes
by file modification time on subsequent writes, on a best-effort basis.
`SELF_IMPROVE_RETENTION_DAYS` defaults to 30. See the [evidence writer](../src/services/governance/evidencePack.ts)
and the [operational healing guide](../docs/PREDICTIVE_SELF_HEALING.md).

## Branch protection and human approval

The label-based policy in [require-approval.yml](../.github/workflows/require-approval.yml)
requires an approving review of the current pull-request head from a human with
repository write, maintain, or admin access other than the author when a PR has
`requires-human-approval`, `autonomy-2`, or `autonomy-3`. Bot reviews, stale
approvals, dismissed reviews, and changes-requested reviews do not satisfy it.
The PR-bot uses `self-improve`, `autonomy-<n>`, and either
`requires-human-approval` for configured Level 2 or higher or `propose-only`.
The controller's proposal decision uses effective autonomy, which can differ
from the configured tier used to label its PR. Check the effective-tier receipt
when reviewing a self-improvement proposal under the independent-review policy.

Labels are mutable and unlabeled pull requests skip this workflow's approval
requirement. The unprivileged PR automation signal covers pull request and
review events. Approval evaluation runs through `workflow_run` using the
repository's default-branch workflow without checking out PR code or consuming
its artifacts. GitHub loads the trusted listener after the workflow lands on
the default branch. Fork signal runs remain subject to GitHub's contributor
workflow-approval settings.

The evaluator rechecks the current head, labels and qualifying reviews. A
PR-specific status reports the result on the checked commit, including when
several pull requests share that commit. The workflow can only read pull
requests and publish its check result. GitHub's native required-review and
branch-protection settings remain independent.

A read-only GitHub inspection on 2026-12-04 confirmed the 2026-11-01 observation
that `main` is protected and
lists `docs:check` (Documentation Audit) and `All Checks Complete` (CI/CD Pipeline)
as required status contexts, associated with the GitHub Actions app (15368).
The limited branch response reports `enforcement_level: non_admins` for these
checks. Repository and applicable-branch ruleset endpoints returned empty lists.
The full branch-protection endpoint was inaccessible (HTTP 403); required review
counts, stale-review dismissal, Code Owner review, bypasses, and administrator
enforcement are **UNVERIFIED**. `build-test` and `require-approval` must not be
described as configured required checks without current GitHub evidence.

Maintain the policy of independent review for covered self-improve changes.
Repository administrators should verify native protection requires pull requests,
at least one independent approving review, dismissal of stale approvals, the
existing required checks, and administrator enforcement as appropriate. This
recommendation does not change GitHub settings.

The paginated collaborator list returned one visible human administrator,
`@pbjustin`, on both dates. A covered PR by that account requires an eligible
second human to approve the current head. The label-based policy and native
GitHub requirements apply independently.

The active [CODEOWNERS](../.github/CODEOWNERS) routes repository, documentation,
daemon, and workflow changes to `@pbjustin`; routing alone does not enforce
review. Keep advisory AI analysis and CodeRabbit findings separate from required
CI and human approval. Neither authorizes a merge or production promotion.

## Dependency and security settings

[Dependabot](../.github/dependabot.yml) has entries for the root npm workspaces
(including the standalone runtime), pip under `/daemon-python`, and GitHub
Actions. Each entry retains a weekly schedule and a minor/patch group, with
`open-pull-requests-limit: 0` disabling regular version-update PRs in all
three ecosystems. Those group rules apply to version updates. Major version
updates are outside the groups and also subject to the zero limit. Maintain
needed upgrades through reviewed human-authored PRs, including conventional
manifest and lockfile review and the current [dependency gates](../CONTRIBUTING.md#required-local-validation).

Dependabot security updates are controlled separately in GitHub. If enabled,
they have GitHub's separate limit of ten open PRs. The regular version-update
limit and groups do not establish security-update behavior. On 2026-12-04 the
security-update and vulnerability-alert settings endpoints returned HTTP 403
to the read-only connection, so both settings remain **UNVERIFIED**. An alert
or update proposal does not establish a passing repository security audit.
[GitHub Dependabot options](https://docs.github.com/en/code-security/dependabot/working-with-dependabot/dependabot-options-reference)

GitHub secret scanning, push protection, and CodeQL activation are **UNVERIFIED**
from the available API responses. Administrators should inspect these settings
and enable the appropriate built-in protections without adding duplicate scans.
