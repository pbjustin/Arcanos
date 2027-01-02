# Railway Deployment Guide

Draft Booker PR 1566 has a narrowly owner-dispatched synthetic entry in the
existing PR lifecycle. It preserves ordinary non-draft admission and uses the
same isolated base, worker-first deployment and receipt-bound cleanup. See the
[Booker synthetic acceptance scope](chatgpt-migration/booker/README.md#isolated-synthetic-preview-for-draft-pr-1566)
for exact authorization, actual MCP transport fixtures and evidence limits.

Its explicit `auth0-discovery-v1` profile uses the same contained host and
receipt-bound lifecycle for a fresh `pr-<attemptId>-1566` environment. The web
role accepts only the approved owner identifier and profile marker; bearer
tokens remain in local owner PKCE requests. The unchanged production Booker
transport and remote JWKS verifier serve metadata/initialization/discovery with
execution denied and a passive worker. The workflow's bounded 30-minute owner
window always precedes cleanup. See the [deployed OAuth scope](chatgpt-migration/booker/README.md#isolated-deployed-oauth-discovery)
for the exact-audience prerequisite and temporary configuration cleanup.

## Overview
This runbook documents the repository-tracked Railway configuration and release safeguards for Arcanos. Tracked files do not prove the current live project linkage, environment state, or service topology.

Owner-authorized stacked draft previews use the separate, disabled-by-default
[stacked draft preview contract](RAILWAY_STACKED_DRAFT_PREVIEW.md). That lane does
not change the existing native preview eligibility or production promotion gates.

[Gaming-scoped preview verification](RAILWAY_GAMING_SCOPED_PREVIEW.md) combines
the existing Gaming and shared-security assertions without the Notion canary.
Offline synthetic application tests remain available. The separate owner-gated
hosted controller is checked in disabled with no target; hosted acceptance remains
`GAMING_SCOPED_PREVIEW = NOT_RUN` until a separately authorized run completes
verification, final attestation and verified cleanup. The full native verifier
retains its platform-wide coverage, including Notion connectivity.

[Isolated live PR validation](LIVE_VALIDATION.md) uses a dedicated **ARCANOS V2
Validation** service in `live-validation`, with Railway HTTPS, a validation-only
provider key and test bearer, exact-SHA source/build/readiness proof, transient
Gaming and bounded paid calls. It requires an empty isolated environment with no
production Postgres, Redis, shared credentials or traffic. Railway environment
isolation and existing application acquisition guards supply the boundary;
custom mTLS and a supervisor are unnecessary for this one-service path. No
Railway-native domain egress filtering is claimed. The service is separate from
the sealed preview's empty-variable/import contract and production launchers.

[Isolated hosted validation](LIVE_VALIDATION.md#isolated-hosted-validation-on-railway)
uses the private **Arcanos Universal Validation** project and its
`isolated-validation` environment. Resolve both by verified IDs. It shares no
service, variable, network or credential with the two paths above. Its
infrastructure file stays under `infra/live-validation/hosted/`. The trusted
controller can run as a temporary private service or in an isolated Railway
sandbox. It checks merged `main`, a pushed commit or an open pull request. For a
merged controller, pin a reviewed commit of the protected `main` using the
[private controller procedure](LIVE_VALIDATION.md#one-private-railway-controller).
Only `validation-ingress` gets a public domain. Follow the
[remote transport runbook](LIVE_VALIDATION.md#remote-python-transport) before
binding sources or launching workloads.

## TypeScript Infrastructure as Code

Railway [set January 1, 2027 as the Config as Code cutoff](https://docs.railway.com/config-as-code).
The [application partial](../.railway/railway.ts) uses the official
[TypeScript SDK](https://docs.railway.com/infrastructure-as-code/reference)
`railway@3.26.0` and the [config commands](https://docs.railway.com/cli/config)
in authoring CLI `5.91.2`. Keep the separately verified deployment and
in-container CLI pins unchanged. Applying infrastructure, deploying code,
and updating the release guard are separate operator decisions.
**A commit or merge never applies the partial.** Keep `railway.json` and
`railway.toml` absent from the root. For existing installations, verify
ownership and zero drift before promotion. The initial migration procedure
below applies only to installations that have yet to claim the partial.

### Parity and ownership

Read-only baseline on 2026-12-30 for project `Arcanos`, production.
Both successful December 21 deployments reported revision
`10f9aa6779dd43e1c163f9f5d5d90e5888dd50b2`. Refresh all observations before use.

| Surface | Legacy or saved | Successful deployment and intended result |
| --- | --- | --- |
| Build | Root declared Railpack. The instance enum also read Railpack, but the saved build specified Dockerfile. | Both effective manifests and build logs used the root Dockerfile. Keep V3 and the npm build command below. The Dockerfile controls actual image steps. |
| Web | Saved role launcher without wrapper | Integrity wrapper, web role, workers disabled. Preserve the existing `/data` attachment and 90-second release check. |
| Worker | Saved role launcher with three inert Notion preloads | Same integrity wrapper, worker role, workers enabled. Preserve the empty pre-deploy list. |
| Activation | Saved `/healthz`, 300s, unset drain | Both logged `/readyz` and passed. Keep 300s, 60s drain, `ON_FAILURE` with 10 retries, one replica each. Service drain overrides matched 60. |
| PR base | Health-only launcher, no deployments. Legacy PR overrides selected sealed runtime. | Prepare the pinned base with the sealed application argument, same build, readiness and drain, `NEVER`, no cron or pre-deploy. Only the contained web and passive worker may run in its forks. |
| Core preview | Separate `core-preview` project environment, file inactive | Preserve its Dockerfile-backed backend and worker, distinct entry settings and fronting image. No application ownership. |
| Validation | `live-validation` has a dedicated image configuration. Universal Validation is a different project. | Preserve the [isolated options](../infra/railway/isolated-profiles.ts) and separate [hosted graph](../infra/live-validation/hosted/.railway/railway.ts). No adoption by the root partial. |

`arcanos-app` declares exactly `ARCANOS Worker`, `ARCANOS V2` and, only in
production, the existing `enthusiastic-volume` at `/data`. Omitting this
attachment would unmount the volume. Refuse any plan that creates, detaches,
resizes, moves or deletes it. Preserve group membership and the narrow
ownership boundary. Keep sources, domains, private networking, databases,
Redis and all other volumes outside the partial. `variables.managed: false`
leaves variables and sealed secrets on Railway. `validation` in
[settings.json](../.railway/settings.json) supplies offline comparisons and
disposable startup defaults only. Never copy its placeholders into Railway.
The old custom proof, validation and Phase 2E options are inert exports in
[isolated-profiles.ts](../infra/railway/isolated-profiles.ts). Selecting such
a profile, especially a migration operation, requires its own target review.

### Pre-cutover snapshot and dry run

Use a new, private operator checkout and a clean shell. Keep terminal capture,
shell tracing, CI artifacts and transcripts off for private settings. Use a
separate working directory per environment. The following PowerShell 7
examples use the production IDs. For the PR base use the same project and
services with environment ID `8d5594c5-075e-4ad5-8fad-9e6e0866032d` and name
`pr-preview-base-20260812`. Omit the release-check block for the base.

```powershell
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true  # PowerShell 7.4+
$project = '7faf44e5-519c-4e73-8d7a-da9f389e6187'
$environment = 'fb583147-6c39-4343-9267-500f357d25ab'
$name = 'production'
$web = 'c4ade025-3f13-4fca-9309-5d0dd81396fe'
$worker = '1765befb-b805-4051-9af9-28634e986886'
node --version
npm --version
railway --version
git status --short --branch
git rev-parse HEAD HEAD:.railway
git ls-files -- 'railway.toml' 'railway.json' '**/railway.toml' '**/railway.json'
npm ci --include=dev --no-audit --no-fund
npm run validate:railway
npm run test:railway:iac
```

Stop on any failure, unexpected files, unreviewed revision or version drift.
Require the exact repository toolchain above. Confirm identity and workspace.
Only in the authorized operator directory, link the exact environment for
commands without explicit target flags. Never relink an existing checkout.

```powershell
railway link --project $project --environment $environment --service $worker
railway status
railway config migrate status
railway config partials list --json
```

1. Record project, environment, ancestor and fork IDs, service IDs, active and
   pending deployment IDs, source SHAs, build and image receipts, effective
   manifests and sanitized readiness evidence. Snapshot saved command and
   health fields, guard digest and timeout, per-role variable **names** and
   sealed flags, volume IDs, mounts, region, size, backups, networks, domains,
   triggers and ownership. Keep protected rollback material in the approved
   operator store. No raw logs, inline check bodies, values or environment dumps.
2. Confirm no staged changes, other owners, automatic deployments or overlapping
   writers. Page through `Environment.deploymentTriggers` to exhaustion for each
   environment. Check GitHub workflows and retain the coordinated writer hold.
   Review live source roots, custom paths, both root filenames and
   `usesConfigAsCode` on every dependent instance. TOML takes precedence.
   Both production roles and the PR base had null paths with active detection.
   Inventory the old `Arcanos-pr-1432` and `Arcanos-pr-1433` forks separately.
   Never deploy them, adopt them or delete them as a side effect of this change.
3. Use the [migration guide](https://docs.railway.com/infrastructure-as-code#migrating-from-config-as-code).
   For discovery use `railway config migrate --variables unmanaged | Out-Null`
   in a non-interactive shell. Decline any write or cutover prompt. A bare
   interactive migration can offer both. Inspect `railway config pull
   --variables unmanaged --json` only in memory, selecting non-sensitive
   fields. The importer can include other resources and inline commands.
   Never use variable inclusion, decryption, unredacted output, force or file
   deletion flags. Generation alone omits important restart, drain and PR
   behavior. Keep the reviewed partial.

The CLI's plan does not establish whether another writer has staged work.
Query Railway separately before every handoff step. On December 30 both
environments reported one existing staged record with an empty patch and
zero changes. Independently review the record ID and its owner in Railway.
Never commit or discard someone else's record. Stop on a new ID, a missing
response, hidden contents or any actual work.

```powershell
function Assert-ArcanosIdle {
  $q = 'query Idle($env:String!){environmentStagedChanges(environmentId:$env){id environmentId status patch variablesRedacted} environmentPendingWork(environmentId:$env){id kind status changes children{id}}}'
  $result = railway api $q --raw-var "env=$environment" --compact | ConvertFrom-Json -AsHashtable
  $stage = $result.data.environmentStagedChanges
  $ops = $result.data.environmentPendingWork
  if ($LASTEXITCODE -or $result.errors -or $stage.environmentId -ne $environment -or
      $stage.status -cne 'STAGED' -or $stage.variablesRedacted -isnot [bool] -or $stage.variablesRedacted -or
      $stage.patch -isnot [Collections.IDictionary] -or $stage.patch.Count -or $ops -isnot [array]) { throw 'Staged work or missing evidence' }
  if ($stage.id -ceq '<empty>' -and !$ops.Count) { return }
  if (!$approvedEmptyId -or $stage.id -cne $approvedEmptyId -or $ops.Count -ne 1 -or
      $ops[0].id -cne "patch:$($stage.id)" -or $ops[0].kind -cne 'EnvironmentPatch' -or
      $ops[0].status -cne 'staged' -or $ops[0].changes -isnot [array] -or $ops[0].changes.Count -or
      $ops[0].children -isnot [array] -or $ops[0].children.Count) { throw 'Unexpected pending work' }
}
$approvedEmptyId = Read-Host 'Reviewed empty staged ID, blank if none'
Assert-ArcanosIdle
```

#### Load the production web guard

Run this block in the private operator shell before **each production plan**,
including the adoption and zero-drift checks. Skip it for the PR base.
Closing the shell clears both inputs. In a fresh shell, restore the target
variables and verify the checkout and Railway link first.

The saved web pre-deploy command verifies the release's Git, source and
artifact identities. Omitting it clears that check. Before the rebind,
compare the saved command with the active successful deployment. After the
rebind, check it against the newly approved release. Obtain the SHA-256 of
the exact UTF-8 command from the independent release record, never from the
query or PR. Stop on any mismatch.

```powershell
$env:ARCANOS_IAC_WEB_PREDEPLOY = $null
$env:ARCANOS_IAC_WEB_PREDEPLOY_SHA256 = $null
$guardQuery = 'query Guard($service:String!,$env:String!){serviceInstance(serviceId:$service,environmentId:$env){serviceId environmentId preDeployCommand preDeployTimeoutSeconds}}'
$guard = (railway api $guardQuery --raw-var "service=$web" --raw-var "env=$environment" --compact | ConvertFrom-Json).data.serviceInstance
if ($LASTEXITCODE -or $guard.serviceId -ne $web -or $guard.environmentId -ne $environment -or
    $guard.preDeployCommand.Count -ne 1 -or $guard.preDeployTimeoutSeconds -ne 90) { throw 'Guard mismatch' }
$digest = (Read-Host 'Approved release check SHA-256').Trim().ToLowerInvariant()
if ($digest -cnotmatch '^[0-9a-f]{64}$') { throw 'Invalid release check SHA-256' }
$env:ARCANOS_IAC_WEB_PREDEPLOY_SHA256 = $digest
$env:ARCANOS_IAC_WEB_PREDEPLOY = $guard.preDeployCommand[0]
```

#### Inspect the initial plan

Keep all plan output private, including the old commands in the diff.
Do not save this discovery plan for application.

```powershell
$review = railway config plan --project $project --environment $environment --json | ConvertFrom-Json
if ($LASTEXITCODE -or !$review.ok -or $review.variablePolicy.managed -isnot [bool] -or
    $review.variablePolicy.managed -or $review.stagedPatch -or $review.diagnostics.Count -or
    $review.currentEnvironment.environmentId -ne $environment -or
    $review.currentEnvironment.projectId -ne $project) { throw 'Plan not admitted' }
$review.changeSet.changes | Select-Object kind,severity,summary
```

The production baseline showed only build command, start command, readiness path
and drain updates on both roles. The base also needed the Dockerfile builder.
Even a safe-rated change can redeploy both roles, drop a gate or move a group.
Reject all unexpected changes, including deletions, database changes, variable
writes, network changes, new domains, altered mounts, releases of ownership or
new resources. Resolve drift first. If an explicit legacy path blocks planning,
record that refusal and repeat the plan immediately after approved path clearance.

### Operator-only handoff

1. Before merging, freeze other changes, new preview forks and deploys.
   Require no live `pr-676861-*` children. An older child needs its own
   authorized cleanup using the previous trusted controller. After review and
   approval, merge at the reviewed SHA with the root file **still present**.
   Verify merged tree, exact CI, held promotion and unchanged active IDs.
   Run the preceding checks against that merged revision.
   Prepare the inert PR base separately before production. Verify base and
   descendant impact first. Recheck the native preview controller is the
   trusted merged revision and Railway auto-PR creation remains disabled.
2. With explicit approval to change saved application settings **without a
   deploy**, prepare only the differences below for the two service IDs.
   For a reviewed, direct patch use `environmentPatchCommit(environmentId:
   $environment, patch: $patch, skipDeploys: true)` with `$patch` restricted
   to the two service IDs under `services`. For an already staged change,
   `environmentPatchCommitStaged(environmentId: $environment, skipDeploys:
   true)` commits the entire environment's staged work. Use it only when
   every change is the authorized patch, with its owner and digest checked
   immediately before commit. Choose one route. Never replace whole services.
   For each role preserve its existing pre-deploy command, timeout and all
   unrelated settings. Never let IaC deploy the pair together.

   | Field | Production | Isolated PR base |
   | --- | --- | --- |
   | Builder, path, command | `DOCKERFILE`, `Dockerfile`, `npm ci --include=dev --no-audit --no-fund && npm run build` | Same |
   | Start | `node scripts/start-railway-service-with-integrity.mjs` | Append only ` --pr-preview-app-safe-v1` |
   | Readiness and drain | `/readyz`, 300 seconds, 60 seconds | Same |
   | Restart | `ON_FAILURE`, 10 | `NEVER`, no effective retry count |
   | Role | Existing `ARCANOS_PROCESS_KIND` per service | Same role, no credentials or volumes |

3. Re-read saved settings, effective predecessors, pending work and triggers.
   Require unchanged active IDs and zero deployments on the base. Run
   `railway config migrate status` again. For any listed service, run
   `railway config migrate cutover` interactively only when the proposed list
   matches the authorized pair and inheritance scope. Archive
   `.railway/.cac-migration.json` privately outside the checkout immediately.
   Re-read both services after each operation and after any ambiguous response.
   A partial failure is possible. Never retry a write solely on a lost reply.
   This operation clears paths without a rollout. Explicit paths must be cleared
   before deleting files. Although the [guide](https://docs.railway.com/infrastructure-as-code#no-config-file-path-set)
   describes unlisted auto-detection, [CLI 5.91.2](https://github.com/railwayapp/cli/blob/v5.91.2/src/commands/config/migrate.rs)
   also lists auto-detected instances. If a target is unlisted, do not invent
   a path. Keep every deployment frozen until settings are adopted and the
   root override is absent. Recheck `usesConfigAsCode`, stored path and
   effective file metadata independently, including on new forks.
4. Refresh the reviewed plan after saving settings. Only the initial claim of
   the listed addresses with **zero resource changes** is admissible. In an
   access-controlled directory outside the repository, choose a fresh filename.
   Check the exact CLI, clean Git revision, approved private plan, target and
   tree again before explicitly applying. The script never applies anything.

```powershell
Assert-ArcanosIdle
$prior = railway config partials list --json | ConvertFrom-Json -AsHashtable
if ($LASTEXITCODE -or !$prior.ok -or $prior.environmentId -ne $environment -or
    $prior.iacPartials -isnot [Collections.IDictionary] -or $prior.iacPartials.Count) { throw 'Check existing owners' }
$plan = Join-Path (Read-Host 'Private plan directory outside this checkout') ([guid]::NewGuid().ToString() + '.json')
$adopt = railway config plan --project $project --environment $environment --out $plan --json | ConvertFrom-Json
if ($LASTEXITCODE -or !$adopt.ok -or $adopt.variablePolicy.managed -isnot [bool] -or
    $adopt.variablePolicy.managed -or $adopt.stagedPatch -or $adopt.diagnostics.Count -or
    $adopt.currentEnvironment.environmentId -ne $environment -or
    $adopt.currentEnvironment.projectId -ne $project -or $adopt.currentEnvironment.environmentName -ne $name) { throw 'Stop' }
node scripts/verify-railway-iac-plan.mjs $name $plan
if ($LASTEXITCODE) { throw 'Do not apply' }
Get-FileHash -LiteralPath $plan -Algorithm SHA256
```

   The saved plan must say `claim: true`. A zero-change plan without it
   [does nothing](https://github.com/railwayapp/cli/blob/v5.91.2/src/iac/saved_plan.rs#L257-L269).
   **Separate approved action only**, after comparing the digest and checking
   the link a final time. Never allow a destructive flag or unattended apply.

```powershell
railway status
if ($LASTEXITCODE) { throw 'Target read failed' }
$approved = Read-Host 'Approved saved plan SHA-256'
if ((Get-FileHash -LiteralPath $plan -Algorithm SHA256).Hash -ne $approved) { throw 'Plan changed' }
node scripts/verify-railway-iac-plan.mjs $name $plan
if ($LASTEXITCODE) { throw 'Plan rejected' }
Assert-ArcanosIdle
railway config apply --project $project --environment $environment --plan $plan
if ($LASTEXITCODE) { throw 'Apply unconfirmed. Read back before any retry.' }
$readback = railway config partials list --json | ConvertFrom-Json -AsHashtable
$owned = $readback.iacPartials
$expected = @('service.ARCANOS V2', 'service.ARCANOS Worker')
if ($name -ceq 'production') { $expected += 'volume.enthusiastic-volume' }
if ($LASTEXITCODE -or !$readback.ok -or $readback.environmentId -ne $environment -or
    $readback.environmentName -cne $name -or $owned -isnot [Collections.IDictionary] -or
    $owned.Count -ne $expected.Count) { throw 'Ownership mismatch' }
foreach ($address in $expected) {
  if ($owned[$address] -cne 'arcanos-app') { throw 'Missing or unexpected owner' }
}
Assert-ArcanosIdle
railway config migrate status
if ($LASTEXITCODE) { throw 'Migration status unknown' }
railway config plan --project $project --environment $environment --detailed-exit-code | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Drift or failed verification' }
```

   Verify actual ownership, no pending/staged patch, unchanged workloads and
   continued attachment. Do not treat a CLI acknowledgment as proof. Close
   the private operator shell and discard private plans per retention policy.
   Keep recovery material through acceptance.
5. Once **every** affected environment is accounted for, verify that the
   cleanup revision excludes both root overrides from Git, Docker and the
   source inventory. Retain the two IaC inputs, absence checks and tamper
   tests. Recheck Docker, Git proof, CI and sealed previews. Repeat both
   zero-drift checks.
   [Reload the web guard](#load-the-production-web-guard) in a private
   shell before the production plan. Verify that no deployable revision
   retains an explicit path or an active override.
   Do not assume an empty base path is inherited. A new fork must prove sealed
   settings, no active file override and the exact source commit before acceptance.
   Reject any nonempty file manifest or property mapping on new application
   and sealed preview deployments. Fetch effective settings independently.
   Claiming IaC can populate the pinned base's metadata object. The preview
   controller accepts that projection only with both exact service owners
   and every queried metadata field explicitly null. Forks still require
   null metadata and independent ownership checks.
6. Hold deployment until the web guard has been separately authorized and
   rebound to the **final** revision, Git proof, artifact and configuration.
   The prior release guard will reject a new image. Never remove it to make
   a deploy pass. Commit only the authorized guard rebind with
   `skipDeploys: true` and re-read both services.
   [Reload the web guard](#load-the-production-web-guard) with the saved
   command and independently approved digest for the **new release**.
   Repeat the zero-drift checks before deployment. The
   automated observer checks command count, role, timeout, root, region,
   activation and conflicting source metadata. Verify the command digest
   and source receipts independently. Preserve the existing writer drain,
   quiet period, migration and approval requirements below. Use Railway's
   Git-backed `serviceInstanceDeployV2(environmentId: $environment, serviceId:
   $service, commitSha: $approvedSha)` for one pinned role at a time. Confirm
   the repository binding and that no conflicting source pin remains.
   Keep pushes and merges frozen during source corrections. Clearing a
   saved `source.commitSha` while retaining the repository and branch can
   create native branch triggers even with `skipDeploys: true`. Snapshot
   triggers first. Re-read after the transaction settles and reconcile only
   newly created triggers for the approved project, environment, repository,
   branch and services. Verify the complete trigger list is empty again,
   both active deployment IDs are unchanged and no build is pending before
   resuming. Repeat the trigger check before each merge and deployment.
   Record the returned deployment ID. Deploy the exact approved worker first,
   then verify its sole active deployment, predecessor retirement, protected
   digest gate, process identity, slot readiness, database and Redis state
   and `/readyz`. Only then deploy the matching web revision and verify the
   same evidence plus the web pre-deploy result and disabled worker routing.
   Confirm `verified_git_source`, matching references and measured artifacts
   per [Git identity](PRODUCTION_GIT_PROVENANCE.md). An upload message is
   insufficient. Stop on any missing evidence.
7. Monitor readiness, errors, restarts, draining, queue claims, lease health and
   backlog through the agreed observation window. Compare both exact active IDs
   and manifests again. Check the first subsequent authorized deployment for
   persistence. Keep provider probes, paid requests and automatic rollout off.

### Recovery and future changes

- On an unexpected plan or staged change stop before apply. Keep the prior
  healthy pair serving. If settings changed, restore only the approved
  affected fields from the private snapshot without deployment. Re-verify
  ownership and attachment. Never delete a partial's resources to undo a claim.
- Before cutoff only, `railway config migrate undo` can restore saved **explicit**
  paths while the original files still exist. Check the snapshot's environment
  and back it up first. Undo consumes the snapshot and skips auto-detected
  entries. For auto-detection or after cutoff, retain or restore the measured
  working settings directly. Re-plan from the last approved IaC tree. Do not
  fall back to the old bare launcher or liveness gate.
- If new code has started, stop the rollout. Under separate rollback approval
  restore a compatible known-good pair and its matching guard, respecting
  writer fencing and schema compatibility. Verify each active deployment,
  effective settings and readiness again. Never replay migrations or revert
  data as part of this configuration rollback.
- **Emergency continuity** if time runs short, freeze deployments and new forks.
  With explicit operator approval persist the table above without deployment
  on worker then web. Verify stored settings, check unchanged active IDs and
  monitor the existing pair. If approval or evidence is missing, leave the
  running pair alone and keep releases blocked. Complete reviewed IaC adoption
  before resuming promotions. The cutoff does not authorize a redeploy.
- For future changes, submit a PR with settings, expected plan, tests and
  rollback. Update the observer's reviewed input pin when settings change.
  Keep provider credentials off PR runners. On the trusted merged checkout
  compare the reviewed scope, current ETag, tree and plan hash. A changed input
  requires a fresh review. The zero-change checker is for adoption. Any later
  nonzero plan requires its own operator review and rollout schedule.

## Prerequisites
- Approved Railway account and project access.
- A confirmed project, environment, and service target.
- Repository connection or GitHub-side deploy credentials configured through an approved operator workflow.
- Exact Node.js 24.18.1 with its bundled npm 11.16.0 for local validation. Railpack resolves the same exact Node version from root `engines.node`; `.nvmrc`, CI, and Docker use the identical selector.

The root manifest deliberately has no `packageManager` field. Under current
Railpack behavior that field opts into a moving `corepack@latest`, while this
repository's npm contract is the version bundled with the pinned Node release.
- Required secrets available (`OPENAI_API_KEY`; `DATABASE_URL` for durable async jobs; GPT Access variables when Custom GPT diagnostics are enabled).

## Setup
Run repository commands from the repository root. The install step recreates dependency state and invokes `postinstall`; outside CI/production, that hook may update local Git hooks, `.vscode/`, and `.workspace/`.

Pre-deploy checks, when their local side effects are acceptable:
```bash
npm ci --include=dev --no-audit --no-fund
npm run build
npm test
npm run validate:railway
npm run test:railway:iac
```

`npm run validate:railway` validates tracked configuration locally. It does not inspect or validate a live Railway environment.
The ordinary local list also does not prove PostgreSQL-backed migrations,
locking, or atomicity: broad Jest runs may intentionally skip those suites when
their dedicated disposable-database URLs are absent. The authoritative tracked
proof is the required PostgreSQL 18 CI job under
`ARCANOS_POSTGRES_TESTS_REQUIRE_DATABASE=1`, followed by the fail-closed
`All Checks Complete` aggregate.

If any of the six runtime-owned `SAFETY_EXPECTED_HASH_*` pins is set on a
target service, the protected digest comparison is a required pre-cutover
gate. The tracked startup wrapper is authoritative because it evaluates the
already-built artifact inside the resolved service environment after real
candidate files are mounted. For a bounded manual readback inside that same
identified runtime, use
`npm run integrity:protected-digest:check:compiled`; do not run the self-building
source-workspace entrypoint in a pruned or live candidate runtime.
Runtime-owned candidates derive their exact application path and reject source
substitution; only the reserved `protected_json_file` manifest entry accepts an
explicit mapped source in a complete manual comparison. That tooling-only
entry has no runtime caller and is deliberately outside the automatic startup
gate; setting it requires a separate manual `--check-pinned` comparison and
does not create runtime enforcement. Proceed only when the
command exits zero and emits
`preCutoverComplete: true`. The digest evaluation never rotates pins or runtime
trust state. A GitHub checkout, ordinary CI, raw file checksum, or comparison
against copied sample files cannot attest provider variables or live volume
contents. See [Protected configuration digests](CONFIGURATION.md#protected-configuration-digests)
for the complete source and failure contract.

The tracked normal start command enforces the same comparison through
`scripts/start-railway-service-with-integrity.mjs` after service volumes are
mounted and before the web/worker role launcher runs. Its conditional
`--precutover` mode evaluates the six runtime-owned entries and skips only when
none of those pins is configured. Do not move this to a
Railway pre-deploy command: pre-deploy containers receive variables but do not
mount service volumes, so they cannot attest volume-backed candidates. Native
PR previews run this wrapper before the sealed preview launcher. Automatic gate output
omits candidate and expected digests from service logs while preserving fixed
per-entry statuses, error codes, and aggregate counts.

Railway project setup is an operator-only remote configuration change:
1. Create/select a Railway project.
2. Connect this GitHub repository.
3. Confirm the approved target and [review the IaC plan](#typescript-infrastructure-as-code). Committing the file does not apply it.

Apply the operational approval gate below before changing project or repository linkage.

## Configuration

Final generation and recovery use the executing service's configured authority.
The shared policy defaults to legacy fine-tune selection and supports the
opt-in [GPT-6.1 Sol authority with its behavioral profile](CONFIGURATION.md#gpt-61-sol-authority-migration).
Use the linked configuration and rollback procedure for each web and worker
service independently. Verify the deployed revision and effective settings for
each role before drawing deployment conclusions. Merged support and synthetic
validation establish source behavior. Variable changes, restarts, and paid
evaluation each require their existing operational approval.

The [GPT-6.2 Sol primary reasoning rollout](CONFIGURATION.md#gpt-62-sol-primary-reasoning-rollout)
uses `TRINITY_PRIMARY_REASONING_MODEL` on each executing service and has an
independent rollback to GPT-6.1 Sol reasoning.

### Build identity and source references

`npm run build` writes `dist/build-identity.json` through its `postbuild` hook.
The normal role launcher reports `build.identity` once before starting the
application. It remeasures the fixed source/build-input inventory and emitted
workspace bytes against that receipt. `sourceDigest` is this application's
SHA-256 inventory digest, **not** Railway's uploaded snapshot or container-image
digest. `buildId` identifies the receipt's source, emitted bytes and references.
This is artifact observation, not a signed external attestation, dependency
integrity proof or the protected-configuration digest gate.

The source inventory includes code/build inputs under `vendor/`, including
checked-in `vendor/*/dist`, and `arcanos-ai-runtime/src`. It explicitly includes
`prisma/schema.prisma`, the reviewed IaC files and the standalone runtime's `package.json`,
`package-lock.json`, and `tsconfig.json`. Generated root/workspace `dist` output
is excluded from the source inventory and measured separately by the emitted
artifact inventory. The fixed inventories do not traverse runtime volumes;
`node_modules` and dotenv paths are excluded from the source inventory before
their contents are read.

`gitSha` requires a complete, byte-matching clean checkout (`verified_checkout`)
or a revalidated Git commit/tree proof (`verified_git_source`). The Docker build
declares `ARG RAILWAY_GIT_COMMIT_SHA` and, after pruning dependencies, fetches
that exact commit from the fixed public repository and compares the complete
measured source path set and blob bytes. It retains bounded Git objects in
`dist/git-source-proof.json`, included in the artifact digest, without `.git`.
The runtime independently rechecks those objects; an edited/rehashed receipt
alone cannot prove a commit. No runtime fetch or signing credential is needed.
See [production Git identity](PRODUCTION_GIT_PROVENANCE.md) for trust limits,
validation, and the outstanding Railway configuration audit.

`configuredGitSha` and `buildConfiguredGitSha` are platform references, never
proof by themselves. Their match reports `matches_build_reference` while source
status stays `unverified` without independent proof. Missing build metadata or
unavailable Git evidence stays unverified; malformed build references fail the
build. Missing runtime metadata cannot establish a build/runtime match. A
build/runtime reference disagreement or a reference conflicting with proven source
reports `mismatch`; changed source/emitted bytes also report `mismatch` and
withhold `gitSha`. Missing or malformed receipts warn as `unverified` without
preventing startup. No runtime configuration, credentials or per-file hashes
are logged. Native contained previews return before this observer is imported.

Compare the startup receipt with the exact deployment's build logs, source
snapshot digest and image digest. Without an independent mapping between those
artifacts and a Git commit, the deployed commit remains unknown. Historical
service configuration and recent-looking log fields do not establish that
mapping or a count of commits behind main. Existing canonical start and
protected-digest gates remain required; this observer does not replace them.

[Application IaC](../.railway/railway.ts) consumes [these settings](../.railway/settings.json).
- Builder: `DOCKERFILE` using `Dockerfile` (build environment V3)
- Build: `npm ci --include=dev --no-audit --no-fund && npm run build`
- Start: `node scripts/start-railway-service-with-integrity.mjs`
- Deploy activation path: `/readyz`
- Health check timeout: `300`
- SIGTERM-to-SIGKILL drain ceiling: `60` seconds
- Restart policy: `ON_FAILURE` (`restartPolicyMaxRetries=10`)

Launcher behavior:
- `node scripts/start-railway-service-with-integrity.mjs` is the canonical normal Railway start command. It completes the read-only configured-pin gate before invoking the role launcher.
- `node scripts/start-railway-service.mjs` remains the canonical role launcher behind that gate.
- Native PR environments use the configured `node scripts/start-railway-service-with-integrity.mjs --pr-preview-app-safe-v1` override. The wrapper evaluates configured runtime-owned pins in the parent service environment and only then forwards the versioned argument to the role launcher. The launcher accepts only the exact `Arcanos-pr-<positive integer>` or `pr-<six hexadecimal characters>-<positive integer>` environment names and validates Railway project, environment, service, deployment, source-commit, role, and public-domain identity before creating the credential-empty contained child and importing application code. The gate is read-only and digest-redacted, but this ordering does not strengthen the separate malicious-PR boundary; untrusted code still requires provider-level secret isolation.
- The native PR web role starts `dist/start-native-pr-preview.js` directly, without registering runtime loader hooks, and gives it a nine-name child-environment allowlist containing only the version marker, derived PR/commit identity, role, listener, production mode, disabled-worker flag, and UTC timezone. It imports the real dependency-injected generic jobs router with immutable synthetic fixtures, the central `src/shared/researchRequest.ts` validator and storage-component helper, the real Research abort-drain wrapper with its narrow request-abort runtime, the contained Backstage storyline helpers and production-shared saved-storyline excerpt and canon-summary page projectors, Backstage route/Trinity timeout policy, the production-shared Backstage review, compact-retry, output-capacity/presentation, output-admission, and Notion sync Phase-A contracts, the production-shared Notion snapshot-status reducer and protected-generation provenance/failure validators, the pure managed-auth/continuation/result cores, the pure protected-continuity failure resolver, the pure GPT client registry/provenance core, Trinity direct-answer normalizer, Backstage continuity-query core, GPT route timeout resolver, HRC cache policy, the exact GPT identifier middleware with its pure lane resolver and identifier validator, the config-free core used by the production MCP pre-parser, the exact system-state HTTP boundary and bounded JSON parser, the pure predictive/reactive self-heal approval policy, the canonical Backstage Booker OpenAPI JSON asset, a local sealed Gaming contract-fixture layer, and the pure fixed-output Tutor MCP preview fixture with canonical JSON schemas. It does not import the normal Research, Backstage, dispatch, MCP, status, self-heal, or self-improve route, the configured MCP wrapper, state manager, confirmation middleware, hub, provider, fetcher, database connection, memory subsystem, or external persistence/effects integration. Only fixed health/readiness, synthetic status/result/cancellation cases, exact `GET /contracts/backstage_booker.openapi.v1.json`, the exact `POST /research/contract`, `POST /backstage/storyline-contract`, `POST /backstage/generation-contract`, `POST /dispatch/gpt-identifier-contract`, `POST /mcp/body-cap-contract`, `POST /status/auth-before-parser-contract`, and `POST /self-heal/approval-contract` fixture selectors, fixed public Gaming canary/query payloads, the bounded production-recognized Gaming-source namespace, and the sealed Tutor MCP fixture at `POST /chatgpt/mcp` (with a fixed GET streaming denial) are reachable; external credential carriers, streams, and every unlisted route fail before parsing, while admitted fixture requests also reject content encodings before parsing. Research, storyline, generation, dispatch identifier, MCP, status auth, and self-heal approval selector requests contain only `{ "fixture": "<sealed-name>" }`. The saved-storyline selector executes the production-shared pure projector over 2,500 leading ECMAScript whitespace code points followed by 1,501 meaningful code points and proves a truncated 1,500-code-point excerpt. The summary-pagination selector executes the production-shared canon-summary projector over a server-owned 10,000-code-point mixed BMP/astral value and proves three exact pages, exact reconstruction, version fencing, scope and offset rejection, and distinct null versus empty pages. Both explicitly report `databaseBoundaryReached: false` and `sqlProjectionExecuted: false`; PostgreSQL 18 CI remains authoritative for the real SQL read. The fifteen generation selectors prove the shared Backstage route and model-stage budgets, HRC timeout-result cache isolation, full-review classification, token/style shaping and output normalization, the production-shared exactly-one compact-retry coordinator and strict final-output validator, output-capacity/presentation separation and hierarchy-preserving recovery, alternative-card classification plus fail-closed first-success admission, the 4,096-reader/4,096-writer sync capacity fence, strict 4,097 pre-effect rejection, and late-acquisition cleanup, partition-failure telemetry projection, continuity cursor-shape preflight, sampled/exhaustive and compact-retry policy prompts, prompt assembly, and public response projection, dedicated bearer parsing, stable and legacy ownership, managed-poll projection, bounded synthetic waiting, protected terminal materialization, and authenticated registry identity plus durable provenance through credential-free seams; no model provider or protected effect is reachable; the Notion-authority selector's only external capability is the pinned credential-free edge canary described below. The failure-telemetry selector parses a valid root-ID-alias configuration, invokes the semantic-digest-pinned production-shared failed-shard projector, proves exact composite identities, safe fallback, deterministic order, 512 unique failures in 55,314 bytes, and raw-identifier absence; it explicitly reports that neither a worker nor logger sink ran. The authority-readiness selector advances sealed virtual time from boot through 5-second process readiness, a still-running synchronization at Railway's logical 300-second activation boundary, and `current_complete` activation at 360.001 seconds. It invokes the production-shared snapshot-status reducer and protected provenance/failure validators to prove `BACKSTAGE_NOTION_INDEX_UNAVAILABLE` remains authoritative before activation, `last_known_good` is not official for protected generation, and a later request becomes admissible without a restart; it explicitly reports that no real timer, worker, queue, database, embedding, provider, Notion API, network, or protected-effect boundary ran. The established compact-retry selector also silently executes the production-output assertion, the established production-output and Notion-authority selectors silently execute the output-admission and Notion Phase-A assertions respectively, and the existing review-completion selector silently executes the compact-retry, managed-async, protected-failure-no-fallback, and GPT-client-identity assertions without changing its response, preserving coverage when the trusted lifecycle verifier predates any detailed selector. The managed and identity selectors use server-owned synthetic credentials and injected in-memory dependencies. The protected-failure-no-fallback selector invokes the production-shared continuity failure resolver for protected, quarantined, combined, and unprotected-control cases, proves zero process-fallback reads for every protected or quarantined case and exactly one for the control, then reuses the protected failure-envelope, queued-result protection, and async-result projection cores to prove both `generateBooking` actions remain failed with null results and no draft-like material; it explicitly reports provider, HRC, database, repository, queue, worker, network, and protected-effect boundaries false. The identity selector exercises the shared strict bearer parser, immutable registration resolution, bounded telemetry projection, server-owned provenance merge, and strict absent/valid/invalid parser; it proves credential rotation keeps the stable identity, caller claims cannot replace provenance, unknown clients fail closed, and sensitive values are absent. Neither selector invokes the normal authenticated route, PostgreSQL, an active worker, a provider, or Notion. The six self-heal approval selectors execute the shared semantic-digest-pinned policy for denied outcomes, coherent and incoherent completion, disabled legacy authorization, manual-controller independence, and production debug denial without importing or starting the normal loop or reaching any protected effect. Gaming inputs are fixed closed-schema payloads, and Gaming-source post-auth simulations use only fixed `x-native-preview-fixture` values plus a canonical `.invalid` URL; none carries credentials or a live URL. Ten server-owned Research fixtures exercise exact and over-limit non-BMP topic, URL count, URL item, and aggregate boundaries in JavaScript `String.length` units, a one-read normalized URL descriptor snapshot isolated from later source mutation, and the deterministic ASCII storage component capped at 97 UTF-8 bytes. The eleventh `workflow-cancellation-drain` fixture executes one real wrapper-owned timeout and three deterministic parent-abort scenarios across synthetic DNS, fetch, model, and persistence seams. It observes one active operation at abort, verifies that operation reaches zero before outward settlement, proves later seams never start and the same signal/deadline reaches every admitted seam, and detects post-settlement mutation. The live probe also rejects a response before the bounded 300 ms aggregate drain-proof window. Parent abort is disconnect-equivalent component evidence, not a literal TCP-disconnect test. The descriptor probe is constructed inside the server-owned fixture and does not claim that caller JSON can carry accessors or property descriptors. The storyline `lifecycle-exact` fixture calls the real validator, response selector, and repository transaction helper through a fresh per-request in-memory query adapter; two mutations prove the exact 16,384-byte beat boundary, 100-beat retention, fresh-read response, chronological newest-25 selection, and accepted-beat inclusion. The `payload-over` fixture proves a 16,385-byte beat is rejected before the repository helper. The MCP `effective-limits` fixture executes six server-owned, chunked, no-`Content-Length` JSON streams against the production parser core: exact and one byte over the hard 1 MiB maximum, a downward 512 KiB MCP setting, and a stricter 256 KiB global JSON setting. Exact bodies reach the synthetic downstream sentinel once; over-limit bodies return the fixed 413 `MCP_REQUEST_TOO_LARGE` response with `no-store`/`no-cache` headers and never reach that sentinel. The dispatch identifier selectors invoke the exact production middleware with server-owned 40,000-code-unit action metadata: 256 code units continue exactly once into a no-effect sentinel, while 257 code units return the intact bounded `400 BAD_REQUEST` envelope with zero downstream calls, no truncation, and no attacker-controlled reflection. The status auth selector executes the exact production system-state boundary and 64 KiB parser over six server-owned streamed bodies: unavailable, missing, invalid, and read-only-scope cases consume zero body bytes; an internal synthetic `mcp:invoke` operator admits exactly 65,536 bytes once and rejects 65,537 bytes with 413 before the no-effect sentinel. The contract GET emits no synthetic fixture marker; the live verifier compares it to the bounded JSON blob read from the revalidated exact commit and requires the exact-head numeric 1.x.y version plus the managed bearer/result contract while the passive worker returns 404. The queue-wait and managed-async proof headers admit only the reviewed v1/v2 transition values; missing or unknown values fail closed. These are component E2Es: the contract GET uses a contained handler rather than the normal introspection router; the storyline surface does not reach PostgreSQL or prove SQL-engine locking or atomicity, for which the PostgreSQL 18 CI suite remains authoritative; the summary selector does not invoke the normal protected GET or bearer authentication; the compact-retry, production-output, output-admission, and Notion Phase-A surfaces do not invoke the canonical route, a real model provider, HRC, RAG, or persistence; the managed-async, protected-failure-no-fallback, and GPT-client-identity surfaces do not invoke the normal authenticated route, a live external bearer, PostgreSQL, an active worker, a provider, or Notion; the failure-telemetry surface does not execute the worker loop, structured logger sink, Railway log transport, PostgreSQL, or Notion; the MCP surface is not a literal oversized public upload and does not prove normal `/mcp` composition, authentication, compression, or slow-upload behavior; the dispatch surface does not prove normal `/dispatch` composition, authentication, a real admission/quota store, or provider work; and the status surface does not invoke the normal `/status` route, a live Railway bearer, confirmation, the state manager, or filesystem persistence. Focused assembled-app tests remain authoritative for those properties. No caller fixture supplies credentials, providers, memory, confirmation, or protected effects. The status fixture uses only a frozen server-owned synthetic credential internally and never mutates `process.env` or returns that value. Successful Research validation is reported only as eligible for confirmation; confirmation is never attempted and no effects boundary is crossed. The import graph is build-gated against database connections, unreviewed database modules, provider, worker, metrics, confirmation, broad route registry, and other production side-effect modules. Its fail-closed syntax gate also rejects ambient capability aliases, dynamic/rest namespace access, listener aliases, unreviewed external bindings, mutable `process` state (including scalar-member writes) and whole-object escapes, unreviewed process effects, sensitive-helper extraction/export/reassignment, pre-validation local runtime import/re-export edges, and launcher declaration or spawn-spec drift. Whole-process-object calls are tied to unique declarations, containing functions, exact counts, and full-call AST digests; direct mutable-object receiver calls are conservative, the child `Object.keys` receiver is identity-constrained, the launcher-relative repository root is immutable, and the normal-runtime environment spread plus critical resolver/environment/listener/output helpers remain digest-pinned reviewed exceptions. The complete launcher and contained-child entry files, the central Research helper, the exact request-abort runtime and Research drain wrapper, the exact storyline shared/repository and saved-storyline/summary projection seams, the Backstage action/Trinity timeout policy, Backstage review, compact-output, output-budget, and Notion-sync Phase-A contracts plus their static constants, pure managed-auth/continuation/result cores and queued-result protection, the pure protected-continuity failure resolver, the pure GPT client registry/provenance core, Trinity direct-answer normalizer and instruction helper, Backstage continuity-query core, the partition-failure telemetry projector, GPT route timeout resolver, HRC cache policy, pure public Gaming dispatcher/canary/fixture seam, pure self-heal approval policy, exact dispatch GPT identifier middleware and its lane/identifier dependencies, config-free production MCP pre-parser core, and exact status HTTP boundary/auth/parser seam are additionally pinned by comment/format-normalized semantic digests: any semantic edit anywhere in those reviewed files requires a digest and focused-test update, while comment-only and format-only edits do not. A tracked checker-only resolver targets the reviewed request-abort source without requiring ignored `dist` output. The gate pins the public package export and build path, then a content-pinned post-alias check verifies the emitted preview imports and bindings resolve to `packages/arcanos-runtime/dist/requestAbort.js` and its comment-normalized semantic digest matches the reviewed compiled runtime. The Research and partition-telemetry helpers admit only their exact `createHash` bindings, and Research additionally admits one pure `Reflect.ownKeys(descriptors)` read.
- Every successful Backstage generation selector executes the semantic-digest-pinned pure CLEAR composer used by production, assembles its server-owned authority/CLEAR ordering through the Trinity direct-answer message helper, and forces one synthetic length-exhaustion retry. Both attempts must contain exactly one fixed CLEAR marker/version and all five dimensions, reuse the same composed system policy, and keep caller and untrusted override sentinels outside that policy. Successful responses carry `x-arcanos-preview-backstage-clear-policy-version`; the PR-head verifier requires the fixed value while response bodies remain unchanged for the trusted base-pinned lifecycle verifier. This is contained construction, placement, and retry-reuse evidence, not canonical-route, live-provider, model-compliance, or booking-quality proof.
- The existing `route-budget-provider-delay` selector also executes the production-shared heavy-wait selector, queued Backstage execution budget, and dependency-injected polling engine before its real 13,250 ms delay. The allowlist and semantic digests pin `src/shared/gpt/gptAsyncWaitPolicy.ts`, `src/shared/backstage/backstageExecutionBudget.ts`, and `src/services/queuedJobCompletionPolling.ts`; the database-backed queued-completion wrapper remains excluded. With virtual time the selector proves the protected 30,000 ms window, 250 ms default interval, 121-read derived bound, 50 ms minimum interval, and 601-read hard cap; one reused running job completes on its second read after one interval, while an always-running generic job remains pending at the generic 500 ms deadline. A successful response carries `x-arcanos-preview-backstage-queue-wait-policy-version`; its body remains compatible with the trusted base-pinned verifier, and the exact-head verifier requires the marker and reports `queueWaitPolicyVerified: true`. This is component evidence only: no literal 30-second delay, repository, database, queue integration, worker claim, canonical route, or HTTP 202 mapping runs.
- The same `route-budget-provider-delay` request executes the semantic-digest-pinned `src/shared/gpt/trinityReasoningPolicy.ts` core that the outbound Trinity structured-reasoning stage consumes. Server-owned cases prove exact and dated GPT-5 maps disabled reasoning to `minimal`, GPT-5.1 and GPT-5.6 Terra preserve `none`, non-disabled effort passes through, direct-answer disabled-effort support remains model-family specific, and strict output-token configuration defaults or clamps to 16–8,000. A successful response carries `x-arcanos-preview-trinity-reasoning-policy-version`; its body stays compatible with the trusted base-pinned verifier, and the exact-head verifier requires the marker and reports `trinityReasoningPolicyVerified: true`. This is credential-free served production-core evidence only: it does not invoke `runReasoningStage`, the normal route, OpenAI, a provider, a live model, database, queue, memory, or worker execution, and it cannot attest runtime model identity or provider acceptance.
- The same route-budget selector also executes the pinned production GPT-6 capability and reasoning policy over fixed Luna/Sol models and snapshots. It checks `none`/`minimal` migration, supported effort preservation, unknown model containment, Responses/chat token parameter declarations, bounded output caps, and policy rejection of API-only `max` unsupported by the pinned SDK. A passing fixture adds `x-arcanos-preview-gpt6-reasoning-policy-version: gpt6-reasoning-policy/v1`; the PR-head verifier requires this exact value and reports `gpt6ReasoningPolicyVerified: true`. A policy failure returns a bounded error without the generation success body or policy proof headers. The trusted main verifier remains compatible with the existing response body and marker. This is served pure-policy evidence. Lane selectors, adapter serialization, fallback propagation, normal Trinity orchestration, and live model acceptance retain their separate test and operational evidence boundaries.
- The Backstage `phase-one-universe-binding` selector routes independent mutations through two universe-aware in-memory adapters and uses the pure confirmation-envelope builder shared with the production gate to prove that changing only `universeId` changes the fingerprint input. It does not issue or verify a confirmation token, connect to PostgreSQL, claim durable persistence, or cross an effects boundary.
- The Backstage `continuity-query-contract` selector executes the production-shared cursor-shape preflight, sampled/exhaustive and compact-retry policy prompts, prompt assembly, and exact-page public response projection over server-owned sealed input. The additive `continuity-subtree-contract` selector executes the same production-shared prompt/response core over sealed relevant, first-page, and final-page subtree projections. It proves subtree-only scope/page fields stay coupled, coverage totals and source paths remain bounded, incomplete subtree coverage fails closed, and the continuation request passes only shape/mode preflight. A paired worker request proves that the passive worker denies the generation-contract path with the contained 404. This is component evidence only: it does not invoke the canonical authenticated route, select or diversify live chunks, resolve hierarchy or execute recursive SQL, sign or verify a cursor MAC, read live PostgreSQL or Notion data, or call OpenAI or any other model provider.
- The Gaming fixtures intentionally do not import the exact production route handlers: that graph reaches configured authentication, source repositories, jobs, providers/fetching, and persistence capabilities excluded by the containment gate. The canary instead executes the semantic-digest-pinned pure production dispatcher, bundled-fixture validator/grounding runner, and response guard, so its `passed` checks represent work actually performed while network/provider stages remain `skipped`. Contract-faithful synthetic responses cover guide/build/meta queries, closed validation, operational guarding, and exact source-route unauthorized, unsafe, outage, idempotency, and queued/running/completed lifecycle semantics. A missing preview selector returns the production-shaped 401 before JSON parsing, including for malformed and over-limit bodies. The fixed `x-native-preview-fixture` selector is a noncredential simulation of post-auth behavior, not bearer-auth evidence, and each validation selector requires its exact server-owned invalid body. Every newly enabled Gaming response carries `X-Arcanos-Preview-Fixture: sealed-synthetic`; source responses also carry `Pragma: no-cache`. The strict canary body stays identical to the public schema and production guard, which allow no preview-only field, so the response header is its machine-readable provenance. These fixtures do not invoke a provider, fetch, database, queue, worker, repository, or persistence mutation.
- The native PR worker role remains the passive health-only server. Each exact worker `/readyz` read runs a sealed, capability-free self-check through the launcher's production readiness reducer before it returns 200. The check proves two-slot admission, budget-pause 503 plus `retryAt`, stale-sequence rejection, recovery, dependency-failure priority, and shutdown/late-output rejection; successful responses carry `x-arcanos-preview-worker-budget-readiness-version: worker-budget-readiness/v1`, which the exact-head verifier requires and reports as `workerBudgetReadinessVerified`. It does not import or start the job runner and explicitly does not prove PostgreSQL ledger atomicity, advisory locking, provider dispatch, or active queue claiming; PostgreSQL 18 CI remains authoritative for those behaviors. The historical `--pr-preview-safe` flag remains available as an explicit passive fallback for both roles.
- Successful web `/readyz` requests also execute a sealed DAG metrics retention fixture over the same pure recorder core used by the production metrics adapter. The fixture checks retained scalar state before snapshots at two workload checkpoints, latest values including zero, counter/gauge and synthetic health-sink compatibility, detached snapshots, and independent recorder instances. Only a passing fixture emits `x-arcanos-preview-dag-metrics-version: dag-metrics-retention/v1`; failure returns 503 without that marker. The exact-head verifier requires the marker on initial and final web readiness and reports `dagMetricsRetentionVerified: true`, without adding readiness requests or changing the existing response body. This proves the deployed compiled retention core with a synthetic sink. It does not run the normal task runner, logger, database, provider, queue, or active worker, or establish total process memory bounds. The worker-path regression and compiled-runtime artifact fixture provide separate evidence for the production adapter and job execution wiring.
- Web readiness also executes fixed synthetic final-output integrity assertions
  through the production-shared structured-output validator, honesty controls,
  and direct-answer normalizer. The additive
  `shared-final-output-integrity/v1` proof and bounded report identify the PR
  and source commit. They cover byte-preserving valid JSON and reusable-code
  comments, rejected JSON/schema violations, structural `verified: false`,
  guarded `verified: true`, unsupported verification/deployment/backend-write/
  npm-execution claims, and ordinary prose/list behavior. A failed assertion
  returns 503 before any readiness success proof is emitted. Existing readiness
  bodies, routes, proof versions, credential isolation, passive-worker behavior,
  and the 173-request ceiling are unchanged. Run the PR-head verifier against
  the same attested hosts as supplemental evidence when the trusted-main
  verifier predates this additive proof. The full native verifier requires it;
  older frozen Gaming-only images do not claim this proof, while any offered
  final-output proof is still validated. This proves served shared components;
  the real Trinity stages, provider extraction, caller handling and authorization
  remain separate local application-integration evidence. It does not establish
  live-provider or active-worker acceptance.
- Native application readiness reports `trustScope: trusted-pr-accidental-effects`, `protectsMaliciousPr: false`, and `requiresPlatformSecretIsolationForUntrustedCode: true`. Repository code cannot prevent a malicious PR from reading an inherited parent environment or removing its own guard. Do not enable native application previews for forks or untrusted contributors unless Railway prevents production/provider/database/Redis credentials and data from reaching the PR container before code starts.
- `npm run railway:probe:native-pr -- --pr-number <N> --commit-sha <SHA> --web-base-url https://<confirmed-web-pr-host> --worker-base-url https://<confirmed-worker-pr-host>` performs a no-network dry run. It fails unless the canonical Arcanos `origin`, local HEAD, and an entirely clean tracked/untracked worktree match the supplied commit evidence. Add both `--execute --allow-network` only after independently confirming those two hosts. The exact-PR-head live runner makes a source-derived, bounded set of sequential, credential-free, no-redirect requests; its dry-run report gives the authoritative request total. The original Tutor addition contributed 19 sealed transport and denial cases to the earlier 138-request matrix. The 138-request baseline includes the earlier 137-request matrix and the authority-readiness selector. The contract response is deep-compared with bounded JSON read from the revalidated exact commit and independently checked for OpenAPI 3.1.0, the exact-head numeric 1.x.y version, the exact five paths, managed result operation, UUID parameter, 30-second wait bounds/default, bearer security, and absence of legacy token/result/stream fields. The queue-wait and managed-async proof headers admit only the reviewed v1/v2 transition values; missing or unknown values fail closed. The original matrix retains 69 core requests, seven public Gaming requests, 28 Gaming-source requests (eight true unauthenticated checks, including auth-first `OPTIONS` and encoded-status cases, and 20 explicitly labeled `simulatedAuth` fixtures), two worker-role Gaming denials, six sealed self-heal approval cases, one worker-role approval-contract denial, fifteen sealed Backstage generation cases (including the managed-async, protected-failure-no-fallback, and GPT-client-identity cases as the twenty-second, twenty-third, and twenty-fourth `simulatedAuth` requests), one worker-role generation-contract denial, one saved-storyline projection case, one canon-summary pagination case, two sealed dispatch GPT identifier cases, one worker-role dispatch selector denial, one sealed status auth-before-parser case (the twenty-first `simulatedAuth` request), and one worker-role status selector denial. The saved projection trims 2,500 leading ECMAScript whitespace code points before returning exactly 1,500 of 1,501 meaningful code points. The pagination case proves exact 4,000/4,000/2,000 Unicode-code-point pages across BMP/astral boundaries, exact reconstruction, version fencing, scope and offset rejection, and null-versus-empty preservation. Both explicitly report that neither SQL nor a database boundary ran. The route-budget case runs a 13,250 ms synthetic provider seam under the production-shared Trinity run options and 40-second provider/60-second route policy, and the runner independently requires at least 13,000 ms of wall-clock response time; its sealed 20-second request timeout is exposed as `effectivePerCaseMaxRequestTimeoutMs` separately from the caller default. The HRC case proves a classified timed-out fallback is not cached before one retry succeeds and the next read is cached. The review-completion case exercises the production-shared full-review classifier, Trinity list normalizer, 1,600-token/style policy, and Booker output contract against fixed named-event and narrow-event scopes, mixed and state-field directives, balanced and unmatched quotes, astral-letter apostrophes, quoted contractions, Markdown markers, inline/collapsed honesty caveats, and spaced/single initials. It also silently executes the compact-retry, managed-async, protected-failure-no-fallback, and GPT-client-identity assertions without changing its response so an older trusted lifecycle verifier still covers all listed deployed PR-head seams. The detailed compact-retry case derives the exact contract and recovery instruction from a sealed prompt, runs the production-shared one-retry coordinator and strict final validator, and proves valid, malformed, under-count, over-count, word-overflow, second-length, and non-length behavior with no third call. The production-output case executes the semantic-digest-pinned compact parser plus the production-shared capacity, presentation, and recovery resolvers over HRC-exact, Notion-authoritative at-most, and complete-card nested-component scenarios. It proves a 6,000-token structured capacity can retain compact exact/maximum presentation, while complete-card component counts retain structured hierarchy and structured recovery. The established compact-retry request executes this proof fail-closed without changing its legacy body; the dedicated selector and versioned header provide inspectable exact-head evidence. The output-admission case replays eight alternative-card container, lexical-quantity, delimiter, compact-list, and supersession classifications, then runs the production-shared final gate over valid and malformed first-success results. It proves every synthetic provider call stops after one attempt, malformed output is rejected cause-free without exposure, and no length retry is started. The Notion Phase-A case executes semantic-digest-pinned production cores for the 4,096-reader/4,096-writer fence, 2,307/4,096 acceptance, strict 4,097 pre-effect rejection, a readable 2,117-chunk unchanged disposition, and exact late-acquisition lease cleanup after cancellation. It uses only injected deferred promises and reports that no database, Notion API, embedding, provider, or worker boundary ran. The established production-output and Notion-authority selectors execute these new assertions fail-closed without changing their legacy bodies. The authority-readiness case advances only sealed virtual time: process readiness becomes true at 5 seconds inside a 30-second startup budget, remains true while synchronization is still pending at the logical 300-second Railway window, and stays on the same process instance when activation reaches `current_complete` at 360.001 seconds. It runs the production-shared snapshot-status reducer and protected provenance/failure validators, proves protected generation returns `BACKSTAGE_NOTION_INDEX_UNAVAILABLE` before activation and rejects `last_known_good` as official, then admits a later protected request without restart. It explicitly reports no real timer, worker, queue, database, embedding, provider, Notion API, network, or protected-effect boundary. The managed-async case executes production-shared bearer parsing, stable principal and legacy cutover identity, exact owned-job filtering, managed poll projection, virtual-time pending-to-completed polling, terminal state projection, and AES-GCM result materialization through injected in-memory dependencies; its versioned proof header and response scan reject returned credentials, capabilities, key material, ciphertext, and stream links. The protected-failure-no-fallback case invokes the production-shared continuity failure resolver and proves zero process-fallback reads for protected, quarantined, and combined failures versus exactly one for an unprotected control. It reuses the protected failure-envelope, queued-result protection, and managed result projection cores to prove `generateBooking` and `generateBookingWithHRC` remain failed with null results and no draft-like material, requires an additive exact-head proof header, and reports every provider, HRC, database, repository, queue, worker, network, and protected-effect boundary false. The GPT-client-identity case executes the production-shared strict bearer parser, immutable registry lookup, authenticated identity resolution, bounded telemetry projection, server-owned queued-job provenance merge, and strict provenance parser; its versioned proof header and response scan reject returned credentials and untrusted model claims. The failure-telemetry case proves the exact production-shared pure projection over root-ID alias, duplicate-key, fallback-reason, deterministic-order, and maximum-512 inputs; it never runs a worker or logger sink. The two continuity cases execute the production-shared cursor-shape preflight, sampled/exhaustive and compact-retry policy prompts, prompt assembly, and exact-page/subtree public response projections over sealed input. All fifteen generation cases remain credential-free and do not call a model provider or cross a protected effect; only the Notion-authority case performs the fixed Notion edge canary below. The unauthenticated set includes malformed and 16,385-byte bodies to prove auth-before-parser behavior. After the selector, the source fixtures mirror the production 16 KiB limit, closed 413/415 parser errors, and one-decode status-path containment. The runner verifies correlation, security, `no-store`, source, dispatch, and status `no-cache`, bounded-body, and synthetic-provenance headers. It reports served-public-identity and effect-free component evidence; it does not assert Railway control-plane ownership or a live bearer credential, normal Backstage or `/status` composition, confirmation, filesystem mutation, PostgreSQL, provider, storage, queue, admission/quota-store behavior, structured logger transport, normal self-heal loop, actuator, or worker execution.
- The full sealed preview gives `gaming-query-guide` up to 10 seconds by
  default for its sequential synthetic checks. An explicit
  `--request-timeout-ms` still applies to the guide. The other Gaming cases
  and the scoped and stacked runs keep their five-second default. Each
  request remains bounded by the time left in the run (60 seconds by default).
  This changes no production request or provider budget.
- The heartbeat ingress fixture at `POST /heartbeat/ingress-contract` accepts only
  `{ "fixture": "auth-parser-quota" }`. It invokes the exact production
  `createHeartbeatHttpBoundary` over server-owned request streams and a frozen
  synthetic operator configuration. It proves authentication and scope denial
  before body reads, the 4,096-byte JSON ceiling, media/encoding rejection,
  principal quota enforcement, and idempotent application/leaf composition.
  Only completed assertions emit
  `x-arcanos-preview-heartbeat-ingress-version: heartbeat-http-boundary/v1`.
  Caller credentials remain denied, and the passive worker exposes no fixture.
  This is served ingress component evidence; it does not mount the normal
  `/heartbeat` route, run confirmation, write files, or exercise the structured
  logger. The compiled-app command `npm run test:heartbeat:app:e2e` separately
  proves those route properties through real loopback HTTP with synthetic data
  and outbound connections blocked. The preview import gate pins the exact
  heartbeat boundary semantics while continuing to exclude the route,
  confirmation middleware, and logging sink.
- The sealed Gaming guide request also executes the production-shared source
  admission and redirect-decision core over fixed in-memory hops. The PR-head
  verifier requires `x-arcanos-preview-gaming-source-acquisition-version:
  gaming-source-acquisition/v1` and reports `gamingSourceAcquisitionVerified`.
  A failed assertion returns `PREVIEW_GAMING_SOURCE_ACQUISITION_CONTRACT_INVALID`
  with no Gaming proof headers or success body. Exact selectors, approved
  redirects, rejected destinations, loops, and hop limits are checked without
  importing the live acquisition graph. The hybrid fixture checks acquired
  canonical article policy despite a shortened public citation. See
  [Gaming source acquisition](GAMING_SOURCE_ACQUISITION.md) for proof limits.
- The sealed Gaming guide request executes the semantic-digest-pinned CLEAR
  source, evidence, assessment-policy, and final-text binding cores with fixed
  synthetic documents, timestamps, and audit findings. It checks explicit patch
  baselines without granting currentness, region applicability, wrong-game and
  insufficient-evidence rejection, strict audit parsing, unavailable audits,
  mandatory blocking findings despite high scores, and invalidation after an
  approved answer changes. The exact-head verifier requires
  `x-arcanos-preview-gaming-clear-version: gaming-clear/v1` and reports
  `gamingClearVerified`. Any CLEAR assertion failure returns
  `PREVIEW_GAMING_CLEAR_CONTRACT_INVALID` with no Gaming success markers or
  success body. The existing response body and request matrix remain compatible
  with the trusted verifier. This proves served decision components, not live
  model judgment, the audit adapter's call budget, normal service wiring,
  authentication, consent, acquisition, SQL, queues, or active workers. The
  [public HTTP fixture](../tests/gaming-archive-provider-http.integration.test.ts),
  [pipeline tests](../tests/gaming-clear-pipeline.test.ts), and
  [audit tests](../tests/gaming-clear-answer-audit.test.ts) separately exercise
  the real orchestration and adapter boundaries using mocked external calls.
- The sealed Gaming guide request also executes the production hybrid schemas,
  reviewed source-policy and freshness cores, and the pure retry-admission,
  artifact-retention, and approved-refetch decisions used by the normal services.
  Fixed synthetic cases prove that seasonal balance questions still require a
  current patch, malformed platform/region lists cannot widen applicability, and
  excluded weaker sources contribute no other mechanic claims. They also check
  same-operation retry admission without another discovery round, the exact
  12,000,000-character retention boundary and one-character overflow, removal of
  overflow storage handles, and rejection of changed refetches or refetches that
  become filtered or truncated despite unchanged content hashes. The exact-head verifier
  requires `x-arcanos-preview-gaming-hybrid-knowledge-version: gaming-hybrid-knowledge/v1`
  and reports `gamingHybridKnowledgeVerified`. The existing guide response body
  and 138-request matrix remain compatible with the trusted verifier. A hybrid
  assertion failure returns the fixed `PREVIEW_GAMING_HYBRID_KNOWLEDGE_CONTRACT_INVALID`
  error without any Gaming success marker or success body.
  This is served component evidence: the fixture uses synthetic rule entries,
  timestamps, and precomputed hashes. It does not execute normal hybrid routes,
  authentication or consent enforcement, payload hashing, concurrent promise
  reuse, workflow-cache accounting, document acquisition, ingestion, SQL, queues,
  providers, logging sinks, or active workers. Separate mocked
  [workflow tests](../tests/gaming-hybrid-workflow.test.ts),
  [lifecycle integration tests](../tests/gaming-hybrid-lifecycle.integration.test.ts),
  and [ingestion tests](../tests/gaming-source-ingestion.test.ts) cover service
  composition. The guarded
  [PostgreSQL 18 suite](../tests/integration/gaming-durable-rag.pg18.integration.test.ts)
  supplies separate real storage, search, and revision evidence; a skipped
  database run does not establish those properties.
- The same sealed guide request proves six request/source context regressions:
  an ordinary Samurai request without an edition, source-attributed edition
  text, negated named expansions, equipment versus online maintenance,
  acquired `available only in` DLC restrictions, and closed platform aliases.
  The exact-head verifier requires
  `x-arcanos-preview-gaming-edition-context-version: gaming-edition-context-regressions/v1`
  and reports the named cases under scope
  `pure-request-source-identity-applicability`. Every assertion must pass before
  any Gaming success marker is emitted; the existing response body stays
  compatible with the trusted lifecycle verifier. These synthetic fixtures
  execute the deployed production identity, CLEAR evidence, freshness and
  applicability cores. They do not prove acquisition, model generation,
  persistence or cumulative workflow budgets. The separate
  [served Samurai workflow integration](../tests/gaming-samurai-guide-workflow.integration.test.ts)
  exercises authenticated query-to-candidates-to-Trinity composition with
  publisher, generation, semantic-audit and persistence substitutes; the
  [platform alias tests](../tests/gaming-platform-aliases.test.ts) cover shared
  workflow budgets and strict raw-payload idempotency.
  Opted-in PR CI also runs the PR-head verifier after the trusted
  `Railway PR Preview E2E` status succeeds for the same commit. Its separate job
  rejects PR identity or opt-in drift, checks out the exact head without
  persisted Git credentials, and executes the bounded verifier with an empty
  environment except the runtime path and locale. It has no Railway credential
  and uploads the executed JSON evidence as a workflow artifact. This provides
  supplemental assertions when the trusted lifecycle verifier predates a new
  proof; Railway ownership remains the trusted controller's responsibility.
- The sealed Gaming guide request also executes the production progression,
  retrieval, game-identity, and recovery policies over fixed synthetic cases.
  It distinguishes an unknown progress point from a named gameplay target,
  preserves polite and negative-clause task anchors, selects checkpoint-specific
  evidence, keeps editions distinct, and distinguishes generation timeouts with
  and without selected evidence. The exact-head verifier requires
  `x-arcanos-preview-gaming-progress-recovery-version: gaming-progress-recovery/v1`
  and reports `gamingProgressRecoveryVerified`. Failed assertions withhold all
  Gaming success markers and return the fixed guide-contract error. The existing
  response body and 138-request matrix remain compatible with the trusted
  verifier. This is served component evidence with synthetic inputs; it does not
  run normal routes, stored-source resolution or ingestion, SQL, a live provider,
  cache, or an active worker.
- The same sealed Gaming guide request also executes the production-shared
  player-context validators, request/context lexical policy, stored evidence
  selector/formatter, adaptive prompt policy, grounded composer, and compact
  intake policy against server-owned synthetic adventure, boss/action, and
  ship-systems cases. The additive header is
  `x-arcanos-preview-gaming-guide-assistance-version: gaming-guide-assistance/v1`;
  the exact-head verifier requires it and reports `gamingGuideAssistanceVerified`.
  It checks optional-field propagation between pure validation seams, nested
  alias precedence, context origins/conflicts, depth/spoiler normalization,
  checkpoint-dependent evidence, specific boss/item focus, sanitized and budgeted
  headings, consistent source/revision/record provenance, compact intake scope
  and 500-token allocation, Markdown preservation, and fallback exclusion.
  A failed assertion withholds all Gaming proof headers and the success body.
  The request/body and 138-request plan stay compatible with the trusted base
  verifier; the reviewed PR-head verifier supplies the new explicit assertion.
  The normal BackendQueryAgent, configured retrieval wrapper, Trinity stages,
  provider adapter, logger, SQL, network acquisition, cache, and worker remain
  outside this contained fixture. Separate mocked public-path E2E tests exercise
  actual mapping and Trinity/provider orchestration; guarded PostgreSQL CI
  supplies real storage/search evidence. Neither proves live-model compliance.
- The same sealed Gaming guide request also executes the production
  durable-document chunker and pure stored-evidence selection/formatting core
  over a server-owned synthetic guide of approximately 590,000 characters and
  a bounded synthetic candidate pool. The exact-head verifier requires
  `x-arcanos-preview-gaming-durable-rag-version: gaming-durable-rag/v1` and
  reports `gamingDurableRagVerified`. The proof checks deterministic bounded
  chunks, late-document evidence selection, revision identity, explicit
  500-chunk partial coverage, Unicode boundaries, candidate selection and
  overlap diversification, context/citation bounds, and retained internal
  provenance. It also exercises the complete existing 8,000-character
  structured-build evidence bound and the independent Archive character/byte
  limits. The configured retrieval wrapper stays outside the contained graph;
  the normal service passes its runtime limits to the same pure selection core.
  The chunker retains its bounded event-loop yields through the file-specific
  `setImmediate` import from `node:timers/promises`.
  Any assertion failure withholds all Gaming success markers and the success
  body. The unchanged guide response and 138-request matrix remain compatible
  with the trusted default-branch verifier; the supplemental exact-head verifier
  requires the additive marker. Candidate records and lexical ranks are
  synthetic. This proves served production-core components, not PostgreSQL
  full-text candidate generation/ranking, SQL persistence or supersession,
  configured stored retrieval, repository/ingestion composition, active queue
  or worker behavior, Archive/HTTP/DNS acquisition, provider calls, or logger
  execution.
  The separate `tests/integration/gaming-durable-rag.pg18.integration.test.ts`
  suite runs through `npm run test:postgres-fencing` against CI's guarded
  disposable PostgreSQL 18 database and a unique schema. A passing exact-head
  run supplies real repository/full-text matching and ranking evidence for
  deep-document retrieval, unchanged revisions, supersession, historical
  reactivation, and active-source/game filtering. It does not use a Railway
  database, production schema, worker, or provider.
- The same sealed Gaming guide request executes the pure prompt assembly and
  grounded-guide response composition used by production, with fixed synthetic
  evidence, prompt resources, and backend answers. The exact-head verifier
  requires `x-arcanos-preview-gaming-guide-response-version:
  gaming-guide-response/v1` and reports `gamingGuideResponseVerified`. The
  fixture checks answer-first guidance, proportional uncertainty, spoiler and
  title preservation, untrusted evidence boundaries, mode/fallback selection,
  whitespace trimming, internal formatting/citations, and envelope metadata.
  All Gaming success markers are withheld if any proof fails; the successful
  response body and the 138-request plan stay compatible with the trusted
  default-branch verifier. The normal wrappers use the same semantic-digest-pinned
  pure cores, while configured prompt loading and the provider/database graph
  remain outside the preview. This is served component evidence, not live model
  compliance or the normal Gaming pipeline, citation-normalization, public
  size-limit fallback, or worker execution. Separate mocked public-query tests
  cover padded 4,096-code-point acceptance and 4,097-code-point fallback.
- The sealed Gaming guide response also executes the production-shared document
  projection and ingestion policies after resolving synthetic Archive metadata
  and OCR through the existing resolver core. The fixture proves instruction
  removal, Unicode-expansion truncation, independent document/build quality,
  metadata-based game detection, generic page identity, and a matching excerpt
  near the end of a guide beyond 24,000 characters. Search metadata cannot push
  the retained guide tail beyond the 100,000-character search-text cap. The
  additive `x-arcanos-preview-gaming-document-ingestion-version:
  gaming-document-ingestion/v1` header is required by the exact-head verifier,
  which reports `gamingDocumentIngestionVerified`. Failure returns a fixed 500
  without any Gaming success marker. This proves deployed shared components,
  not the normal resolver wrapper, URL sanitization, DNS/HTTP extraction,
  ranking, ingestion queue/worker, repository, PostgreSQL persistence/search,
  provider, or logger execution. The mocked resolver/ingestion integration
  tests separately cover the production composition and in-memory SQL adapter.
- Before returning the unchanged sealed Gaming guide response, the web preview
  executes the production-shared Archive resolver and grounding policies with
  server-owned metadata, text, and in-memory read callbacks. The exact-head
  verifier requires `x-arcanos-preview-gaming-archive-grounding-version:
  gaming-archive-grounding/v1` and reports `gamingArchiveGuideEvidenceVerified`.
  This preserves the trusted base verifier's response contract and request
  matrix. The fixture checks document provenance and selection, ambiguity and
  resource rejection, evidence diagnostics, the supplied-guide error gate, and
  fallback outcome classification. Any failed assertion prevents the proof
  header and success response. It does not call Archive.org, the real URL
  preparation/DNS/HTTP/extraction path, the ranker, the complete Gaming pipeline,
  a model provider, stored retrieval, or a structured logger sink. Those
  composition boundaries have separate mocked regression coverage; the sealed
  deployed result is served production-core evidence, not live guide ingestion.
- The `notion-authority-rag-contract` selector makes one cached, fixed-origin
  `GET https://api.notion.com/v1/users/me` from the deployed web process with a
  hard-coded invalid non-secret bearer and an absolute four-second
  DNS/TLS/header deadline. It accepts only the expected JSON `401`, follows no
  redirect, retries zero times, and cancels without reading, parsing,
  or returning the response body. It then executes the production-shared Notion
  page/RAG core over sealed content. This proves Railway-to-Notion API edge
  reachability and the contained request/parsing/sanitization/chunking/prompt
  path. It does not prove a valid Notion credential or page share, PostgreSQL
  activation, worker scheduling, the normal authenticated route, or an OpenAI
  request.
- Before returning its byte-compatible body, the same selector sends
  server-owned synthetic `409` error envelopes through the production-shared
  page readers. It proves official `conflict_error` is classified as
  `transient_provider`, an identifier-like unknown provider code is reduced to
  `null` with an invalid schema, exact-allowlists the errors' enumerable
  diagnostic keys, and scans that serialized projection plus the fixed error
  message for the credential, page ID, raw message, extra body data, and rejected
  code. Raw error objects are never returned; `Error.stack` and other
  non-enumerable or symbol-keyed own values are outside this proof. The exact-head verifier requires
  `x-arcanos-preview-backstage-notion-read-diagnostics-version:
  backstage-notion-read-diagnostics/v1`; the response body remains compatible
  with the trusted base verifier. This is shared-reader policy evidence only: it
  does not execute the production sync retry loop, candidate repository/SQL,
  PostgreSQL migration or activation fencing, or backfill.
- Before returning that same byte-compatible body, the selector also executes a
  server-owned database-authority transport fixture through the
  production-shared Notion context core. It proves the exact structured
  `400 validation_error` page response needed for database fallback, bounded
  database metadata with two data sources, fixed-origin data-source queries with
  a valid opaque continuation cursor, and rejection of an oversized provider
  cursor on the first response with no follow-up request. A database-row page
  response containing exactly 25 inline references is treated as incomplete;
  two fixed-origin title-property pages are assembled into the complete title in
  both capture and verification passes without following the provider's
  `next_url`. The exact-head verifier requires
  `x-arcanos-preview-backstage-notion-database-authority-version:
  backstage-notion-database-authority/v1`. This is credential-free shared-reader
  component evidence only: it does not execute the production sync coordinator,
  the 512/513 capacity fence, candidate activation, PostgreSQL, embeddings, a
  live Notion credential, or the normal authenticated route.
- The same sealed Notion-authority selector executes the production-shared pure
  partition configuration, page-material classification, routing,
  manifest-membership, reconciliation-planning, and sync request/job/result
  contract cores before returning its existing byte-compatible response body.
  Its
  server-owned scenario accepts three independently bounded 2,048-chunk shards
  with 6,144 aggregate capacity, retains the stable `raw/2026` key across a
  display-name change, rejects a required archive tier, plans hot/cold/archive
  reconciliation independently, retains a compatible last-known-good shared
  snapshot, omits one optional archive capacity failure, and still resolves the
  unrelated current-canon shard. It also classifies one added, changed, moved,
  deleted, and unchanged page; moved and unchanged material retain the same
  content hash, and the parsed sync result reports both page-version reuse and
  fewer newly embedded chunks than total chunks. A successful exact-head
  response carries
  `x-arcanos-preview-backstage-partition-contract-version:
  backstage-notion-partitioned-authority/v1`; the PR-head verifier requires the
  exact value. The same sealed selector executes the production-shared
  exact-shadow writer-admission and cutover scope predicates plus the pure
  rollback gate. Its additive
  `x-arcanos-preview-backstage-partition-cutover-repair-version:
  backstage-notion-partition-cutover-repair/v1` header proves that only exact
  `shadow` admits partition writes, scoped sampled-relevant validation is
  rejected, and same-snapshot rollback verification accepts monotonic freshness
  while closing regression, future, and expiry-extension cases. The base-pinned
  trusted lifecycle verifier still executes these fail-closed assertions through
  the unchanged response body; run the exact-PR-head verifier separately to
  require the additive repair header. This remains credential-free component E2E
  evidence. It does not import the partition repository, sync or retrieval
  services, queue, provider, database connection, or environment-backed
  partition configuration, and does not prove live PostgreSQL, worker scheduling,
  canonical route races, operator authentication, evidence sealing, embedding,
  retrieval-query, or Notion-sync behavior. The hosted PostgreSQL 18 suites
  remain authoritative for partition SQL atomicity and query behavior.
- The sealed Gaming guide request also runs the production structured-document
  extractors over fixed synthetic accepted HTML/JSON bodies, then passes their
  actual evidence units through structural sufficiency, source/evidence CLEAR,
  whole-record chunking and in-memory stored-evidence selection/formatting.
  `x-arcanos-preview-gaming-structured-evidence-version:
  gaming-structured-evidence/v1` is emitted only after every assertion succeeds.
  A failure returns `PREVIEW_GAMING_STRUCTURED_EVIDENCE_CONTRACT_INVALID` and
  withholds all Gaming proof headers and the success body. The original response
  and 138-request matrix remain compatible with the trusted main verifier; run
  the reviewed PR-head verifier separately to require this additional marker.
  Parser imports are semantic-digest pinned; only the HTML/JSON modules may use
  `cheerio.load`, with no remote loader or arbitrary service admission. This
  proves served synthetic component execution, not a live HTTP fetch, the normal
  hybrid/provider wrappers, SQL persistence, active workers or current gameplay.
  Controlled hybrid integration and disposable PostgreSQL CI establish their
  tested lifecycle boundaries separately; no production credentials are used.
- The same structured-evidence fixture also checks base-game applicability using
  mixed base-game/DLC tables and document metadata. It proves that explicit
  record scope excludes DLC and unscoped prose, that excluded records cannot
  supply patch/platform/date proof or veto retained records, and that global
  edition restrictions and incomplete metadata still fail closed. The additive
  `x-arcanos-preview-gaming-base-game-scope-version: gaming-base-game-scope/v1`
  marker is emitted only after all Gaming fixtures succeed. The reviewed
  PR-head verifier requires it and reports `gamingBaseGameScopeVerified`;
  a missing or changed marker fails verification. The trusted base verifier
  remains compatible with the unchanged request matrix and response body.
  These are served synthetic parser and decision-component assertions; they do
  not establish normal-route acquisition, live guide generation, or provider
  compliance. Those boundaries require separate public-path and live-model
  evidence.
- The fixed sealed Gaming guide request checks v2 discovery-recovery request
  schemas, required revision bounds, one recovery attempt and supplied-guide
  projection, plus per-clause structural coverage and full-pool conflict
  inspection. It emits `gaming-discovery-recovery-protocol/v1` and
  `gaming-discovery-recovery-evidence/v1` through the corresponding
  `x-arcanos-preview-gaming-discovery-recovery-*-version` headers only after
  every Gaming fixture passes. Independent table rows can support distinct
  facts; missing tuple fields, a trailing contradiction in a 2,100-unit pool,
  and an uninspectable pool cannot produce approved evidence. Fixture drift
  withholds all Gaming headers and the success body. The reviewed PR-head
  verifier requires both markers on the guide selector and rejects them on
  unrelated routes and passive-worker denials. Its original safe response body
  remains unchanged. These pure production-core fixtures
  do not execute normal workflow state, acquisition, model or database services;
  the served coordination and gateway regressions cover those mocked seams
  separately. See [Gaming discovery recovery](GAMING_DISCOVERY_RECOVERY.md).
- The same guide selector executes thirteen fixed large-source cases before
  emitting `x-arcanos-preview-gaming-large-source-version: gaming-large-source/v1`.
  Its additional `x-arcanos-preview-gaming-large-source-report` header carries
  the actual executed assertion counts and scalar observations for all thirteen
  cases. `x-arcanos-preview-gaming-live-source-validation-report` does the same
  for all fourteen `gaming-live-source-validation/v1` identity/extraction cases.
  The current fourteen-case contract requires 76 executed assertions, including
  plain and formatted primary-record unconfirmed/unavailable qualifications;
  a comparison prefix cannot turn those records into affirmative evidence.
  The thirteen-case large-source contract requires 72 executed assertions.
  Each report is bounded to 4,096 ASCII characters, includes the served PR/SHA,
  and preserves the fixed success JSON and 173-request plan. Both the native app
  and exact-head verifier enforce complete ordered inventories, exact assertion
  totals, proof versions/scopes and observed-value schemas. Missing, changed,
  skipped or malformed cases withhold success; the verifier reports inventories
  read from HTTP and retains each report header's SHA256. These reports attest
  synthetic component execution; they do not add acquisition or provider access.
  They exercise the production HTML extraction core directly over a synthetic
  page larger than 2 MB in UTF-8 response bytes, with a separately bounded
  character count, intact article-table evidence and excluded navigation;
  independently bounded text, index and
  context; the production-shared 5 MB transfer/decoded admission policy and
  oversized structural/archive rejection; complete-pool late retrieval; early
  and late Samurai multi-topic coverage within six chunks; insufficient coverage
  and context; wrong game, edition and DLC; partial/conflicting records;
  unsupported currentness; and transient artifact ownership, expiry and content
  binding. The byte policy is a pure semantic-digest-pinned module also used by
  the protected transport; admitting it does not admit the fetcher. Failure
  withholds every Gaming proof header and the success body. The exact-head
  verifier requires the marker only on the guide selector, reports each case
  and its `pure-synthetic-large-source-selection-coverage-artifact` scope, and
  adds closed-schema and unsupported-action HTTP denials for a total of 173
  requests within the existing time and aggregate-response limits. The trusted
  base verifier remains compatible with the unchanged success response.
  The large HTML assertion does not attest completion of the optional JSON scan:
  that scan retains its independent production deadline. Combined document
  extraction still runs for the small conflicting records and oversized-input
  rejection, and the existing structured-evidence proof covers accepted JSON.
  These hosted assertions do not execute protected DNS/TLS, stream cancellation,
  durable writes, PostgreSQL, or Trinity. Focused protected-transport and hybrid
  workflow tests establish cancellation and pre-effect rejection separately;
  disposable PostgreSQL tests establish the real SQL boundary. Protected
  publisher acquisition and real provider acceptance require separate execution
  evidence and must remain blocked when their prerequisites are unavailable.
- The sealed Gaming guide request also evaluates fixed synthetic official
  index/article evidence and guide applicability through the production
  currentness and freshness cores. It keeps application and regulation versions
  distinct and checks PC scope, incomplete or conflicting currentness, missing
  guide coverage, and stale evidence. All assertions must pass before
  `x-arcanos-preview-gaming-currentness-version: gaming-currentness/v1` or any
  other Gaming proof header is emitted. Failure returns only
  `PREVIEW_GAMING_CURRENTNESS_CONTRACT_INVALID` and withholds the success body.
  The request matrix and response body are unchanged; use the reviewed PR-head
  verifier to require the additional marker. This is synthetic served component
  evidence. The separate `tests/gaming-hybrid-lifecycle.integration.test.ts`
  fixture exercises the authenticated HTTP workflow, real extraction and answer
  auditing with controlled transport and a stubbed provider. Neither result
  establishes live publisher access or a live model answer.
- The same sealed guide request executes the production-shared candidate-evidence
  projection for a missing-build continuation and an accepted same-URL refresh,
  with and without new gameplay records. It checks removal of superseded source
  and chunk records, retained contradictions, currentness-operation admission,
  and the resulting freshness/CLEAR answer admission. Only successful execution
  emits `x-arcanos-preview-gaming-currentness-continuation-version:
  gaming-currentness-continuation/v1`. The exact-head supplemental verifier
  requires that additional header and reports
  `gamingCurrentnessContinuationVerified`; a missing or changed marker fails.
  The trusted base verifier remains compatible with the unchanged response body
  and 138-request matrix. These fixed synthetic component assertions share the
  normal workflow's projection code but do not run its authenticated routes,
  companion-fetch scheduling, network acquisition, model, SQL, or active worker.
  The authenticated lifecycle suite separately covers normal hybrid routes and
  companion-fetch orchestration with controlled transport/provider/storage
  dependencies; it does not establish live model, SQL, or active-worker behavior.
- The sealed guide request also executes the production freshness-disposition,
  answer-claim and evidence-admission cores with fixed synthetic advisory and
  required-currentness scenarios. Honest passive warnings remain admissible,
  nearby affirmative current-patch claims are rejected, and mixed patch-note,
  season-identity and maintenance-time requests remain strict. Stale or
  unverified gameplay evidence is admitted only with the internal advisory
  grant and retains unknown freshness; that grant cannot bypass a required
  current-state request. Successful execution emits
  `x-arcanos-preview-gaming-advisory-freshness-version:
  gaming-advisory-freshness/v1`. The reviewed PR-head verifier requires this
  additional marker and reports `gamingAdvisoryFreshnessVerified`; a missing
  or changed marker fails. Fixture failure withholds every Gaming proof header
  and the success body. The response body and request matrix remain compatible
  with the trusted verifier. This proves synthetic execution of the shared
  policy cores, while normal authenticated workflow, acquisition, semantic
  model auditing, live providers, SQL and active workers require separate
  evidence.
- The sealed Gaming guide request also executes the semantic-digest-pinned
  execution and generation budget cores. Fixed cases cover the 60,000 ms
  operation / 50,000 ms pipeline envelope, a 30,000 ms caller / 20,000 ms
  pipeline, operator caps, required reserves, and zero usable time. A virtual
  500 ms validation, 4,000 ms intake, and 17,317 ms reasoning trace gives final
  synthesis 23,683 ms; 12,000 ms final synthesis plus a 3,000 ms audit completes
  at 36,817 ms. Successful combined assertions emit
  `x-arcanos-preview-gaming-execution-budget-version: gaming-execution-budget/v1`
  alongside the unchanged `gaming-generation-budget/v1` marker and response.
  The supplemental PR-head verifier requires the new marker and reports
  `gamingExecutionBudgetVerified`; a missing or changed marker fails. Any fixture
  failure withholds every Gaming marker and the success body. This is served
  pure-core evidence with virtual time; actual timer cancellation and no
  automatic recovery generation are covered by the mocked real Trinity tests
  in `tests/gaming-trinity-generation-budget.test.ts`. The preview does not
  invoke Trinity, live models, authenticated Gaming MCP, SQL, or an active worker.
- Web preview `/readyz` additionally runs the production attempt-usage collector
  and child-envelope accounting wrapper over fixed synthetic observations before
  returning success. The `x-arcanos-preview-dag-token-accounting-version:
  dag-token-accounting/v1` marker proves aggregate 107 versus final-stage 7,
  isolated failed/retry totals 27 and 43, cancellation consumption 39, explicit
  zero versus unknown usage, partial/error usage, sticky malformed accounting,
  overflow rejection, concurrent isolation, and ignored late observations.
  JSON roundtrip and the production redactor preserve the aggregate while
  redacting public token metadata. Fixture failure or draining during the
  asynchronous proof returns 503 without success markers; GET and HEAD retain
  the trusted verifier's existing response contract. The exact-head verifier
  requires the additive marker without adding readiness requests.
  Only the three reviewed accounting/fixture files enter the sealed import
  graph with semantic pins and restricted bindings. This is served accounting
  component evidence: no SDK transport, live provider, active worker, SQL,
  gateway route, scheduler, or orchestrator runs in this fixture. Those runtime
  and persistence boundaries have separate coverage in
  [`dag-accounting-e2e.test.ts`](../tests/dag-accounting-e2e.test.ts) and the
  required PostgreSQL CI selection. The fixture and its fault controls are in
  [`dagTokenAccountingPreviewFixture.ts`](../src/shared/dag/dagTokenAccountingPreviewFixture.ts)
  and [`dag-token-accounting-preview-fixture.test.ts`](../tests/dag-token-accounting-preview-fixture.test.ts).
- Web preview `/readyz` also awaits the production-shared session-context
  renderer, action policy, and `AsyncLocalStorage` scope over fixed synthetic
  history. Successful assertions emit `x-arcanos-session-context-proof:
  session-context/v1`. The fixture checks normalization, escaped delimiters,
  latest-turn and rendered-character limits, excluded actions, nested empty
  scopes, and concurrent isolation. Any fixture failure or draining while it
  runs returns 503 without any readiness proof markers. GET/HEAD response
  bodies and the 138-request plan remain compatible with the trusted base
  verifier; the supplemental exact-head verifier requires the new marker at
  initial and final readiness. Only the reviewed core, policy, scope, and
  fixture enter the pinned preview import graph. This is served component
  evidence; the storage-loading service, normal GPT routes, model/provider,
  database, and active worker remain outside this fixture. The separate
  [HTTP continuity fixture](../tests/gpt-session-context.e2e.test.ts) covers
  authorized dispatch and persistence orchestration with synthetic I/O.
- The fixed `GET /memory/session-context-contract` route adds production-shared
  payload forwarding and prompt extraction to that session fixture. Fixed
  synthetic inputs check outer/nested/conflicting scope, missing/invalid scope,
  alias and Gateway task-data non-inference, unchanged original payload/current
  prompt, and escaped system/developer history. Complete success emits
  `x-arcanos-preview-session-scope-version: session-scope-contract/v1` and a
  4 KiB-bounded report with the exact PR/commit identity. Readiness GET/HEAD also
  requires the extended assertions and marker while retaining the trusted body.
  Startup, draining, and asynchronous assertion failure cannot earn proof;
  query, method, body, credential, and worker denials remain fixed. The reviewed
  payload helpers have source semantic pins and enter only the sealed graph.
  The supplemental verifier adds four cases for a total of 165 with unchanged
  timeout/response bounds and no retries, compares the entire report, rejects
  missing or misplaced markers, and reports `sessionScopeContractVerified`.
  This is served component evidence; the report explicitly leaves authentication,
  persistence, real Gateway production, worker execution and provider boundaries
  false. See the [fixture regressions](../tests/session-context-preview-fixture.test.ts)
  and [served boundary tests](../tests/session-context-preview-application.test.ts).
- The sealed web preview also exposes a fixed, stateless Tutor MCP mock at
  `POST /chatgpt/mcp`. MCP initialize, initialized notification, tool listing
  and the single prompt `Sealed Tutor preview: explain one half.` use protocol
  `2025-03-26` and the canonical Tutor input/output schemas. The answer is
  explicitly labelled `metadata.generation: "mock"`; it carries no backend
  memory or saved progress. The existing credential-carrier denial and 4 KiB
  pre-parser boundary still apply: Authorization, cookies, session headers,
  arbitrary prompts, extra arguments, batches, unlisted methods and OAuth
  metadata are unavailable. The pure fixture emits synthetic provenance and
  its versioned Tutor proof header without importing the normal Tutor, OAuth,
  Trinity execution, HRC, provider or storage graph. The worker remains passive and denies
  this path. The [real MCP SDK interoperability fixture](../tests/chatgpt-tutor-preview.integration.test.ts)
  and [sealed Tutor evidence](audits/chatgpt-migration/2026-09-23-sealed-tutor.md)
  document these checks and their limits. This is synthetic transport evidence;
  real Tutor/OAuth and installed ChatGPT behavior require separate evidence.
  The current verifier includes 19 Tutor cases in its 165 bounded requests; earlier
  138-request compatibility references describe the pre-Tutor baseline. The
  trusted workflow uses its own default-branch revision. New PR-head assertions
  require a reviewed exact-head supplemental run on the same independently
  confirmed web/worker hosts.
- The fixed Tutor tool call additionally executes a finite suite against the
  production-shared pure honesty composition: first-pass classification,
  direct-answer state admission, and final honesty/minimalism. Constructed A/C/D
  candidates cover retained learner instructions and numbered lines; adversarial
  cases cover external/completed claims, persistence, mixed requests, and policy
  isolation. Only a successful suite earns
  `x-arcanos-preview-tutor-honesty-version: tutor-honesty-composition/v1`.
  An assertion failure returns a fixed error without that marker or a success
  payload. Discovery, denied requests, and worker routes cannot earn it. The
  original mock payload and prompt allowlist are unchanged.
  The exact-head verifier requires the new marker; an older trusted verifier
  passing without that assertion does not establish honesty-composition proof.
  These synthetic candidates are not captured provider inputs. Successful
  component fixtures do not resolve the post-#1512 production failures: raw A
  failed authentication, raw C omitted the requested learner check and included
  a neutral qualification, and raw D included an unwanted introduction. Their original
  provider candidates were unavailable, so the precise transformation cannot be
  reconstructed from the final answers. Runtime acceptance remains separate and
  failed until independently supported by fresh authorized evidence.
- That same fixed Tutor call executes the server-owned
  [migration package fixture](../src/shared/chatgpt/pluginMigrationPreviewFixture.ts)
  against the pure [package core](../scripts/tutor-package-core.mjs) shared with
  the migration CLI. Synthetic identities and bytes exercise manifest identity,
  one optional registered-app mapping, deterministic inventory fingerprints and
  artifact digest/size checks, including representative malformed, identity,
  optionality and altered-byte rejections. Only complete success earns
  `x-arcanos-preview-plugin-migration-version: plugin-migration-package-core/v1`.
  Failure returns a fixed error with neither Tutor honesty nor migration success
  marker. No new route or caller-selected fixture exists; the worker denies
  `/chatgpt/mcp`. The core and fixture have pinned source and emitted import
  boundaries and cannot read private files, accounts, storage or credentials.
  The existing 156 requests remain compatible with the trusted main verifier;
  the exact-head verifier adds one valid JSON body of 4,097 bytes to test the
  existing 4 KiB cap, taking the pre-model-policy matrix to 157 requests with unchanged time/response limits and no
  retries. All non-success responses must omit the migration marker.
  This proves the deployed package-core seam, not complete schema validation,
  private composition/revision authorization, archive parsing or current-release
  reconciliation. Those remain local/CI and artifact evidence. See the
  [migration handoff](chatgpt-migration/TUTOR_MIGRATION.md#sealed-preview-evidence-boundaries)
  for the classification and exact-head run record.
- The fixed Gaming MCP query and hybrid responses additionally execute the
  [synthetic instruction-section fixture](../src/shared/chatgpt/gamingCompositionPreviewFixture.ts)
  against the unchanged [shared composition core](../scripts/skill-composition-core.mjs)
  used by the Gaming and Tutor CLIs. It checks exact synthetic transformations,
  section traces, LF/CRLF and UTF-8 byte offsets, deterministic output and the
  512-section boundary. Complete success earns
  `x-arcanos-preview-gaming-composition-version: gaming-instruction-sections/v1`.
  Any assertion failure withholds the Gaming, package and composition markers
  and the success body. Catalog, malformed, unauthorized and worker responses
  cannot earn these markers. Source and emitted-import guards prohibit private
  capture/composition adapters and their filesystem or process dependencies.
  The 21-request [Gaming verifier](../scripts/gaming-mcp-preview-e2e.mjs) requires
  the exact marker on both successful responses and its absence elsewhere.
  Run its dry mode first, then both network flags against the independently
  confirmed exact-head lifecycle hosts. This supplements the trusted 161-request
  verifier; no new route or caller-selected composition input is exposed.
  The served proof covers the shared section engine over synthetic inputs.
  The actual Gaming adapter, private candidate, owner approval, installed skill,
  OAuth, live source acquisition and release acceptance retain separate gates.
- The exact `GET /models/generative-contract` route executes the
  [model-policy fixture](../src/shared/gpt/generativeModelPolicyPreviewFixture.ts)
  against the [pure production core](../src/shared/gpt/generativeModelPolicyCore.ts)
  also used by the backend credential resolver and raw provider-response guard.
  Fixed synthetic inputs verify all six role selections, matching overrides,
  helper admission without final authority, missing/malformed final authority,
  rejected overrides, exact case-sensitive fine-tune reply identity, helper
  snapshots, and missing/mismatched raw identities. Rejected model admission
  never reaches the fixture's synthetic downstream boundary. Complete success
  alone earns `x-arcanos-preview-generative-model-policy-version:
  shared-generative-model-policy/v1`; the 4 KiB report includes the PR and commit
  identity. Readiness runs the same assertions before all success markers while
  preserving the trusted verifier's response body. Failure returns a fixed error
  without the report or proof marker; worker, query and method denials cannot
  earn proof. Source semantic pins and exact compiled imports keep configuration,
  credentials, SDK, provider and normal Trinity execution outside this graph.
  The model-policy addition introduced four requests (161 before the session-scope
  addition); the supplemental verifier requires the
  marker at readiness, compares the complete report, and checks worker/query/POST
  denials with unchanged time and aggregate response bounds and no retries.
  This is served component evidence for the production policy and identity
  primitives. The separate app/SDK/Trinity E2E fixtures cover their actual
  composition using synthetic loopback providers; preview proof does not establish
  live provider or production acceptance.
- The trusted
  [Railway PR preview lifecycle workflow](../.github/workflows/railway-pr-preview-lifecycle.yml)
  owns preview creation and teardown for PRs carrying the exact
  `railway-preview` label. The opt-in prevents repository-wide preview creation
  for unrelated Gaming, GPT-OSS, or other work. It accepts only a
  same-repository PR targeting `main`, skips drafts until `ready_for_review`,
  and converges current state after the **Pull Request Automation Signal**
  completes. The signal has no Railway secret and checks out no code. The
  trusted `workflow_run` on `main` resolves its target from GitHub metadata and
  a fresh PR read without using artifacts from the signal. The controller then
  rechecks current eligibility. Closing a PR, converting it to draft, removing
  the label, or retargeting it away from `main` requests teardown of its owned
  preview. A fixed `repository_dispatch` event provides on-demand recovery.
  The six-hour sweep covers missed wakeups for open opt-in PRs and
  controller-owned environment names, including merge conflicts and incomplete
  event metadata. Forked PRs remain ineligible.
  Dispatch recovery with a numeric payload, for example `gh api --method POST
  repos/pbjustin/Arcanos/dispatches -f
  event_type=railway_pr_preview_reconcile -F
  client_payload[pr_number]=1435`; quoted or non-canonical PR numbers are
  rejected.
- The lifecycle controller checks out only trusted default-branch workflow
  code while its dedicated workspace token is present. It never installs or
  executes PR-head code in that job. The token is Railway workspace-scoped; the
  controller additionally pins every operation to the exact project, base, and
  service IDs. Store the token only as a secret on the
  `railway-pr-preview-lifecycle` GitHub Environment and restrict that
  environment to protected branch `main` for standard previews. Signal,
  dispatch and scheduled calls use the same trusted reusable workflow. It
  attests the exact credential-empty base, creates only the
  reserved `pr-676861-<N>` namespace with `ephemeral=true`, skipped initial deploys,
  and disabled staged/background apply, removes and twice verifies cloned
  GitHub triggers, then deploys the exact PR SHA worker-first through Railway's
  API. Each returned deployment ID must become the sole active non-stopped
  `SUCCESS` for its exact role and pass repository, commit, manifest, domain,
  and readiness checks. A newer failed latest record does not mask the sole
  active success. Ambiguity, pagination truncation, trigger recreation,
  deployment races, or provider-schema drift fails closed.
- Lifecycle API failures preserve the external
  `RAILWAY_PR_PREVIEW_API_FAILED` code. Their sanitized diagnostic contains only
  an allowlisted category, a fixed operation name, and an HTTP status when
  available. Categories use the `RAILWAY_PREVIEW_` prefix with
  `NETWORK_FAILURE`, `REQUEST_TIMEOUT`, `AUTHENTICATION_FAILED`,
  `AUTHORIZATION_FAILED`, `GRAPHQL_VALIDATION_FAILED`, `RESPONSE_INVALID`,
  `API_UNEXPECTED_FAILURE`, or `RATE_LIMITED`. No provider messages, response
  bodies, headers, credentials, identifiers, variables, or unrelated account
  metadata enter this diagnostic. The workspace-token check expects the
  `me` account query to be denied; that expected GraphQL denial is not itself
  an authentication failure, and the separate pinned-workspace authority check
  must still pass.
  Secret presence in GitHub metadata proves neither validity, expiry, nor
  Railway scope. On an authentication or authorization failure, the owner must
  verify that the existing GitHub Environment secret is valid and authorized
  for the expected pinned workspace without exposing its value. Generic
  historical `API_FAILED` logs alone leave the exact cause `NOT_VERIFIED`.
  Diagnostics do not change token admission or the existing bounded
  deployment-read retry policy, and mutations gain no automatic retries.
  A controller repair must merge into trusted `main`
  through owner-authorized review before an existing opted-in PR's lifecycle
  retry can use it; changing that PR's head does not replace the trusted
  controller. Revalidate the PR head and opt-in before recovery, and retain
  worker-first deployment, isolation, ownership, and exact-SHA attestation.
- Only the separate credential-free job checks out the opted-in PR head, and it
  uses that checkout solely as clean exact-SHA Git evidence. The executed
  harness and contract come from the trusted default-branch checkout. A PR that
  adds a selector must therefore execute its exact-head verifier separately
  against the lifecycle-created hosts until that verifier reaches the default
  branch. After the lifecycle reports the exact preview hosts, execute the
  current PR-head probe with both network flags from a separate, clean
  checkout of the revalidated exact PR head. This supplemental run is
  credential-free and explicitly covers its contract's PR-head selectors and worker
  denials; it has no Railway create, ownership, or cleanup authority.
  A final trusted job writes the
  `Railway PR Preview E2E` commit status against the revalidated exact head; it
  has no Railway authority and never checks out the head. Configure
  `RAILWAY_PR_PREVIEW_LIFECYCLE_API_TOKEN` with a token scoped only to the
  pinned Railway workspace. Account-wide and project-environment tokens are
  rejected. Configure the protected GitHub Environment and the
  `railway-preview` label before rehearsal. The commit
  status is informational for this opt-in policy; do not configure it as a
  global required check because unrelated unlabeled PRs are intentionally out
  of preview scope.
- The [iOS Swift HTTPS proof](../clients/ios/README.md#supplemental-swift-https-preview-proof)
  additionally exercises the actual `ArcanosKit` transport and session against
  six exact routes selected by `x-native-preview-fixture: ios-gateway-v1`.
  They accept only a public synthetic test bearer and fixed tasks/payloads;
  normal Gateway requests remain denied. The pure fixture peer is import- and
  semantic-digest-pinned, bounds transient jobs/challenges, and never imports
  normal Gateway authentication, confirmation, provider, database, or worker code.
  Its source-derived wire-schema tests and the 40-request/120-second Swift
  runner cover creation/polling, explicit approval/cancellation, exact retry
  bytes, accepted-receipt cancellation and consumed-preview races. Run it from
  a clean exact-head Linux/macOS checkout against both controller-attested hosts
  after the trusted lifecycle verifier passes; it is supplemental to the
  pre-Tutor 138-request matrix. Results prove real HTTPS client-to-fixture
  behavior, not iPhone/Siri/Foundation Models, device pairing, active Local Agent
  execution, real queue persistence, or production operations.
  The [separate-process recovery proof](../clients/ios/README.md#durable-recovery-over-preview-https)
  uses the same attested hosts and existing synthetic peer to persist a create
  receipt, restore it in a new Swift process, fetch pending/completed results, and
  reload terminal state. Its mandatory unknown-handle control requires a real
  HTTPS failure without index mutation or resubmission. Run its dry mode first,
  then the paired network flags; it has 32 requests and a 120-second total bound.
  Finish it before removing the preview opt-in label. This is file/process client
  evidence, not shipping app lifecycle, real authorization, database or worker proof.
- The [shipping recovery HTTPS proof](../clients/ios/README.md#shipping-recovery-over-preview-https)
  uses the shipping session composition and separate Swift processes against those
  same attested hosts. It covers durable dismissal, overlapping approvals, result
  recovery and rejection of an unknown cached completion. The fixture-only
  credential adapter admits one compiled synthetic device session and translates
  its authorization to the sealed peer's public bearer; actual HTTPS responses
  are preserved. Run its dry invocation before the paired network flags, and
  finish it before lifecycle teardown. It provides shipping session/file/process
  evidence over HTTPS, not live pairing, system Keychain, Siri, SQL, provider or
  active-worker evidence. The separate PostgreSQL fixture retains its own scope.
- The iOS device-policy fixture adds credential-free `GET /ios/device-contract`
  with exact `ios-device-policy/v1` evidence for production-shared grant schema,
  credential state validation, owned-job filtering, and requester-device
  idempotency. Fixed inputs cover invalid grants/origins, expiry/renewal,
  revocation/audience, cross-device ownership, and operator compatibility.
  Web readiness executes these assertions fail-closed while preserving its
  existing response body. The supplemental exact-head native verifier requires
  the versioned proof header on both existing web-readiness requests; the trusted
  138-request plan is unchanged. The Swift HTTPS proof checks the exact policy
  response before and after Gateway traffic and requires worker denial.
  Synthetic Gateway admission permits the client's device-origin header only
  with the fixed selector/public fixture bearer and an exact matching PR HTTPS
  host; duplicate, mismatched, or additional credential headers remain denied.
  Import guards pin the reviewed pure cores and the exact canonical hash helper.
  This is served policy evidence; the separate PostgreSQL/Swift E2E fixture
  supplies real pairing, credential persistence, and worker execution evidence.
- Cutover is deliberately fail closed. Railway-native PR environment creation
  must be disabled before the controller will create a custom preview, because
  both mechanisms can create competing environments and deployments for the
  same PR even though their reserved names differ. Keep production
  GitHub triggers disabled; this workflow does not change production promotion.
  Install the dedicated secret and label before disabling the native lifecycle,
  then separately inventory and explicitly dispose of legacy `Arcanos-pr-*`
  children only after exact ownership review; the controller deliberately never
  adopts or deletes that older namespace. Finally, prove one disposable labeled
  PR through open/ready, synchronize, and close. The PR that introduces the
  workflow cannot exercise its own trusted lifecycle. GitHub only runs the
  `workflow_run` handler from the default branch after the changes reach it.
- A production-shaped worker-diagnostics E2E must not activate or reuse that
  native environment. Use an empty custom
  `worker-diagnostics-pr-<PR_NUMBER>-e2e` environment with environment-scoped
  web, worker, PostgreSQL, and Redis instances; fresh database and Redis
  volumes; preview-only purpose-bound credentials; `NODE_ENV=production`; and
  the normal launcher. Set `ARCANOS_PREVIEW_ISOLATION=true`, `FORCE_MOCK=true`,
  `ALLOW_MOCK_OPENAI=true`, `OPENAI_API_KEY_REQUIRED=false`, and a
  credential-free loopback `OPENAI_BASE_URL`. Prove every OpenAI key alias is
  absent before a live dispatch. Deploy web and worker from the connected
  GitHub branch, then independently attest the exact repository, branch,
  commit, deployment IDs, service IDs, environment ID, and temporary web
  domain through Railway before sending any purpose-bound credential. A
  `railway up` artifact upload is not sufficient for this proof because it does
  not supply Railway's Git-trigger provenance variables. Keep both data
  services private, give only the web service a temporary HTTPS domain, and
  delete the environment immediately after the bounded proof.
- The trusted
  [worker-diagnostics cleanup workflow](../.github/workflows/railway-worker-diagnostics-preview-cleanup.yml)
  is a merge/close backstop for that exact custom name. It never checks out PR
  code and deletes only after project, environment, and allowed-service
  validation. Configure its dedicated
  `RAILWAY_WORKER_DIAGNOSTICS_CLEANUP_API_TOKEN` secret with a token scoped only
  to the pinned Railway workspace. The workflow calls Railway's GraphQL API
  directly, requires account identity access to be denied, validates the exact
  workspace and project, and does not use Railway CLI linking; account-wide
  tokens and production environment project tokens are rejected. The
  introducing PR
  still requires exact-ID manual cleanup if it closes unmerged because its
  workflow is not yet on the default branch.
- Web services start the compiled API runtime with `ARCANOS_PROCESS_KIND=web` and `RUN_WORKERS=false`.
- Worker services expose a minimal health server and then start `dist/workers/jobRunner.js` with `ARCANOS_PROCESS_KIND=worker` and `RUN_WORKERS=true`.
- Database-backed startup passively inspects the configured and actual
  collation versions with one read-only catalog query. A mismatch is warning
  telemetry only: Railway startup does not run collation maintenance. Schedule
  any required maintenance separately against an explicitly confirmed
  database target under the operational approval gate.
- Importing shared GPT dispatch or worker configuration code does not start the separate in-process EventEmitter runtime. That runtime is bootstrapped only by the explicit local/direct API lifecycle when configured.
- The application keeps `/health`, `/healthz`, and `/readyz` available; the tracked Railway contract uses `/readyz` for deployment activation. Effective deployment configuration requires separate verification. In the normal web app, `/health` and `/healthz` both use the public registry/lifecycle projection from `src/core/diagnostics.ts`; required GPT registry failures can return `503`. These handlers register before the generic health router. Public readiness responses are a sanitized, no-store dependency projection with stable status and failure codes. The credential-free `/railway/healthcheck` compatibility diagnostic is also a no-store bounded projection and omits worker filenames, checked filesystem paths, free-form reasons, and exception text; it is not the tracked Railway deployment probe.
- The web listener binds before Redis initialization. `/health` and `/healthz` remain live during a Redis outage, missing backend configuration, or incomplete database schema initialization, while production web `/readyz` returns `503` unless PostgreSQL is configured, connected, and schema-ready, Redis is configured and connected, and that Redis ready generation has passed the isolated public-provider Lua/write capability probe; a new revision therefore cannot activate in an in-memory/no-Redis, schema-incomplete, or command-incompatible fallback. Local, test, development, and non-web modes preserve optional unconfigured dependencies. Railway does not continuously monitor the activation path after the first successful response; see `STARTUP_RESILIENCE.md`.
- Worker `/readyz` remains `503` until database bootstrap,
  autonomy/module-registry bootstrap, every configured consumer slot's
  dispatcher-start write, canonical self-healing scheduler installation, and a
  supported OpenAI key setting are present. The Worker initializes the existing
  shared Redis lifecycle before starting the coordinator so shared freeze and
  autonomy restrictions are effective. Redis connection readiness is not a new
  queue-readiness prerequisite; configured Redis unavailability blocks healing
  effects. Explicit web role suppresses the coordinator, and an actuator setting
  alone never enables execution. See the
  [effective configuration policy](CONFIGURATION.md#self-healing-coordinator-and-execution-policy).
  Configured Notion authority also requires a fast structural validation of its
  closed root mapping and dedicated purpose-bound token. Malformed required
  configuration is fatal, but a full Notion crawl, snapshot freshness, a busy
  sync lease, and partition cutover evidence are not process-startup invariants.
  The worker installs the existing monolith and partition background
  coordinators and the single canonical self-healing scheduler at the all-slot
  barrier, then emits its ready sentinel before their asynchronous timers can
  execute. A self-healing scheduler installation failure prevents that sentinel.
  Later tick failures are logged independently of queue processing; a healthy
  Worker is not proof of a currently healthy coordinator. Structured
  `self_heal.coordinator.*` lifecycle events and fresh observations provide that
  separate process-local evidence. The monolith's first cycle is zero-delay.
  Partition synchronization in exact `shadow` mode retains its configured first
  interval, while the partitioned-mode evidence monitor schedules its first
  cycle with zero delay. The monolith cycle therefore reuses the same bounded
  synchronization, database lease, and activation fencing as every recurring
  refresh without consuming Railway's 300-second activation window.
  An old or absent snapshot keeps protected generation fail-closed with
  `BACKSTAGE_NOTION_INDEX_UNAVAILABLE`; a successful activation makes later
  requests available without a process restart. Exact `shadow` remains the only
  partition-writer mode, and exact `partitioned` keeps those writers frozen.
  Each child communicates ordered queue-acceptance transitions through an exact
  newline-delimited protocol independent of `LOG_LEVEL`; stderr, malformed or
  stale records, and embedded marker-like text cannot activate readiness. The
  launcher aggregates every configured slot with fail-closed precedence:
  `dependency_failure`, `paused_rss`, `paused_budget`, then `accepting_claims`.
  `/readyz` returns `503` whenever any slot cannot accept its configured queue
  role. Rolling job/AI-budget pauses and RSS pressure are degraded, recoverable
  states; dependency failure is unhealthy. The worker's `/healthz` reports
  launcher liveness. The normal web app serves its own registry and lifecycle
  health projection.
  Window expiry, RSS reduction, or a successful dependency probe produces a new
  `accepting_claims` transition and can restore readiness once all other gates pass.
  When a final allowed claim or provider attempt consumes the last rolling-window
  unit, the child reports `paused_budget` before that admitted work continues, so
  readiness does not remain green until a later denied admission.
  The normal OpenAI startup readiness check does not perform a paid probe.
  Background Notion synchronization and embedding still run under the same hard
  database-admitted worker AI-call ledger. Their callback-free sub-cap stops one
  reservation below the queue threshold, so authority work alone cannot publish
  queue-slot pause or dependency states or fill the global limit. A sub-cap
  denial or provider failure ends that isolated cycle safely and the existing
  finite scheduler retries it. Queue work can consume the reserved final
  attempt, after which genuine global capacity exhaustion independently makes
  the slot `paused_budget`. The monolith batches at most 4,096 cold chunks into
  114 provider-safe requests of at most 36 inputs, so its structural minimum is
  115 shared calls per hour including headroom. Partition-only resumable writer
  mode has a minimum of two. The default 120 leaves five retry or competing-work
  reservations before the authority sub-cap; multiple maximum roots may finish
  across later rolling windows unless operators deliberately provision a larger
  finite maximum. Deterministic
  Notion authority configuration failures remain fatal before readiness. After a real
  job observes provider failure, the slot publishes `dependency_failure`, stops
  new claims, and probes with backoff until recovery rather than repeatedly
  claiming and deferring jobs while reporting ready.
- The additive partition writer starts only after consumer readiness and only
  for exact `shadow` plus a valid partition envelope. Partition
  manifests and shard freshness never participate in `/readyz` or weaken the
  durable authority latch. Exact `shadow` keeps the monolith as the sole returned
  read while executing web requests and protected queued relevant worker requests
  may run bounded partition comparisons. The worker never receives cursor keys, so
  complete-scope and cursor flows stay web-only. Exact `partitioned` serves only
  manifest-scoped partition reads and fails closed without a monolith read
  fallback. It freezes scheduled, manual, and queued partition writers while
  the scheduled partition loop continues evidence and telemetry refreshes. The
  legacy monolith crawl remains active in every valid mode. When the partition
  writer is enabled in `shadow`, both crawls share one process-local coordinator,
  so they cannot overlap inside one worker replica. Their existing PostgreSQL
  leases and activation fences prevent duplicate cross-replica writers and
  reject stale holders after replacement. Exact `shadow` partition synchronization
  starts after one configured interval; partitioned evidence monitoring starts at
  zero delay. Writer cycles retain bounded full Notion source scans because the
  provider has no authoritative hierarchy delta feed. Immutable material reuse
  begins only after capture. Cycle logs expose only safe mode/status metadata and
  aggregate results.
- Numeric `deploy.drainingSeconds=60` is the shared platform outer bound. The web runtime has a 10-second internal shutdown deadline. On a worker shutdown signal, the launcher immediately returns readiness `503` before forwarding the signal; the child then aborts provider work, leaves live claims for lease recovery, stops polling/heartbeats, and flushes runtime snapshots. The canonical coordinator clears its timer, aborts and drains the active evaluation, and blocks replacement while draining; telemetry and Redis stop afterward. The default 45-second lease-recovery horizon begins as old heartbeats cease and may complete in the new revision; the drain value does not itself guarantee that recovery. Sixty seconds gives the cooperative handlers a nonzero cleanup envelope, but stalled database I/O and real claim recovery still require a measured deployment rehearsal before promotion.
- `Procfile` remains in the repository as a historical fallback artifact and must not be treated as the canonical Railway start path.

Environment variables:

| Variable | Required | Notes |
| --- | --- | --- |
| `OPENAI_API_KEY` | Yes | Required for live AI behavior. |
| `PORT` | Railway-managed | Automatically injected. |
| `NODE_ENV` | Railway-managed | Set to `production` by config. |
| `ALLOWED_ORIGINS` | Optional | Comma-separated exact HTTP(S) browser origins permitted to call the web service. Inventory every browser API and SSE caller before rollout. Omit to disable cross-origin browser access; same-origin and server-to-server requests remain available. |
| `ARCANOS_PROCESS_KIND` | Yes | `web` for the API service, `worker` for the async worker service. The launcher exits if missing or invalid. |
| `RUN_WORKERS` | Launcher-managed | Set by the role launcher from `ARCANOS_PROCESS_KIND` after the protected-digest gate passes. |
| `DATABASE_URL` or complete `PG*` set; optional `DATABASE_PRIVATE_URL` / `DATABASE_PUBLIC_URL` candidates | Required for production web activation and async GPT jobs | The complete discrete set is `PGUSER`, `PGPASSWORD`, `PGHOST`, `PGPORT`, and `PGDATABASE`. Alias-only configuration does not currently initialize the pool; see the [resolver discrepancy](DATABASE_MIGRATIONS.md#local-configuration). Attach Railway PostgreSQL for persistence; web and worker services must share it. |
| `REDIS_URL`, `REDISHOST`, or `REDIS_HOST` | Required for production web activation | Configure the shared Redis lifecycle. The URL is preferred; either host name enables the runtime-supported discrete form. |
| `PUBLIC_PROVIDER_RATE_LIMIT_MAX`, `PUBLIC_PROVIDER_CLIENT_RATE_LIMIT_MAX`, `PUBLIC_PROVIDER_RATE_LIMIT_WINDOW_MS` | Recommended explicit production policy | Deployment ceiling (default `100`), lower caller/cohort ceiling (default `20`), and shared window (default `900000` ms). A compatibility global ceiling of `1` uses a caller ceiling of `1`; otherwise the caller ceiling must be strictly lower. Production atomically stores both counters in Redis. |
| `PUBLIC_PROVIDER_RATE_LIMIT_STORE` | No production override | Production always resolves this policy to `redis`, fails closed during Redis loss, and never falls back to process memory. |
| `PUBLIC_PROVIDER_RATE_LIMIT_NAMESPACE` | Required only for non-Railway production Redis | Railway derives a stable namespace from project, environment, and service IDs. Other production deployments must configure a stable lowercase namespace; never use deploy or commit identity because that resets the window on rollout. Missing/invalid isolation keeps `/readyz` unavailable. |
| `PUBLIC_PROVIDER_TRUST_RAILWAY_REAL_IP` | Optional; default `false` | Set exact `true` only after verifying public-edge-only provenance for provider routes. Even then, the app accepts `X-Real-IP` only with a valid Railway edge marker and an immediate peer in `100.0.0.0/8`; direct/private traffic remains socket-cohorted. |
| `ARCANOS_GPT_ACCESS_TOKEN` | Required for generic protected `/gpt-access/*` routes | Strong generic gateway bearer token stored only in Railway Variables and authorized generic GPT Access client authentication. `/gpt-access/openapi.json` is public. The generic token remains accepted on the Backstage canon route under the existing `capabilities.run` scope and backend-confirmation policy, but do not configure it in the dedicated Backstage Booker Custom GPT; use `ARCANOS_BACKSTAGE_BOOKER_ACCESS_TOKEN` there. It cannot authorize the exact Backstage universe or storyline-summary reads and is not accepted by Gaming source lifecycle routes. |
| `ARCANOS_BACKSTAGE_BOOKER_ACCESS_TOKEN` | Optional; required for protected Backstage Booker Custom GPT operations and private Notion-derived generation on the web service | Exact 32–4096-character visible-ASCII non-placeholder Bearer credential, distinct from every other canonical application credential. It authenticates one shared purpose-bound managed principal for all Builder operations, including queued-result polling; it is not per-user, per-session, or per-universe identity. Configure it only on the web service and in the existing Backstage Booker Custom GPT Action's API Key/Bearer field; do not copy it to a worker, schema, GPT instructions, chat, source, or logs. Legacy supplement remains optional, but mapped Notion-authority generation requires the credential and fails closed when it is missing or invalid. |
| `ARCANOS_BACKSTAGE_BOOKER_ASYNC_GENERATION_ENABLED` | Optional web automatic-routing flag; defaults false | Only exact `true` promotes workload-classified heavy generation, and malformed values fail to the false routing default. Explicit async and idempotent generation remain protected queue jobs under either setting. Enable automatic promotion only after the current payload-protection key is present on both web and worker. Enabled heavy generation fails closed rather than executing in web if the queue or protection boundary is unavailable. Set exact `false` for automatic-routing rollback. |
| `ARCANOS_BACKSTAGE_BOOKER_JOB_PAYLOAD_KEY` | Required on both web and worker for any job-backed Booker generation | Canonical base64 for exactly 32 random bytes, distinct from all other credentials. It seals private queue input and output; never put it in Builder, requests, logs, or source. Rotate in worker-first deployment order: both roles K1 current/K2 previous, then worker K2 current/K1 previous, then web K2 current/K1 previous. |
| `ARCANOS_BACKSTAGE_BOOKER_JOB_PAYLOAD_PREVIOUS_KEY` | Optional on web and worker during key rotation | Decryption-only previous 32-byte base64 key. Retain through the maximum protected-job retention window, then remove. |
| `BOOKER_CONTINUITY_STAGE_TIMEOUT_MS` | Optional; defaults 20000 | Lightweight synchronous continuity provider stage, clamped to 1000-25000 ms. |
| `BOOKER_WORKER_TOKEN_LIMIT` | Optional on worker; defaults 6000 | Protected queued production-generation output budget, clamped to 4000-8000 and further constrained by exact server-configured fine-tune authority eligibility and the remaining finite primary-stage tier. Other fine-tunes, Sol, or invalid authority retain baseline eligibility. Review, continuity, unsupported-model, synchronous rollback, and genuinely small compact calls retain smaller caps. Explicit compact presentation remains enforced when other workload signals require production capacity. |
| `BOOKER_WORKER_JOB_TIMEOUT_MS` | Optional on worker; defaults 180000 | Finite protected-generation deadline anchored to durable first execution start, clamped to 120000-180000 ms, with 30000 ms orchestration headroom and 10000 ms reserved for terminal result persistence, including a finite 2000 ms cooperative abort drain. |
| `BOOKER_WORKER_GENERATION_STAGE_TIMEOUT_MS` | Optional on worker; defaults 80000 | Protected-generation primary provider stage, clamped to 45000-90000 ms and shortened to fit the job plan. |
| `BOOKER_REPAIR_STAGE_TIMEOUT_MS` | Optional on worker; defaults 45000 | One bounded protected-generation recovery stage, clamped to 10000-45000 ms and skipped when time or output budget is insufficient. |
| `ARCANOS_BACKSTAGE_NOTION_ACCESS_TOKEN` | Optional; configure where the selected Notion mode executes | Outbound 16–4096-character visible-ASCII token for a dedicated read-content-only Notion integration. Synchronous legacy supplement uses web; authority sync and queued legacy generation use worker. It must differ from every ARCANOS application credential and never appears in Builder. |
| `ARCANOS_BACKSTAGE_NOTION_UNIVERSE_PAGES_JSON` | Optional; configure with the Notion token on every service that can execute legacy supplement generation | Sensitive JSON mapping from at most 32 exact universe IDs to one to three unique raw Notion page UUIDs each. Before enabling queued heavy generation for a legacy-supplement universe, copy the identical mapping to worker through the approved secret workflow. URLs and partial/invalid configuration disable enrichment before provider work. Selected excerpts enter the existing OpenAI generation request. |
| `ARCANOS_BACKSTAGE_NOTION_AUTHORITY_ROOTS_JSON` | Optional; identical closed mapping on web and worker | Selects exact Notion-authoritative universes and their fixed recursive page or database-container roots. Database resolution is gated by the exact root page-type error, queries every declared data source, and fails closed on nested databases or incomplete membership. Web uses the mapping to block/quarantine legacy state and require RAG; worker uses it to build full immutable snapshots. A malformed present value fails writes closed. After first activation, the PostgreSQL authority head is a durable one-way latch: deleting this variable does not restore legacy authority, and an unreadable/conflicting authority state fails closed with `BACKSTAGE_NOTION_AUTHORITY_UNAVAILABLE`. |
| `ARCANOS_BACKSTAGE_NOTION_PARTITIONS_JSON` | Optional; identical closed version-1 envelope on web and worker during partition validation | Declares bounded shards using stable keys, normal Notion page roots unique within each universe, retrieval tiers, required policy, scope/category tags, and finite capacity. Database containers remain supported only as monolithic authority roots; their synthetic zero-content records are excluded from shadow identity and page-count parity. Archive-tier shards are structurally optional and must declare `required:false`; a required archive invalidates the envelope so archive failure cannot fence unrelated current canon. Distinct universe namespaces may reuse one provider page ID. The canonical semantic digest is independent of its operator generation. This additive configuration does not replace the monolithic authority latch. |
| `ARCANOS_BACKSTAGE_NOTION_PARTITIONED_INDEX_MODE` | Optional; identical rollout control on web and worker; defaults to `monolith` | Accepts only exact `monolith`, `shadow`, or `partitioned`. Absent or invalid values resolve to `monolith`. `shadow` is the only partition-writer mode and keeps monolith as the sole returned read while synchronizing and comparing partitions. `partitioned` freezes scheduled, manual, and queued partition writes, keeps evidence monitoring and legacy monolith synchronization active, and serves only manifest-scoped partition reads with no silent monolith fallback. Return to exact `shadow` to refresh and reseal partitions; restore exact `monolith` for read rollback. This release does not mutate any deployed value. |
| `ARCANOS_BACKSTAGE_NOTION_PARTITION_CURSOR_SECRET` | Required on web for exact `shadow` or `partitioned` | Exact 32–4096 UTF-8-byte unpadded/non-placeholder server-only credential with no whitespace, distinct from every other purpose-bound credential. It seals new partition complete-scope cursors and must never be placed on workers, in Builder/client configuration, requests, logs, or source. |
| `ARCANOS_BACKSTAGE_NOTION_PARTITION_CURSOR_PREVIOUS_SECRET` | Optional on web during cursor-key rotation | Prior cursor credential accepted only for unsealing. It must satisfy the current-secret rules and remain distinct from the current key and every other registered credential. Retain it until cursors pinned to still-fresh manifests drain; removing it rejects remaining cursors sealed by the prior value. |
| `ARCANOS_BACKSTAGE_NOTION_SYNC_INTERVAL_MS` | Optional; worker only | Full-hierarchy sync cadence; default 900,000 ms, clamped to 60,000–86,400,000 ms. Partition synchronization uses the same cadence, delays its first run by one interval, and schedules again only after terminal cleanup. |
| `QUEUE_BACKSTAGE_NOTION_PARTITION_SYNC_TERMINAL_RETENTION_MS` | Optional on worker; defaults to 604800000 | Retains only completed/cancelled protected manual partition-sync job rows for 1 hour-30 days. Cleanup remains positively allowlisted and preserves active idempotency and observation windows. |
| `ARCANOS_BACKSTAGE_NOTION_RAG_MAX_STALENESS_MS` | Optional; web only | Maximum last-complete-verification age; default 86,400,000 ms, clamped to 300,000–604,800,000 ms. |
| `ARCANOS_GAMING_SOURCE_ACCESS_TOKEN` | Optional; required only for Arcanos Gaming source ingestion, refresh, and status Actions on the web service | Exact 32–4096-character visible-ASCII non-placeholder Bearer credential, distinct from every other canonical application credential. Configure it only on the web service and in the Arcanos Gaming Custom GPT Action authentication field; do not copy it to the worker service. It grants access only to the three `/gpt-access/gaming/sources/*` lifecycle routes. Generic GPT Access routes reject it, and the generic GPT Access token is rejected on the Gaming source routes. |
| `ARCANOS_CONTROL_PLANE_ACCESS_TOKEN` | Required on the web service when HTTP control-plane, AFOL decision/inspection, reinforcement feedback/inspection, Backstage state mutation, protected DevOps/PR diagnostic execution, legacy SDK/orchestration control, `/api/self-heal/*`, `/api/self-improve/*`, detailed self-heal status, or CLI self-heal inspection is used | Store the backend copy in web-service Railway Variables and deliver the identical credential securely to authorized daemon clients. It must remain distinct from approval, GPT Access, daemon, memory, worker-helper, automation, and other application credentials. Backstage mutation paths include direct, canonical GPT, GPT-selected `/dispatch`, and legacy module aliases; missing or invalid control-plane configuration fails them closed with 503. |
| `ARCANOS_CONTROL_PLANE_PRINCIPAL_ID` | Required with the control-plane access token | Server-owned operator identifier used for HTTP control-plane attribution. Do not derive it from request fields. |
| `ARCANOS_CONTROL_PLANE_SCOPES` | Required with the control-plane access token | Grant only intended operations. Manual partition shard enqueue, its actor-scoped status reads, the bounded universe diagnostics read, and the monolith authority-status read require `backstage:notion-sync`; enqueue also consumes a one-use challenge bound to actor, target, idempotency hash, and exact configuration. The authority view is `GET|HEAD /api/backstage/notion-partitions/:universeId/authority-status`; it reports only bounded identifier-free process-independent authority metadata and never admits protected generation. AFOL health/log/analytics and root `/memory`, `/memory/digest`, and `/reinforcement/metrics` reads require `arcanos:read`; `/api/afol/decide` requires `mcp:invoke` plus its issued one-use challenge; `/reinforce`, `/audit`, and `/reinforcement/judge` require `mcp:invoke`. Backstage `bookEvent`, `updateRoster`, `trackStoryline`, `saveStoryline`, `upsertStoryline`, and `appendCanonBeat` require `mcp:invoke` plus confirmation across every public HTTP alias; `/backstage/book-gpt` is included because it saves, while generation and simulation stay public. `/api/codebase/*` requires `repo:read`; direct PR analysis requires `repo:verify`; DevOps self-test/daily-summary execution requires `diagnostics:execute`; legacy SDK/orchestration reads require `arcanos:read`, while SDK mutations and orchestration reset/purge require `mcp:invoke` plus confirmation; prompt and AI-routing debug reads, self-heal reads, and detailed safety diagnostics also require `arcanos:read`; an active provider probe adds `self-heal:probe`; decisions require `self-heal:decide`; and `execute: true` adds `self-heal:execute`. Manual self-improve runs require both decision and execution scopes. Freeze, unfreeze, autonomy changes, and integrity-quarantine release require `self-improve:control`. Omit active grants unless the operator workflow explicitly needs them. |
| `PROMPT_DEBUG_TRACE_MODE` | Optional; defaults to `metadata` | Keep `metadata` in normal deployments. Use `off` to collect nothing. `full` can retain sensitive prompt and response prose after bounded redaction and should be enabled only for a short, approved diagnostic window. Invalid values fail closed to `off`. |
| `PROMPT_DEBUG_TRACE_PERSIST` | Optional; defaults to `false` | Only exact `true`, together with a valid byte cap, enables JSONL reads and writes. |
| `PROMPT_DEBUG_TRACE_MAX_BYTES` | Required only when persistence is enabled | Integer from 1,024 through 104,857,600. At capacity, new disk events are dropped without automatic truncation or rotation. |
| `PROMPT_DEBUG_EVENTS_PATH` | Optional | Selects the JSONL path only. Existing files can contain historical sensitive content and require separately approved operator cleanup. |
| `ARCANOS_DAEMON_ACCESS_TOKEN` | Required on the web service when `/api/daemon/*` is used | Exact 32–4096 character credential with no whitespace or placeholder text, distinct from every credential in the canonical ARCANOS application-auth registry. Store it only in Railway Variables and configure the identical value on the bundled Python daemon. Daemon requests send only `x-arcanos-daemon-token`; missing or invalid web configuration intentionally returns `503 DAEMON_AUTH_UNAVAILABLE`. Roll out the web and daemon settings together because registry, heartbeat, command, result, and confirmation requests all fail closed. This shared token blocks anonymous transport access but does not identify individual daemon instances. |
| `ARCANOS_MEMORY_ACCESS_TOKEN` | Required on the web service for protected memory/session APIs and exact GPT memory interception | Exact 32–4096 character credential with no whitespace or placeholder text, distinct from every credential in the canonical ARCANOS application-auth registry. Store it only in Railway Variables and deliver it to memory and `/api/sessions*` clients through the `x-arcanos-memory-token` header. Missing or invalid configuration intentionally returns `503 MEMORY_AUTH_UNAVAILABLE`; configure clients and the web service together during rollout. This deployment-wide token does not establish tenant ownership or per-session authorization. |
| `ARCANOS_WORKER_HELPER_TOKEN` | Optional; required for token-authenticated direct worker control and remote worker-helper repair | Exact 32–4096 character credential with no whitespace or placeholder text, distinct from every credential in the canonical ARCANOS application-auth registry. Store it only in Railway Variables. Inbound requests may use one custom-header or Bearer carrier; bundled-script and remote-actuator requests use only `x-arcanos-worker-helper-token`. Configure the identical value on both the calling service and target service. Direct worker run and direct worker heal also require separate action confirmation; both heal HTTP entry points share an authenticated-principal rate limit. |
| `SELF_HEAL_WORKER_SERVICE_URL` | Optional remote repair actuator origin | Explicit exact HTTPS origin for the target worker-helper HTTP service. Exact HTTP is accepted only for loopback, so deployed Railway targets must use HTTPS. Compatibility aliases are `WORKER_HELPER_BASE_URL`, `RAILWAY_SERVICE_ARCANOS_WORKER_URL`, and `ARCANOS_WORKER_PUBLIC_URL`; every configured alias must resolve to the same origin. |
| `ARCANOS_GPT_ACCESS_BASE_URL` | Required for GPT Action import | Public HTTPS origin advertised by `/gpt-access/openapi.json`; do not rely on request headers in production. |
| `ARCANOS_GPT_ACCESS_SCOPES` | Required for generic protected GPT access | Grant only the scopes needed by generic gateway operations. Async job submission and result retrieval use `jobs.create,jobs.result`; add other read, recovery, or capability scopes only when intentionally enabled. The dedicated Backstage read/canon and Gaming source lifecycle credentials do not use generic GPT Access scopes. A generic token can still reach the Backstage canon route only with `capabilities.run`, backend confirmation, and the exact server-side module-action allowlist; it cannot reach either exact Backstage read. |
| `GPT_ACCESS_NL_DISPATCH_MODE` | Optional, web service only | When unset, `/gpt-access/dispatch/run` uses `hybrid` if the web service has a real resolved OpenAI key and `rules` otherwise. Valid values are `rules`, `hybrid`, and `llm_first`; invalid values resolve to `rules`. Set `rules` to force deterministic dispatch. |
| `GPT_ACCESS_DISPATCH_MODEL` | Optional | Semantic dispatch uses the shared intake role, `gpt-6-luna`. This value may confirm that model; a conflicting override fails before transport and retains existing deterministic fallback and policy checks. |
| `GPT_ACCESS_DISPATCH_LLM_TIMEOUT_MS` | Optional | Defaults to `5000` and caps at `10000`; timeout/failure never executes an LLM plan and can only fall back through deterministic rules and policy checks. |
| `ARC_LOG_PATH` | Optional | Defaults to `/tmp/arc/log`. |
| `GPT_FAST_PATH_ENABLED` | Optional | Defaults to `true`; disables inline prompt-generation fast path when set to `false`. |
| `GPT_FAST_PATH_MODEL` | Ignored | Inline authoritative output uses the executing service's selected [final authority](CONFIGURATION.md#trinity-and-clear-model-lanes). The helper classifier's eligibility rules remain unchanged. |
| `GPT_FAST_PATH_TIMEOUT_MS` | Optional | Defaults to `8000`; inline model timeout for fast-path requests. |
| `GPT_FAST_PATH_GPT_ALLOWLIST` | Optional | Comma-separated GPT IDs allowed to use fast path; empty means all GPT IDs. |

Native PR previews keep the worker passive and run a credential-empty sealed
web application that does not mount the manual partition-sync control plane.
Preview success therefore proves the exact-SHA build, integrity gate, and
contained startup only. It does not prove control-plane authentication,
PostgreSQL admission/claiming, live Notion capture, embedding calls, or manual job
execution; focused mocked suites and PostgreSQL 18 CI are authoritative for
those effects.

The public worker-helper status command does not carry the worker-control token.
Protected helper commands fail locally when the caller's env-only credential is
missing, invalid, or colliding; there is no credential CLI flag. Credentialed
script and actuator requests reject redirects. Remote actuator status remains
unavailable for a missing token or any invalid/conflicting URL alias, and the
token is re-resolved immediately before fetch. Remote repair responses are
limited to 64 KiB of JSON and projected into an allowlisted result with a
locally generated message rather than forwarding target-controlled text or the
target response wholesale. A remote helper target must serve
`POST /worker-helper/heal` through the application router. The dedicated
Railway worker health listener exposes only health and readiness.

Environment separation:
- The application partial opts out of all variable management. Keep production and development variables in their respective Railway environments.
- Keep secrets per environment in Railway Variables.
- Configure separate Railway services for web and worker when async GPT jobs must complete in the background.
- `GPT_ACCESS_*` natural-language dispatch variables do not change or recycle the worker service. Worker recycle/recover dispatch uses registered privileged actions, requires explicit `workers.recover` scope plus confirmation, and reclaims stale queue jobs through the approved recovery runner.
- Dispatch confidence thresholds are fixed code policy, not Railway variables: readonly `0.65`, privileged `0.78`, and destructive `0.90`.
- Confirm each service role through an approved control plane against the exact project, environment, and service. Do not reproduce raw variable output in reports.

### Daemon system-state configuration and acceptance

The Python daemon reads state through authenticated `GET /system-state` on the
web service. `POST /system-state` remains a mutation operation requiring
`mcp:invoke` and an issued, one-use confirmation bound to the principal and
request. Do not grant mutation scopes merely to restore reads.

A read-only, names-only audit on 2026-11-03 found
`ARCANOS_CONTROL_PLANE_ACCESS_TOKEN`, `ARCANOS_CONTROL_PLANE_PRINCIPAL_ID`, and
`ARCANOS_CONTROL_PLANE_SCOPES` absent from production **ARCANOS V2** and
**ARCANOS Worker**, and absent from shared variable names. Neither service had
staged changes. This confirms the configuration gap reported in the November 2
investigation; it does not reproduce its nine historical requests or establish
live authenticated acceptance. No secret values were retrieved.

For a separately authorized configuration change in project **Arcanos**, environment
**production**, service **ARCANOS V2**:

| Variable | Required configuration |
| --- | --- |
| `ARCANOS_CONTROL_PLANE_ACCESS_TOKEN` | Provision a dedicated 32–4096 visible-ASCII, non-placeholder credential without whitespace, distinct from every purpose-bound application credential. Deliver the identical value securely to the daemon environment under this name. Do not generate, copy, or print it in a command transcript. |
| `ARCANOS_CONTROL_PLANE_PRINCIPAL_ID` | Set an operator identifier, such as `operator:daemon-system-state`, selected by the server operator. This identifier is not a caller-supplied session identity. |
| `ARCANOS_CONTROL_PLANE_SCOPES` | Set `arcanos:read` for this read-only workflow. Any additional scope needs its own intended operation and authorization. |

Keep these settings service-scoped on web; do not add them to shared variables
or **ARCANOS Worker**. The worker does not serve the normal web system-state
router. Leave GPT Access, daemon-coordination, automation, Railway, OpenAI, and
approval credentials unchanged. A names-only audit cannot prove a credential's
format, non-collision, runtime injection, or equality with the daemon copy.

Missing/invalid server token or principal, a colliding credential, or malformed
scope configuration returns `503 CONTROL_PLANE_AUTH_UNAVAILABLE`. Empty/absent
scopes grant no operations and return `403 CONTROL_PLANE_SCOPE_DENIED` after valid
authentication. Missing/invalid client bearer returns
`401 CONTROL_PLANE_AUTH_REQUIRED`. Confirmation rejection is a separate POST
response, not evidence of provider failure. GPT success does not prove any of
these control-plane conditions; intermittent provider timeouts require separate
investigation.

Bounded acceptance after explicit configuration/deployment approval:

1. Record the approved action, exact project/environment/web service, release SHA,
   expected web rollout, and rollback plan before changing variables. Preserve the
   previous configuration securely for rollback without logging values. This
   procedure does not itself authorize credential provisioning or deployment.
2. Verify the released SHA and variable names through Railway. Use the repaired
   daemon with its dedicated credential and HTTPS web origin; make one
   `request_system_state()` call with a synthetic session identity. Require GET,
   HTTP 200, `ok: true`, expected state structure, and `Cache-Control: no-store`.
   Retain only status/method and redacted assertions, not state, session URLs,
   headers, or credentials. The state handler may initialize in-process session
   state; it does not invoke inference or apply a patch.
3. At most one missing-bearer GET and one synthetic-invalid-bearer GET may verify
   401 rejection within that approved window. Do not test missing server settings
   or scope denial by removing production variables; isolated regression tests
   cover those cases. Do not POST, invoke GPT, probe providers, or mutate state
   as part of this read acceptance.
4. If any check fails, stop and classify configuration, bearer, scope, transport,
   or backend failure. Do not retry through generation or broaden scopes. Roll
   back only the approved web configuration/release if authorized, and report
   the authenticated live path as **BLOCKED** until it has actually passed.

Automated Python/backend and loopback HTTP fixtures are isolated acceptance
evidence. They do not establish production credential configuration or live
acceptance, and sealed PR previews do not mount this authenticated route.

### Disposable Backstage durable heavy-flow proof

`scripts/railway-backstage-heavy-proof-supervisor.mjs` is a non-production,
one-shot start command for proving the Backstage durable queue boundary. It is
not the canonical Railway start command and must never be configured on the
canonical project. The supervisor validates the disposable target, performs a
role-ordered read-only database preflight, then starts the unchanged
`scripts/start-railway-service-with-integrity.mjs` wrapper. The worker also
starts the credential-free loopback OpenAI fixture. A fixed fictional SDK key
exists only in the supervised application children: the worker points to that
fixture, while the web child remains pinned to a dead loopback. After the
parent binds the
PostgreSQL URL to the exact private host, port, database, credentials, and an
empty query string, it derives `sslmode=no-verify` only for the application
child because the disposable Railway PostgreSQL template uses a self-signed
TLS chain. That child connection is encrypted without authenticating the
server certificate; the parent preflight and later attestor retain the raw
query-free private-network URL. This is a disposable compatibility measure,
not authenticated-TLS proof, and it never sets a process-wide TLS bypass.

The approved target is a new disposable project in the approved workspace,
named `arc-pr<PR>-heavy-<suffix>` with a 1-14 character lowercase
alphanumeric/hyphen suffix and no more than 32 total characters, with one
isolated environment named `backstage-heavy-pr-<PR>-e2e`, exactly the services
`Postgres`, `Redis`, `arcanos-worker-pr<PR>-heavy`, and
`arcanos-web-pr<PR>-heavy`, and exactly two READY volumes mounted at
`/var/lib/postgresql/data` and `/data`. Both application services use one
replica. Apply only the `backstageHeavy` start option in the
[disposable profiles](../infra/railway/isolated-profiles.ts) on these services.
It specifies the exact start command
`node scripts/railway-backstage-heavy-proof-supervisor.mjs`; do not let the
application or sealed-preview settings override the proof supervisor or the
role-specific pre-deploy checks below. Set a 60-second drain interval and
restart policy to `NEVER` with zero retries: the fresh-database preflights
deliberately make this proof non-restartable. Only the web service receives an
HTTP domain. PostgreSQL, Redis, and the worker receive neither an HTTP domain
nor a TCP proxy.

Configure each Railway `preDeployCommand` as an exact one-element array. The
worker value is
`["node scripts/railway-backstage-heavy-db-preflight.mjs --mode empty"]`; the
web value is
`["node scripts/railway-backstage-heavy-db-preflight.mjs --mode schema"]`.
Railway runs that command in a separate container, so deployment instance
history may temporarily retain one `EXITED` or cleaned `REMOVED` historical
record beside the one `RUNNING` application instance. The proof validates
exactly one running instance, at most one such terminal record, matching
latest/active instance identity, and the independent one-replica manifest and
region settings; it does not use the id/status-only historical record to claim
per-container attribution or equate history length with replica count.
These sealed checks run from the application images, which contain Node and the
exact tracked source. They bind the mode to the Railway role and revision, use
only the exact private PostgreSQL reference, and emit a fixed success sentinel,
an exact allowlisted nonsecret failure code, or one generic error sentinel for
every unclassified failure. They do not run inside the PostgreSQL template
container or initialize schema.

Both application roles require the exact marker
`ARCANOS_BACKSTAGE_HEAVY_PROOF_TARGET=dedicated-backstage-heavy-preview-v1`,
one shared bounded `ARCANOS_BACKSTAGE_HEAVY_PROOF_RUN_ID`, exact Postgres and
Redis service ID/name/private-host markers, the exact lowercase revision in
`ARCANOS_BACKSTAGE_HEAVY_PROOF_SOURCE_SHA`, `ARCANOS_PREVIEW_ISOLATION=true`,
`FORCE_MOCK=true`, `ALLOW_MOCK_OPENAI=true`, and
`OPENAI_API_KEY_REQUIRED=false`. They share one fresh payload-protection key
and have no previous key. Neither role's service configuration or supervisor
parent contains a provider key. Each validated application child derives the
same fixed fictional SDK key so the adapter can initialize for readiness. The
worker alone receives
`ARCANOS_PREVIEW_OPENAI_FIXTURE=backstage-heavy-compact-retry-v1` and the
loopback base URL; it has no Booker access token or job-read secret. The web
alone receives the dedicated Booker access token, a distinct job-read secret,
`ARCANOS_BACKSTAGE_BOOKER_ASYNC_GENERATION_ENABLED=true`, and the dead
loopback base URL, so any unexpected provider call fails closed. Do not
configure any real provider key, alternate provider base, database/Redis alias,
proxy/preload option, or external Notion variable on either role.

The proof source marker is required because the authorized runner removes
automatic GitHub triggers and deploys an explicit commit through Railway's
control plane. `RAILWAY_GIT_COMMIT_SHA` is therefore optional; if Railway
provides it, it must exactly match the proof marker. The runner separately
supplies the same revision in the deploy request and verifies it in each
deployment manifest, so the application variable is not the sole provenance
authority.

The authorized run order is:

1. Before application deployment, attest the exact project, environment,
   four-service/two-volume topology, private data hosts, absence of public data
   exposure, exact source revision, one replica per app, and fresh disposable
   data-service ownership. Do not run an initializer or migration command;
   database emptiness is established by the worker pre-deploy check in step 2.
2. Deploy the worker at the exact revision first. Its sealed pre-deploy check
   requires exactly zero non-system PostgreSQL tables, and the supervisor's
   read-only startup preflight then requires `public.job_data` and
   `public.job_events` to be absent. Normal worker bootstrap may create them
   only after the integrity wrapper passes.
3. After worker readiness, deploy the web at the same revision. Its sealed
   pre-deploy check and supervisor startup preflight both require the two job
   tables to exist and both to contain zero rows.
4. Run `scripts/railway-backstage-heavy-e2e-probe.mjs` only with both
   `--execute` and `--allow-network`. The dry-run default makes no network
   request. The executable re-attests the Railway control plane before the two
   identical authenticated submissions and never supplies an explicit
   idempotency key.
5. Run `scripts/railway-backstage-heavy-at-rest-attestor.mjs` inside the exact
   worker only with both `--execute` and `--allow-database-read`. It uses a
   read-only transaction and bounded loopback attestation; it neither decrypts
   payloads nor changes database state.
6. Preserve only bounded, secret-free output, then delete the whole disposable
   project. Verify the project and web domain are gone and separately confirm
   the canonical services/deployments were unchanged.

A passing run proves the authenticated route selected the heavy queued policy,
two actor-and-semantic-identical requests produced one derived-idempotency job,
the worker renewed its lease, the fixture observed exactly one provider-health
model-list check, an incomplete 6,000-token Responses attempt, and one
fresh compact retry, and the capability-protected terminal read returned the
encrypted-at-rest result. It is proof-supervised normal application/worker
evidence, not canonical top-level start-command parity, a real OpenAI or Notion
credential test, model-quality evidence, a production deployment, or rollback
proof. A local operator orchestration file under `.codex-local/` may coordinate
the disposable run, but it remains untracked and is never release evidence.

### Disposable self-healing Worker acceptance profile

The existing [Backstage supervisor](../scripts/railway-backstage-heavy-proof-supervisor.mjs)
has a separate, explicit `--self-heal-preview-v1` entry for PR #1544's
`worker-coordinator-v1` acceptance profile. The
[profile implementation](../scripts/railway-self-heal-preview-profile.mjs)
retains the normal integrity wrapper, role launcher and compiled Worker entry
path. PR #1557 adds the separately admitted `worker-inference-containment-v1`
profile for eight-slot inference containment. The original heavy-proof mode, native passive preview and production
startup commands retain their existing contracts. This runbook describes the
implementation and prerequisites; it is not a deployment or acceptance receipt.
No deployment is established by adding the profile or passing its local tests.

Use only a fresh dedicated project `arc-pr1544-heavy-<suffix>` and one
environment `backstage-heavy-pr-1544-e2e` (optionally followed by a hyphen and
1–16 lowercase alphanumeric characters). The project suffix is 1–14 lowercase
alphanumeric/hyphen characters, starts alphanumeric, and the full project name
is at most 32 characters. The exact four-service topology is `Postgres`,
`Redis`, `arcanos-worker-pr1544-heavy`, and `arcanos-web-pr1544-heavy`; its two
fresh private volumes mount at `/var/lib/postgresql/data` and `/data`.
Application roles each have one replica. PostgreSQL, Redis and Worker have no
public domain or TCP proxy; only web may have a temporary HTTPS domain. Keep
the project private and provider-native PR deployments disabled. Do not reuse
canonical or Live PR 1527 resources, copy production variables, or add this
profile to the native preview base.

For PR #1557, use the same isolation and lifecycle with independently owned
`arc-pr1557-heavy-<suffix>`, `backstage-heavy-pr-1557-e2e[-suffix]`,
`arcanos-worker-pr1557-heavy`, and `arcanos-web-pr1557-heavy` identities.
The cleanup receipt must identify PR 1557. The closed ownership allowlist admits
only 1544 and 1557 and rejects mixed names. Never reuse PR #1544 resources or
receipts. The original 32-case coordinator matrix rejects a PR #1557 manifest;
it cannot stand in for containment acceptance.

The [inference containment runner](../scripts/self-heal-inference-preview-acceptance.mjs)
executes one named PR #1557 case at a time with the same receipt-bound transport.
Run `idle_off` and `idle_on` for twenty real scheduler callbacks each, after
the healthy slots naturally exceed the inactivity threshold. `running_off`
and `running_on` hold one ordinary database-backed job while twenty serial
production evaluations inspect the other seven idle slots; this is explicitly
different from twenty scheduler callbacks. The runner checks provider receipts,
runtime telemetry, slot health, and the real job's claim/completion events.
Containment counters observe new telemetry emissions in the current process
from controller installation through shutdown drain. Redis history hydration,
persisted event-ID renumbering, and eviction from the 100-event history ring do
not contribute to those counters. Missing, duplicate, out-of-order, or unreadable
emissions permanently mark that controller's evidence incomplete; inspection
also checks for a missed final emission after asynchronous diagnostics. A restart
has a new process identity and counter baseline, while shared admission ledgers
remain durable. The late-completion case still requires complete evidence on
both sides of a restart and separately checks the unchanged ledger and provider
request receipts.
The ordinary worker can sleep for 30 seconds between empty-queue claims. The
running-job pickup and dependency-failure observation windows therefore allow
45 seconds, including transport and health-snapshot margin. The fixed preview
claim fault also lasts at most 45 seconds or 64 attempts, and ends sooner at
lease expiry. Dependency evidence must show a new actual claim failure in the
same process and arm window; an old persisted failure or an expired arm cannot
satisfy it. Before creating the fixed pending job, the runner checks absence,
proves the initial failure, and explicitly renews the bounded fault. It then
requires another fresh failure and pending-queue observation before diagnosis.
These pre-claim bounds do not extend Core's 12-second request deadline, the
30-second SDK/held-response bounds, or the 40-second late-work fixture.
`diagnosis_once` first sends the fixed Worker-only `containment_diagnose_no_ai`
command against that measured pending dependency incident. It calls the production
decision service with inference explicitly disabled and repair execution forbidden.
The proof requires an actionable rules recommendation, `inference_not_requested`,
complete counters with zero provider/repair delta, unchanged shared admission
ledgers, and zero Worker/V2 provider wire requests. This tests service-level AI
intent; it does not replace normal HTTP bearer authentication coverage. These
observations finish before the paid hold is armed. The case then holds an
authorized bounded Worker Core diagnosis while V2
attempts diagnosis against the same Redis ledger. It requires a concurrent
in-flight denial without a V2 provider request, then checks completion and
the subsequent shared cooldown. A fixed pending job during the bounded claim
failure supplies real backlog evidence; it must complete after fault restoration.

`probe_rotation`, `metadata_recovery`, and `uncertain_restart` exercise the
fixed fictional credential and contained provider faults. Run only cases that
fit the immutable lease and actual admission budgets: cases never clear Redis
ledgers, advance time, reset cooldowns, or release uncertain reservations.
A denied case is reported as blocked, not successful recovery. An unresolved
request remains reserved across restart. Operator reconciliation requires
independent terminal-request and ownership evidence and is not automated by
this runner. Local injected transports and clocks produce `SYNTHETIC_ONLY`
results; only the attested Railway transport can produce hosted `VERIFIED`
receipts. Neither classification establishes production acceptance.

`redis_recovery` uses the existing owned Redis restart to test an otherwise
eligible Worker diagnosis during an actual dependency outage. It retains the
original fictional credential and both admission ledgers. Its read-only
eligibility evidence uses the production ledger parser and Redis time, requires
a healthy provider, no rejected identity or unresolved reservation, fewer than
two retained diagnosis attempts, and no diagnosis failure history. A prior
successful diagnosis must finish its real 30-minute cooldown; insufficient
lease time blocks the case without changing policy or history. The fixed `I04`
literal job supplies fresh pending-work evidence without another provider call.
The stopped Worker arms one bounded subscription to the real Redis lifecycle,
then invokes the ordinary recommendation-only diagnosis on the first unavailable
transition. A successful proof requires `coordination_unavailable`, an actionable
deterministic recommendation, zero Worker/Web provider requests and repairs,
unchanged ledgers, both roles' Redis recovery, and normal literal-job completion.
A missed outage, expired incident, unrelated denial, or early recovery blocks
proof. Cancellation, the existing 35-second operation deadline, and shutdown
all remove the subscription; the controller never fabricates Redis state.

For same-identity acceptance, run `redis_recovery` after `diagnosis_once` and its
natural cooldown, then `uncertain_restart` before any credential-rejection case.
The uncertainty case now keeps the original fictional credential through the
request, Worker restart, denial and restoration; it neither rotates credentials
nor resets admission history. `probe_rotation` remains extended rotation evidence
and cannot substitute for this same-identity sequence. A retained failure,
uncertain hold, or exhausted budget is a blocked prerequisite, not permission to
create a fresh ledger or alter its timestamps.
The recovery cases also inspect the production merged provider-health snapshot
through a PR1557-only allowlisted projection. Actual failure and later successful
probe timestamps must retain the historical failure while clearing its effective
failure category/status and restoring health. Cooldown and hourly-budget denials
must leave that recovered snapshot unchanged. No fixture sets timestamps or
provider-health state; this proves older-failure precedence after recovery, not
arbitrary clock-skew or stale-cache behavior. Provider URLs, credential identities,
raw errors, and model configuration are excluded from the projection.
Before recovery, `metadata_recovery` also waits for the actual timeout failure to
age beyond the runtime-projected, fixed 120-second freshness window. With eight
healthy idle workers and no queue work, an explicit manual diagnosis must retain
the deterministic provider recommendation but return `no_actionable_incident`
without provider requests, repairs, actions, or changes to either Redis ledger.
The diagnosis ledger must remain absent. Runtime timestamps and the unchanged
failure snapshot establish age; no fixture advances clocks or rewrites health.

The separate `late_completion` case requires a fresh diagnosis ledger and an
unused `I03` attempt 1 in another independently owned scope. Its fixed
`inference_late_completion_next` provider command accepts one validated paid
request and performs 40 seconds of synthetic server work. Explicit client
cancellation closes the SDK request without shortening that work. The provider
receipt records the client-close and work-completion timestamps separately;
`synthetic_work_completed_after_client_close` with `responseDelivered: false`
proves synthetic work became terminal after disconnection, not that a response
reached a closed client or that a real provider completed inference. Release and
healthy-reset controls cannot accelerate accepted work. Shutdown or lease
expiry records `synthetic_work_cancelled`, which cannot satisfy this case.
Arming and accepting work each require more than 45 seconds of lease remaining.
The production SDK deadlines, retry settings, admission budgets, and durable
reservation behavior remain unchanged. Core's direct-answer stage retains its
shorter 12-second deadline; the cancellation proof requires the operator command
and client close before that deadline. The concurrent-diagnosis verifier refreshes
the incident before dispatch and reuses terminal command receipts so its control
round trips do not unnecessarily consume the completion window.
The real Core direct-answer stage has a 12-second deadline. The case must
observe both the operator cancellation and client close before that deadline,
measured from the diagnosis run start, to distinguish cancellation from timeout.

Keep the individual cases and their evidence distinct. A supplemental fresh
scope can perform the fixed 403 metadata probe, wait the real 60-second probe
cooldown, rotate to the other fictional identity, and perform a 429 completion
probe before `late_completion`. A subsequent 503 probe must wait until the
rolling-hour budget actually admits it. Never reset either ledger to fit a case
schedule. The late-completion case verifies retained reservation state after
terminal work and Worker restart; it does not reconcile that reservation. Its
terminal-work evidence requires a separately reviewed exact-token operator
procedure rather than the original transport-cancellation receipt reader.

```text
node scripts/self-heal-inference-preview-acceptance.mjs --manifest <absolute-manifest-path> --evidence-directory <new-absolute-case-directory> --case idle_off
node scripts/self-heal-inference-preview-acceptance.mjs --manifest <absolute-manifest-path> --evidence-directory <new-absolute-case-directory> --case idle_off --execute --allow-network
```

Both roles require the existing heavy-proof target, run, exact source and
private data-identity markers, plus the
[self-healing profile settings](CONFIGURATION.md#disposable-self-healing-preview-profile).
Use fresh preview-only database/Redis credentials and purpose-bound application
secrets. The supervisor accepts a literal input allowlist, derives the fixed
fictional provider key only for its application child, and discards ambient
administration/provider authority. The parent retains the original sealed mock
admission and web dead-loopback base `http://127.0.0.1:9/v1`. Only this profile's
application children derive normal SDK flags (`FORCE_MOCK=false`,
`ALLOW_MOCK_OPENAI=false`, `OPENAI_API_KEY_REQUIRED=true`), a fixed fictional
key and the contained adapter at `127.0.0.1:8766` in each role pod. Web derives a
distinct preview GPT Access token with only `runtime.read` and a loopback
advertised origin. This is not a platform egress firewall: independently
attest source, resources and credential isolation before attaching code.

Worker concurrency is two for the coordinator profile and eight for PR #1557's
containment profile, with the ordinary 5-second heartbeat, 15-second lease and
30-second coordinator defaults. Resume recognizes only the exact
`self-heal-preview-<runId>-slot-1` through the selected profile's last slot.
Production service overrides can start the role launcher directly, select
`/healthz`, or add Notion diagnostic preloads. Record those effective settings
independently: this preview deliberately retains the maintained integrity
wrapper and `/readyz`, omits production Notion credentials/preloads, and does
not prove equivalent running production configuration or external-provider recovery.

The immutable issue/expiry pair must be canonical UTC ISO timestamps, with
expiry after issue and at most **7,200,000 ms (two hours)** later. A restart
does not extend that deadline. Expiry closes test controls and stops the
supervised workload. Runtime expiry alone does not delete Railway resources
or end storage charges; the external cleanup watchdog below owns deletion.

Before attaching source or starting applications:

1. Refresh PR head/base and review/check state; validate the exact committed
   source with the supported local/CI matrix. Record the final source SHA and
   the clean reviewed operator checkout separately from application credentials.
2. Verify authenticated create/inspect/delete capability against the intended
   workspace and authenticated Railway SSH process inspection **before creating
   billable resources**. The fixed control client requires an already authorized
   SSH identity; CLI account authentication alone is insufficient. Do not register
   a new account-wide SSH key under preview-only authority. If process inspection
   is unavailable, stop before provisioning or deploying the applications.
   Create only the empty dedicated project/environment, immediately
   record their returned immutable IDs, and prepare the cleanup receipt outside
   the repository. Never infer target identity from a local Railway link.
3. Arm the receipt-bound watchdog while the project is empty and require its
   `WATCHDOG_ARMED` receipt before provisioning billable services. Configure
   the four fresh services, private data references, volumes, one-replica
   limits and all role-specific settings before source attachment. The cleanup
   predicate also permits a partial version of this exact topology.
4. Stage the [selfHealPreview service options](../infra/railway/isolated-profiles.ts)
   on both disposable roles. Require `build.builder=DOCKERFILE`, `build.dockerfilePath=Dockerfile`, and
   `deploy.startCommand=node scripts/railway-backstage-heavy-proof-supervisor.mjs --self-heal-preview-v1`.
   Verify the effective configuration on each deployment.
   Set Railway healthcheck `/readyz`, restart policy `NEVER`, zero retries,
   zero deployment overlap and a 60-second drain interval. This profile uses
   its own ownership preflight: do not inherit the original heavy mode's
   `--mode empty`/`--mode schema` pre-deploy commands. A controlled restart
   requires renewed ownership checks within the same fixed lease.
5. Obtain one public self-signed certificate only from the independently owned
   preview PostgreSQL instance. It must have exact DNS SAN
   `postgres.railway.internal` and remain valid through the fixed lease. If the
   template certificate cannot authenticate that host, configure a new certificate
   only inside the owned preview PostgreSQL pod through the authorized procedure;
   its private key must never leave that pod. Otherwise stop before application
   deployment. Never use a production certificate/key or disable verification.
   Supply Docker build arguments `ARCANOS_SELF_HEAL_PREVIEW_PROFILE`,
   `ARCANOS_BACKSTAGE_HEAVY_PROOF_SOURCE_SHA` and
   `ARCANOS_SELF_HEAL_PREVIEW_DATABASE_CERTIFICATE_PEM` with the same admitted
   profile, exact source SHA and public PEM as runtime. The opt-in build writes
   `/app/config/self-heal-preview-database-ca.pem` root-owned and readonly before
   hashing configuration into its artifact; startup checks the exact fingerprint
   before SQL. Normal app clients use the fixed CA file with `sslmode=verify-full`;
   direct preview clients enforce the same CA and hostname verification.
   Attach `pbjustin/Arcanos` only with the
   explicit commit pin after all isolation/configuration checks; source
   live attachment can immediately build/deploy. Use staged source attachment
   with an explicit environment and SHA for admission preflight. Apply reviewed
   staged configuration with `environmentPatchCommitStaged(skipDeploys: true)`,
   verify zero deployments, then deploy each role explicitly at the pinned SHA.
   Reconfirm automatic branch pushes cannot deploy and attest the returned
   deployment source/manifest.
6. Deploy Worker first, then web at the same SHA. The Worker must first create
   an ownership receipt in an otherwise empty database; normal Worker startup
   creates application schema. Resume requires the identical run, source,
   compiled digest, certificate fingerprint and resource identity, existing job tables, no foreign jobs
   or orphan events, and no active job lease. A held PostgreSQL advisory lock
   admits one supervisor per role; loss of its connection stops the workload.
   This preview receipt is not a replacement for normal durable claim fencing.
7. Independently verify Railway readiness, one active deployment/replica per
   role, manifest/source identity and artifact digest before any fault command.
   Then inspect coordinator state in that exact process. A heartbeat, health
   response or configured policy is insufficient coordinator evidence.

The Docker build writes an exclusive, read-only
`scripts/self-heal-preview-artifact.json` containing the source SHA and a
SHA-256 inventory of emitted application/workspace output, scripts,
configuration and package manifests. The supervisor recomputes it before
database preflight, and the preview image makes executable paths root-owned
while retaining writable runtime data directories. Compare its source/digest
with the independently attested exact-commit deployment; the source variable
alone is not artifact provenance. Local artifact checks use:

```text
node scripts/self-heal-preview-artifact.mjs --verify --source-sha <exact-40-hex-SHA>
```

The [control client](../scripts/self-heal-preview-control.mjs) runs inside an
independently attested Railway SSH instance selected by explicit project,
environment, service and current deployment/instance identity. It accepts no
URL, token, SQL, shell snippet or arbitrary payload argument. It reads the
purpose credential from that preview's environment and reaches only loopback
port **8791** for process control, or **8766** for provider-fixture control.
Neither port is exposed publicly. Request authentication precedes body reads;
process controls allow at most 4 KiB per command, 64 KiB per response, 120
requests/minute and 2,000 requests per process, with one command in flight.
The client bounds each request to six seconds and checks returned identities.
The external operator CLI retains its configured `HTTP_PROXY`, `HTTPS_PROXY`
and `NO_PROXY` transport settings. These operator settings are not passed to
the application or fixture children; their existing proxy prohibition remains.

Examples executed only inside the admitted instance:

```text
node scripts/self-heal-preview-control.mjs artifact
node scripts/self-heal-preview-control.mjs inspect
node scripts/self-heal-preview-control.mjs command duplicate_start
node scripts/self-heal-preview-control.mjs command observation_throw_once
node scripts/self-heal-preview-control.mjs command database_failure_once
node scripts/self-heal-preview-control.mjs command tick
node scripts/self-heal-preview-control.mjs fenced-job create E02 1
node scripts/self-heal-preview-control.mjs fenced-job inspect E02 1
node scripts/self-heal-preview-control.mjs web-job run 1
node scripts/self-heal-preview-control.mjs provider timeout_next
node scripts/self-heal-preview-control.mjs command trinity_run
node scripts/self-heal-preview-control.mjs provider inspect
node scripts/self-heal-preview-control.mjs command policy_restore
```

Select the remaining fixed commands from the client's exported allowlist.
Policy cases change only the seven reviewed process settings and this run's
dedicated kill-switch key. Observation starts with self-improvement disabled,
autonomy zero and predictive execution disabled; permitted actuation requires
the explicit `policy_allowed` case and normal action-boundary authorization.
`policy_restore` restores the captured process policy. The ordinary five-second
`hold_observation_once` cancels on shutdown; a later platform restart cannot
prove that evaluation was still active when its signal arrived. For A06/E06,
execute `node scripts/self-heal-preview-control.mjs shutdown-held A06` (or E06)
only in the independently attested Worker instance. This fixed operation binds
the actual Worker PID/start identity, holds a preview-database advisory barrier
for at most five seconds, and signals its verified integrity-wrapper parent
with SIGTERM. The normal wrapper and launcher forward that signal to the Worker.
It independently verifies the launcher's readiness returns 503 while draining and
independently observes the live process, its actual Redis client and the
provider fixture while the evaluation remains held. The real Worker cleanup
awaits persist closed phase receipts before and after Redis shutdown; independent
client disappearance on the same Redis server identity corroborates the effect.
No arbitrary PID, SQL, signal,
URL or timeout is accepted. The barrier expires if its controller disappears.

The initiating SSH connection may end with its pod. Read its owner-, source-,
deployment-, process- and scenario-bound PostgreSQL journal from the surviving
Web instance with `node scripts/self-heal-preview-control.mjs shutdown-receipt
A06` (or E06), and independently verify the old Railway instance has ceased
running, replacement ownership and fenced-job continuity. A signal, a stopped
event, automatic barrier expiry or a successful cleanup log alone is insufficient.
PostgreSQL availability through drain is observed; the Worker does not acquire
a new database-close call for this test. A forced kill or drain timeout is a
failed shutdown proof. Initial
`STARTUP_MODE=scheduler-failure` is Worker-only and must never report ready.
That mode samples the normal launcher's actual loopback `/readyz` 503/starting
response before returning the control bootstrap handle. Its separate, immutable
preview-database startup receipt retains whether readiness ever committed and
the actual scheduler counters after failed startup drains. From the surviving
Web instance, `node scripts/self-heal-preview-control.mjs
startup-failure-receipt` reads only that run's A04 record. Correlate its failed
deployment/process/artifact with independent Railway failure and stopped-instance
observations, then restore normal mode on the same owned Worker, refresh the
deployment manifest and independently verify fenced A04 attempt 2. Stop the old
owner before this failed generation starts; zero deployment overlap alone cannot
release its session lock. A deployment failure or a missing SSH response without
the actual pre-initialization 503 receipt remains blocked.

`trinity_run` records the measured duration and outcome of its awaited production
facade call in canonical runtime diagnostics under the fixed
`/preview/self-heal/trinity-consumer` route. This is a diagnostic route identity,
not an added public HTTP endpoint. Only the admitted preview coordinator opts
into that route for mitigation verification; correlate its request ID, process,
mitigation identity and provider receipt before claiming recovery. By contrast,
`predictive_evaluate` supplies one server-owned simulated observation to the
production predictive decision path, with an eight-second abort deadline. It
requires either `policy_predictive_dry_run` or `policy_predictive_no_execute`,
fixes that restriction at admission and never grants execution after a policy
change. Inspect its completed audit separately from actual fault observations;
its result remains synthetic evidence even when the process is deployed.

Record evidence at the boundary actually exercised:

| Operation | Evidence and limit |
| --- | --- |
| Ordinary Worker startup and `fenced-job` | Uses the real compiled Worker, PostgreSQL claim generation and completion events; the helper creates/inspects a fixed exact-literal job for a closed scenario ID and attempt 1 or 2. The same slot is idempotent, while separate slots produce fresh jobs. Completion does not prove provider recovery. |
| `web-job run 1` or `2` | Uses ordinary protected web admission with a fixed synthetic request, then independently inspects its actual PostgreSQL claim/completion identity. The loopback provider remains injected; this does not prove external-provider or production admission. |
| `database_failure_once` | Injects one failure immediately before claim admission. It proves the real consumer's error/retry path, not a real PostgreSQL outage or broken SQL operation. |
| Actual preview Redis outage | Use only the owned Redis instance and independently attested identity. Record lifecycle/kill-switch changes and restoration; a synthetic policy toggle is not Redis network recovery. The existing Redis probe's name allowlist does not admit this heavy-profile name. |
| `trinity_run` and provider controls | Executes the real Trinity consumer against a bounded synthetic loopback adapter with requests/receipts. Timeout or recovery is provider-adapter evidence, not external OpenAI acceptance. |
| `trinity_consumer`, activation/replacement | `consumerEvidence=policy_projection` proves local mitigation selection only; correlate with actual consumer execution before claiming an effect. |
| `trinity_fresh_success` | Explicitly injected consumer outcome; cannot independently satisfy fresh recovery evidence. |
| Policy and negative-effect cases | Fixed authenticated test controls exercise production authorization/mitigation code. Require rejected result plus unchanged consumer state/zero dispatch, not a success log. |

Capture baseline, fault ID, detection, diagnosis, policy, action ID, consumer
effect, post-action observation, rollback and final state for every scenario.
Classify deployed observations separately from injected-component proof.
Retain structured, bounded, redacted receipts and independently read provider,
job and process state; never include tokens, connection strings or raw payloads.

The [cleanup client](../scripts/self-heal-preview-cleanup.mjs) accepts a regular
non-symlink receipt outside the checkout (at most 16 KiB). Its exact fields are
`version`, `owner`, `repository`, `prNumber`, `sourceSha`, `runId`, `projectId`,
`projectName`, `workspaceId`, `environmentId`, `environmentName`, `issuedAt`
and `expiresAt`. An optional closed `resources` field binds exact services
(`id`, `name`) and global volumes (`id`, `name`, `serviceId`, `mountPath`) for
safe retries after a service deletion detaches its volume. Populate these bindings
only from an independently attested owned topology; volume-instance IDs are not
global volume IDs. Use version 1, owner `pbjustin`, repository
`pbjustin/Arcanos`, the matching admitted PR number (1544 or 1557), the returned
resource IDs and the same fixed lease.
It rejects canonical/Live PR IDs, foreign resources and incomplete inventory;
an expired receipt retains authority to delete its same owned target.

Before its first destructive operation, the CLI persists derived resource
bindings in the fixed companion `<receipt-file>.cleanup-resources.json` when the
original receipt is unbound. Its closed version-2 envelope contains a random
publication ID and the unchanged bound owner receipt. A unique sibling staging
file is written and flushed before atomic, exclusive hardlink publication;
an existing final record is never overwritten. A reader can remove a leftover
staging link only when the publication ID derives its exact path and both paths
prove the same regular inode with exactly two links. Other links fail closed.
The final record is flushed and single-linked before deletion. Unpublished
partial staging files never grant authority or block a fresh publication;
they may remain as local failure evidence. Existing companions must match the
original authority and cannot renew it. Keep the companion with the original receipt for
interruption/retry recovery, including detached volumes. The watcher reloads
only these bound resources after its original deadline; the original identity
and deadline remain fixed. A missing persistence capability, malformed or
mismatched companion fails before destructive operations. Empty-project arming
still works before provisioning.

```text
node scripts/self-heal-preview-cleanup.mjs --receipt-file <absolute-path-outside-checkout>
node scripts/self-heal-preview-cleanup.mjs --receipt-file <absolute-path-outside-checkout> --execute --allow-delete-owned-project --watchdog
```

The first invocation validates the receipt without network access. Run the
watchdog as an independent authenticated operator process, retain its output,
and do not place Railway management credentials in the application. It checks
ownership before arming, waits only until the original deadline, rechecks the
complete target, deletes the exact owned services first, verifies their absence,
then deletes only the attested global volume IDs and verifies resource absence.
Railway can retain a detached volume for 48 hours after accepting its deletion.
The cleanup client reads each volume instance's `deletedAt`,
`isPendingDeletion`, and `state`; `READY` alone does not prove deletion. When
all remaining volumes are exact receipt-bound, detached, and explicitly queued,
it returns `VOLUMES_PENDING_DELETION` with their IDs and deletion timestamps.
This terminal receipt keeps `resourceAbsenceVerified: false`, leaves the project
undeleted, and does not claim storage charges have ended. A later cleanup or
watchdog invocation skips already queued volumes instead of restarting their
retention period. Missing, contradictory, foreign, or still-attached pending
volume evidence fails closed. After physical volume absence is independently
observed, the same receipt can authorize the remaining project retirement.
Only after services, service instances, global volumes, volume instances and
buckets are empty does it schedule project deletion. Each absence wait is bounded
to 60 seconds. Railway can retain scheduled project metadata for 48 hours;
`RESOURCES_REMOVED_METADATA_RETAINED` explicitly distinguishes removed billable
resources from unconfirmed project absence. Scheduling project deletion alone
does not prove volume removal. A refused deletion fails closed without an API
mutation fallback. Resolve an approval rejection through the approval flow.
To clean up early after evidence capture, use the same executed
command without `--watchdog`; stop the waiting watchdog after independently
confirmed resource deletion. A `FAILED` or absent deletion receipt remains unresolved;
runtime exit alone is not cleanup. Confirm resource absence and separately record
project metadata retention,
former web-domain behavior, and unchanged production identities before final
acceptance reporting.

## Run locally

Use the build, test, and `validate:railway` checks above for non-deploying validation. Do not start the application with Railway or production variables as a deployment check.

A separately approved local runtime check must use a deliberately isolated effective environment with no inherited Railway-management, provider, Redis, queue, or remote-database credentials. Inspect all database candidates: `DATABASE_PRIVATE_URL`, `DATABASE_URL`, `DATABASE_PUBLIC_URL`, and the complete `PGUSER`/`PGPASSWORD`/`PGHOST`/`PGPORT`/`PGDATABASE` set. The current resolver requires `DATABASE_URL` or the complete discrete set before considering aliases; see [Local Configuration](DATABASE_MIGRATIONS.md#local-configuration). When a candidate connects successfully, startup can execute DDL and write a heartbeat.

## Deploy (Railway)

The tracked `.github/workflows/railway-auto-deploy.yml` promotes one explicit
web/worker pair after successful CI on `main` or by manual dispatch. It requires
`RAILWAY_PROJECT_ID`, `RAILWAY_ENVIRONMENT_NAME`, and distinct
`RAILWAY_WEB_SERVICE_ID` and `RAILWAY_WORKER_SERVICE_ID` repository variables.
Missing credentials or identifiers fail the promotion; there is no green skip
or implicit environment default. Railway-native GitHub triggers remain disabled
so an independent single-service deploy cannot bypass the pair.

Successful CI means the aggregate verifier observed the exact required job set
with every result equal to `success`, including the PostgreSQL job's suites
selected by `test:local-agent-postgres` and `test:postgres-fencing` in
[`package.json`](../package.json).
It is not proof of current production topology, deployed revision, live database
schema, writer compatibility, or drain readiness; those remain separately
verified promotion conditions.

GitHub must provide `RAILWAY_PRODUCTION_PROJECT_TOKEN` as a Railway project
token dedicated to the exact production project/environment; an
account/workspace API token is not an acceptable substitute. The workflow
exposes that secret as `RAILWAY_TOKEN` only to its access probe, deployment,
status polling, and post-deploy log-check steps. All reusable Actions are
commit-pinned. Railway CLI `4.30.2` is downloaded from the exact upstream GNU
release archive, verified against SHA-256
`e8bd57fd6517b5cf387a9c072ce79fdc069fc0b877c171b58e325b22e96c9000`
before extraction, and checked for exact version output before use.

The application Docker image has a distinct musl CLI artifact contract. It
downloads `railway-v4.30.2-x86_64-unknown-linux-musl.tar.gz` with at most five
attempts, verifies SHA-256
`7dd6633ced5c0ac579cbeb1842bc7e4bc14cfd2d43ea2e3a00b376320f80d1ce`
before extraction, checks exact `railway 4.30.2` output, and links the verified
binary to both `/usr/local/bin/railway-native` and the bare `railway` command.
Do not restore the `@railway/cli` npm global installer: its postinstall repeats
the network fetch without this repository's checksum and retry gates.

Provider-side token scope must be verified independently before this path is
enabled or dispatched; tracked workflow code cannot inspect that scope safely.
The deploy checkout's persisted read-only GitHub credential and a feasible
protected GitHub environment/approval topology are separate defense-in-depth
and repository-settings decisions, not guarantees provided by these workflow
controls.

The production job is limited to 130 minutes and serializes through the
`railway-auto-deploy-production` concurrency group without cancelling a run
that has already started. A newer run waits while the active observer finishes;
GitHub may still coalesce older runs that remain pending.

Static Railway compatibility validation runs before any remote mutation. The
token preflight then reads a bounded Railway project inventory. It attests the
exact project, the single accessible non-deleted environment with the configured
name, and one matching service instance per role. Each target must expose
exactly one active `SUCCESS` deployment, whose ID becomes its baseline; a newer
failed latest deployment cannot mask that active deployment. Missing, duplicate,
malformed, or mismatched inventory fails before upload. The preflight also
validates the resolved identity and expected role for each target. It requires a
direct current web readiness response; a private worker retains current Railway
active-`SUCCESS` platform evidence instead of acquiring a public domain solely
for this check. Promotion deploys and verifies the worker first, then uploads
the same exact SHA to the web service. Worker-first ordering avoids a new web
  producer activating against an old queue consumer; ordinary releases must still
  preserve old/new interoperability, while incompatible migrations use the
  separate rollout hold and stopped/drained procedure. Railway activation uses
  worker `/readyz` for process readiness only: a configured Backstage Notion
  heading/index upgrade continues asynchronously through the repository-owned
  lease and activation fence. It does not delay worker `SUCCESS` or the compatible
  web upload, while protected booking remains unavailable until the bounded
  authority status is `current_complete`.

For the Gaming CLEAR v10 to v11 transition, follow the
[Gaming write pause and queue drain](GAMING_GUIDE_ASSISTANCE.md#drain-gaming-writes-before-clear-v11-promotion)
before deploying the worker. A v11 worker would fail an accepted v10 hybrid
ingestion with an obsolete execution approval. The deployment workflow's
hold confirmation does not inspect the Gaming queue. Keep writes paused
until every old producer has left service and the new pair is verified.

Backstage Booker Phase 2A is an additive-schema rollout, not a second
universe-scope cutover. The release adds canon head/revision, typed storyline,
participant, and immutable beat tables that older replicas do not access.
Confirm that `20260814_backstage_universe_scope_v1.sql` is already active before
admitting the new explicit-universe mutations, then deploy the normal
worker-first/web-second compatible pair. Runtime startup mirrors the additive
table definitions; never run the hand-written migration merely as a readiness
probe. A commit-unknown canon response must be reconciled with the same
universe, mutation ID, and normalized payload rather than routed to replica-local
memory.

The Backstage Booker protected Action is a separate, purpose-bound ingress
rollout on top of that canon substrate. Deploy and verify the exact backend
revision and its served
`/contracts/backstage_booker.openapi.v1.json` before changing the existing
Custom GPT. The tracked `contracts/backstage_booker.openapi.v1.json` is the
canonical Builder `1.7.0` contract, and the no-store endpoint serves it
directly. This source-of-truth convergence preserves the existing managed
result route, stable ownership, queue, and storage behavior; it does not require
credential rotation or a separate job-system migration. After deployment,
verify the live contract and then have a human operator refresh or re-import it
in the existing Builder Action. Repository changes do not update an already
configured Custom GPT Action automatically. The web service alone receives a distinct
`ARCANOS_BACKSTAGE_BOOKER_ACCESS_TOKEN`; the worker does not. Builder schema
`1.7.0` declares that credential for every operation: continuity queries,
generation, simulation, the managed
`/gpt-access/capabilities/v1/backstage-booker/jobs/{jobId}/result` poll, the
exact universe and storyline-summary reads, and the canon write. All three
reads are non-consequential. Managed result continuation requires only the
saved bearer plus `jobId`, returns no dynamic job token, and exposes no bearer
SSE stream. The domain reads return a bounded repeatable-read PostgreSQL
projection or one fixed 4,000-code-point, version-fenced summary page without a
list/display-name surface or in-memory fallback. Each database statement has a
3.5-second transaction-local PostgreSQL timeout. The generic GPT Access token
and `capabilities.read` scope do not authorize them. The exact canon route may bypass
generic `ARCANOS_GPT_ACCESS_SCOPES` authorization, but the
server-side `MCP_ALLOW_MODULE_ACTIONS` allowlist must still include
`BACKSTAGE:BOOKER:upsertStoryline` and
`BACKSTAGE:BOOKER:appendCanonBeat`. Every other action fails closed on the
dedicated credential.

Heavy-generation rollout additionally requires the same distinct
`ARCANOS_BACKSTAGE_BOOKER_JOB_PAYLOAD_KEY` on web and worker before enabling
`ARCANOS_BACKSTAGE_BOOKER_ASYNC_GENERATION_ENABLED` on web. The existing
PostgreSQL queue remains the only job system: web encrypts private input,
deduplicates by its authenticated managed principal and semantic fingerprint,
and returns the managed bearer poll URL; worker decrypts, dispatches, encrypts
the terminal result, and never receives the Action bearer. New `1.6.0` jobs use
one stable server-owned principal, so a future Action-token rotation does not
change their owner. Payload/protection or queue unavailability fails closed
while enabled. Setting the flag to `false` restores the previous synchronous
routing policy. For payload-key rotation,
first configure both roles with K1 current/K2 previous, deploy the worker with
K2 current/K1 previous, and only then deploy the web role with K2 current/K1
previous. Keep K1 configured as previous until every K1-sealed retained job
has drained.

Before the first worker-first promotion of the Phase-A compatibility release,
deploy a producer-neutral cancellation-sanitizer precursor through the same
exact-SHA paired workflow. Its web boundary must replace the reason for every
publicly cancellable `job_type = 'gpt'` row with the reviewed server literal
`GPT job cancellation requested during rollout compatibility.` independently
of input shape, alias, or producer marker. Do not begin the Phase-A worker
upload until the exact precursor web is active and ready on every replica and
alias, every older web deployment is terminated rather than merely
superseded, no restart source can revive the older SHA, and the later of the
tracked 60-second replica drain and the bounded cancellation-route/database
transaction window has elapsed. Then run a read-only, all-status GPT inventory
that proves zero non-fixed values in `cancel_reason`,
`autonomy_state.cancellation.reason`, and `error_message` for cancelled rows,
plus zero nonterminal raw cancellation requests and zero unexpected
`producerContract` or `protectedBackstage` rows. Repeat that inventory after
another quiet window covering route completion, commit visibility, and worker
cancellation/recovery. Preserve the query digest, timestamps, counts, exact
target, and deployment IDs as rollout evidence.

Those repeated inventories establish that no unsafe retained cancellation
data exists at the Phase-A cutover; they do not prove that an older running web
request never wrote a transient value that was sanitized between snapshots.
If the acceptance criterion is zero new plaintext ever, hold
`/jobs/:id/cancel` at the edge while the old web drains. If either the endpoint
hold or the retained-state cutover evidence required by the chosen criterion
is unavailable, do not promote this release. Setting
`ARCANOS_BACKSTAGE_BOOKER_ASYNC_GENERATION_ENABLED=false` is not an ingress
hold because explicit async, query-and-wait, fallback, and idempotent GPT paths
can still enqueue work.

This release uses a temporary Phase-A compatibility drain for the
worker-first/web-second overlap. Standard unprotected GPT queue inputs emitted
by the current producers carry the exact internal marker
`producerContract: { version: 1, source: "queued-gpt-runtime" }`; current
protected Booker inputs remain separately identified by their sealed
`protectedBackstage` envelope. A new worker may treat only a marker-absent
pre-contract row that resolves to `generateBooking` or
`generateBookingWithHRC` as a legacy Booker generation. It runs that row in a
worker-only compatibility context with Notion authorization fixed false and
with optional enrichment, prompt-debug logging, transcript persistence,
content-bearing audit persistence, and cache persistence suppressed. A
marker-absent row is not sufficient by itself to authorize another module or
action, and an unprotected row carrying the current producer marker is rejected
rather than grandfathered.

The compatibility worker persists a bounded plaintext terminal envelope for a
legacy row because the old web revision that submitted it cannot decrypt the
new sealed result format. This is a deliberate, finite interoperability
exception: it does not retroactively encrypt the already-persisted legacy input
and it must not be represented as encrypted-at-rest proof. Remove the Phase-A
lane in a reviewed Phase-B follow-up only after every web replica runs the new
producer revision, no older web replica can restart, the tracked 60-second
replica-drain window has elapsed, and a conservative database inventory shows
zero rows matching `job_type = 'gpt'`, `status IN ('pending', 'running')`, and
neither an input `producerContract` nor `protectedBackstage` key. Counting all
nonterminal marker-absent GPT rows is intentional because configured aliases
and automatic intent routing cannot be reproduced safely by a standalone JSON
predicate. Until Phase B, every forward deployment must retain a worker
revision that can consume both the sealed current format and the bounded legacy
format. Phase B removes only marker-absent legacy admission; it does not make a
pre-protection worker capable of consuming sealed `protectedBackstage` rows.
After any sealed-producing web revision has been active, do not deploy or
redeploy a pre-protection worker directly and do not run the normal
worker-first workflow against an old-code revert. A raw code downgrade first
requires an enforced edge hold on every GPT write path (including Core and
configured aliases that can resolve to Booker), while leaving job-result reads
available; setting the automatic-routing flag false or removing the optional
Booker bearer is not an ingress hold. If an edge hold is unavailable, stop or
scale web to zero and accept the approved downtime. Keep the sealed-capable web
and worker plus payload key in place, wait the tracked 60-second replica-drain
window, prove no pre-hold replica can restart, and let the current worker drain.
Before downgrading the worker, the database must contain zero rows matching
`job_type = 'gpt'`, `status IN ('pending', 'running')`, and an input
`protectedBackstage` key. Before downgrading the web while preserving result
compatibility, conservatively require zero retained GPT rows with an input
`protectedBackstage` key across every status: the old web cannot unseal a
terminal result and the queue has no durable client-consumed marker. After
those gates, restore and verify every web replica and alias on the exact old
producer revision first, wait its 60-second drain/no-restart window, then
restore the matching old worker. Release ingress only after the old pair is
exact and healthy. If either inventory or replica proof is unavailable, retain
or forward-fix the sealed-capable revision; an emergency raw rollback cannot
claim result compatibility. Terminal legacy rows remain plaintext until normal
retention removes them, so at-rest evidence must continue to qualify those
grandfathered rows even after Phase B removes new legacy admission.

Queued production generation selects a finite workload-aware output allowance
from `BOOKER_WORKER_TOKEN_LIMIT` (default `6000`, clamped to `4000`-`8000`),
then reduces it when the compatible provider-stage budget is shorter. The
server-owned `finalAuthorityModel` must be a valid `ft:` identity and match the
selected model exactly, including case, for `configured_authority` eligibility.
An unrelated service fine-tune, Sol or invalid authority retains baseline
eligibility. This preserves existing workload/profile, stage and global caps;
request data cannot nominate the authority. Review,
continuity, unsupported-model, synchronous rollback, and genuinely small compact
paths do not receive the extended cap. Capacity selection does not replace an
explicit exact or maximum compact-list presentation contract. Provider `incomplete` or `max_output_tokens` output
never becomes a successful job result. The exact routing rollback remains
`ARCANOS_BACKSTAGE_BOOKER_ASYNC_GENERATION_ENABLED=false`; no worker token value
re-enables the unsafe synchronous heavy path.

In ChatGPT Builder configure that value as API Key/Bearer authentication, not
OAuth or a user password. All three imported read operations are
non-consequential; the write operation is consequential, and
the backend deliberately trusts ChatGPT's Allow/Deny banner instead of issuing
a second confirmation challenge. This is one shared managed Action principal,
not per-user identity; anyone holding the credential and a known valid job UUID
can poll that protected Booker result, and anyone holding it can read any valid
exact universe ID and exact storyline key within that scope. `jobId` and
`universeId` select resources; neither authorizes access.
Phase One
mutations are unavailable on this lane and retain the existing backend
challenge on established generic/direct/control-plane/legacy paths. The
ordinary challenge default remains 2 minutes; do not lengthen it as a setup
workaround. See
[BACKSTAGE_BOOKER_CUSTOM_GPT.md](BACKSTAGE_BOOKER_CUSTOM_GPT.md) for the full
Builder and security contract.

Optional Notion enrichment is configured wherever generation executes: web for
synchronous rollback and worker for queued heavy generation. Schema `1.7.0`
uses the managed-bearer result namespace while retaining bearer provenance and
the nested public payload. Re-import it after the deployed contract changes.
Create a dedicated Notion integration
with read-content access, share only the approved pages, and configure both
`ARCANOS_BACKSTAGE_NOTION_ACCESS_TOKEN` and
`ARCANOS_BACKSTAGE_NOTION_UNIVERSE_PAGES_JSON` on each executing service. Never reuse
an ARCANOS bearer or copy the Notion token to Builder configuration. After
`1.7.0` is active on both sides, call
`generateBooking` for a mapped disposable scope through the existing private
GPT and verify the sanitized
`backstage.notion_context.loaded` event. Repeat without the dedicated Backstage
bearer and verify generation stays available but no Notion event/request occurs.
After importing `1.7.0`, verify Builder attaches its saved API-key
authentication to every operation, including `runBackstageBooker` and
`getBackstageBookerJobResult`. Verify result polling returns no dynamic job
token or stream. If Builder does not attach the credential, enrichment and the
managed continuation must remain disabled; do not remove the server-side gate.

Each legacy-supplement Notion attempt is fixed to `api.notion.com`, rejects redirects, shares a
four-second deadline across at most three reads, caps each response at 256 KiB,
and caps prompt material at 4,000 Unicode code points per page/12,000 total.
PostgreSQL remains authoritative and Notion failures fall back to its already
loaded context. This path does not mirror, migrate, or write data. Ensure the
mapped page content is approved for the existing OpenAI provider data path.

The monolithic Notion candidate-search sidecar requires a staged Railway
rollout; deployment alone does not backfill the currently active immutable
snapshot. Apply the reviewed additive
`20260902_backstage_notion_rag_candidate_search_v1` schema first. Keep the old
web and legacy worker deployment active and healthy because the canonical
paired promotion preflights both baseline services. Do not select the backfill
target until the migration has committed; its installed `BN003` activation
fence then rejects every later canonical-only active-head change. Re-read the
exact active target, run the bounded idempotent backfill, require its final
active-head lock plus exact canonical/search/valid-search parity report,
independently recompute and match its `targetDigest`, and verify that the same
snapshot remains active. Only after those database preparations pass may the
canonical paired Railway promotion run: it deploys the compatible dual-writing
worker first and the native-reader web second. Do not dispatch the paired
promotion before completeness verification. Its general
coordinated-writer confirmation does not establish candidate-sidecar
completeness or validate `targetDigest`. Before the schema exists the new reader
can use its whole-query SQLSTATE `42P01` compatibility path, but a present and
incomplete sidecar fails closed. The design uses PostgreSQL-native arrays and a
precomputed `TSVECTOR`; it does not assume `pgvector` or an ANN extension.

The pre-promotion `targetDigest` proves the backfilled legacy active target. If
the compatible worker safely activates a successor before the web step, the
digest is historical evidence rather than proof of the new current head. The
compatible writer transaction and `BN003` fence protect that successor. After
the paired promotion, use the read-only checks below to establish the current
head and native-query outcome; do not relabel the earlier digest as current.

No production migration, backfill, deployment, restart, sync, probe, or variable
change is authorized merely by this procedure. After a separately authorized
rollout, use only read-only service, deployment, database, and sanitized-log
inspection to verify all of the following:

- the worker and web run the exact reviewed revision and both services remain
  healthy;
- a read-only database check identifies the exact current active snapshot and
  establishes declared chunk count = canonical chunk count = sidecar count =
  recomputed valid-sidecar count. If this identifier differs from the backfill
  target, record it as a compatible-worker successor and do not associate the
  pre-promotion `targetDigest` with it;
- `backstage.notion_rag.candidate_query` reports `outcome:success` with
  `queryStrategy:native_sidecar_v1`, bounded `queryDurationMs` and
  `queryTimeoutMs`, and internally consistent `scopeChunkCount`,
  `semanticCandidateCount`, `lexicalCandidateCount`, `mergedCandidateCount`,
  and `returnedCandidateCount`;
- no new candidate query reports `outcome:timeout`; if one does, retain its safe
  `timeoutClassification` (`budget_exhausted`, `lock_timeout`,
  `statement_timeout`, or `query_cancelled`) and the
  bounded timing/count fields, and correlate only against aggregate PostgreSQL
  cancellation frequency, not raw SQL parameters or content;
- server lock and statement timeouts bound admitted PostgreSQL work, but there
  is no independent transport/client-settlement deadline if `node-postgres`
  itself never settles;
- `backstage.notion_rag.snapshot_status` preserves `snapshotStatus`,
  `activeSnapshotReadable`, `freshnessSatisfied`, `activeSnapshotChunkCount`,
  `latestSyncOutcome`, `latestSyncFailurePhase`, `latestSyncFailureReason`, and
  `newerRefreshIncomplete` without relabeling `last_known_good` as current; and
- `backstage.notion_rag.sync_root_failed`, when present, exposes only the safe
  `notionHttpStatus`, `notionProviderCode`, `notionFailureCategory`,
  `notionResponseContentType`, `notionResponseSchemaValid`, and
  `notionEndpointKind` classification fields. It must not expose tokens, root or
  page IDs, URLs, response bodies, page content, raw provider messages, prompts,
  embeddings, or SQL parameters.

Rollback is old-reader/old-writer first. Drain the new web and worker, deploy the
old compatible pair, and only then apply the reviewed sidecar compensation. The
compensation removes derived search material and helper functions while keeping
canonical snapshots/chunks and the active authority head intact. Never drop the
sidecar while any new reader or dual writer can still use it.

Partition shadow validation is a separate non-cutover procedure. This release
does not change any deployed variable; preserve the current production mode
until a separate cutover is reviewed and authorized. First deploy the compatible
schema and code with exact `monolith`. Keep exactly one active worker replica,
install the reviewed identical partition envelope on web and worker, configure
the current partition cursor secret on web only, and leave all current authority
roots in place. Then set exact `shadow` on the compatible worker/web pair through
the approved variable workflow. The worker continues its legacy synchronization
and begins the additive writer only after readiness and one sync interval.
Executing web requests and protected queued relevant worker requests may
perform bounded partition comparisons, but the exact monolithic result remains
the sole authority. Cursor and complete-scope requests stay on web because
cursor keys are never distributed to workers. Inspect aggregate
published/blocked/deferred,
shard outcome, reuse, embedding, and coverage-difference telemetry. Do not infer
parity from chunk totals because the two bounded chunkers may differ. Ordinary
logs must not contain configuration JSON, roots, page IDs, titles, paths,
generation IDs, content, embeddings, cursors, credentials, or provider errors.

To stop shadow validation, first establish a controlled maintenance freeze that
prevents every principal with `backstage:notion-sync` from submitting new manual
partition syncs. Do not treat an actor-scoped status read as global queue proof.
While the compatible web/worker pair still uses exact `shadow`, let the
compatible worker finish queued and running partition-sync jobs, drain its
cooperative shadow cycle, and then stop it gracefully. In exact `partitioned`,
new partition work is already frozen and a claimed old queued job completes with
a bounded disabled result. Still require the same zero-aggregate check. With the
compatible web still partition-enabled, inspect protected diagnostics for every configured
universe and require `activeLeases`, `queuedJobs`, `runningJobs`, and
`unconfiguredActiveJobs` all to be zero. Actor-scoped status may supplement this
check for known sync IDs only. If any aggregate is nonzero, restart the same
compatible worker and reconcile it before repeating the stop-and-inspect gate.
Only after the admission freeze is in force, the compatible worker has stopped,
and every aggregate is zero should the web be restored to exact `monolith` and
its old replicas allowed to drain. Then deploy the downgraded worker with exact
`monolith`; never allow it to claim an unsupported partition-sync job type.
This rollback stops future partition writes; it does not delete immutable shard
snapshots/manifests, alter the monolithic active head, downgrade the durable
Notion authority latch, or restore legacy writes. A stalled database operation
can outlive the cooperative abort until Railway's outer drain bound, so confirm
the old worker is stopped before treating rollback as complete.

Exact `partitioned` is a controlled read cutover, not an automatic promotion.
The rollout target's configured shard identities and required set must be read from the
reviewed identical configuration on web and worker; do not hard-code names or
infer membership from display labels. One full source-generation capture must
bind every required shard to the same source digest and exact source coverage.
Do not select partitioned mode until the exact compatible web/worker SHA, current
configuration digest, required-shard manifest membership, freshness, failure
isolation, bounded candidate queries, memory bounds, and shadow comparisons have
all been reviewed. The web must have the current partition cursor secret before
mode activation. Before changing modes, freeze manual partition admission, let
queued/running jobs and the scheduled cycle drain, stop the compatible `shadow`
worker, and require zero active leases and zero queued/running/unconfigured
active jobs in protected diagnostics. Then run the explicit validator from the
exact reviewed checkout and compatible operator environment:

```bash
npm run backstage:notion:partition:cutover:validate -- --cases-file <path> --seal-current
```

The regular file is capped at 256 KiB and must bind its representative cases to
the exact current universe, configuration generation, and semantic digest.
Representative queries are read only from that file, not directly from argv or
an environment variable. Keep it private. The reviewed database migrations must
already be applied; this command does not apply schema changes or change the
deployed mode. It fails closed if the live mode is not exact `shadow`, the
authority/manifest anchor moves, the environment and durable active
configuration generation/digest diverge, work becomes active, representative
parity fails, or its inputs are stale. A successful bounded report means
only that one universe evidence set was sealed. Run the command separately for
every universe in the reviewed configuration and require every bounded result to
succeed before cutover; evidence for one universe never covers another. Normal
build output precedes each validator result. If a nonzero bounded result says
`evidenceSealed:true`, the evidence commit occurred and only a post-commit report
or database-cleanup step failed. Treat it as a committed effect, resolve the
bounded failure, and inspect the durable gate before considering another run.

When the separate cutover is authorized, change the compatible pair through the
approved worker-first/web-second workflow so the web cutover is last. Exact
`partitioned` rechecks the durable gate, freezes all partition writers, and keeps
only its evidence monitor plus the legacy monolith synchronization path active.
Partition reads are manifest-scoped and fail closed; they never silently retry
the monolith. A later partition content refresh requires returning the compatible
pair to exact `shadow`, reconciling and draining it, and sealing new evidence
before another worker-first/web-second cutover. Restore exact
`monolith` only through the preceding controlled admission-freeze,
compatible-worker drain/stop, and zero-aggregate diagnostics gate. Then drain
the old web replicas before deploying the downgraded worker with exact
`monolith`. A mode change invalidates an in-flight complete-scope cursor from the
other index format; clients must restart at the first page.

The code-level gate additionally requires durable evidence sealed to the exact
configuration, source generation/digest, active manifest, current and published
reconciliation epoch, supported embedding model and index format, and a fresh
readable `current_complete` monolith for rollback. It must record representative
relevant comparisons, exact-scope parity, complete-scope coverage through the
final cursor, and cursor stability. Registration advances the epoch before shard
work; a failed or incomplete reconciliation therefore makes older evidence
ineligible without touching the active manifest. Missing, expired, mixed, stale,
or failed evidence keeps `cutoverAvailable` false, keeps partitioned reads
disabled, and leaves the effective mode monolithic. The sealed rollback
verification time is immutable. A newer verification may corroborate only the
same rollback snapshot and must be monotonic, nonfuture, fresh, and within the
original evidence-expiry and rollback-validity windows; it never extends either
window. A new snapshot or timestamp regression closes the gate. Synchronization
and startup cannot seal evidence or change the deployed mode automatically.

Manifest publication is one transaction: every required shard and every included
optional shard must be sealed, readable, complete, on the same source generation,
and covered by the one manifest before the active pointer and published epoch
advance. An unavailable optional shard can have an explicit omission decision;
it cannot serve a read that selects it. A missing required shard or failed activation
transaction leaves the previous complete manifest active. These decisions are
validated by `activateUniverseManifest` in
[`backstageNotionPartitionRepository.ts`](../src/core/db/repositories/backstageNotionPartitionRepository.ts).
Controlled rollback
atomically reactivates that prior complete manifest and advances/publishes a new
epoch; it never reconstructs a partial set. Every request and complete-scope
cursor remains pinned to one manifest version, and a cursor from another version
fails closed instead of mixing generations.

Before shadow validation, audit routing tags as a closed contract. Current lanes
use `brand:raw`, `brand:smackdown`, `brand:nxt`, or `lane:ples`; year lanes use
`year:YYYY`; and shared current canon requires the exact scope tag `shared`.
The PLE lane is selected only by `PLE`, `premium live event`, `pay-per-view`/`PPV`,
or the closed built-in named-event set. Names and shard keys do not imply tags.
More than eight distinct years or more than 32 derived selectors in one request
fails closed. Exact `archive`, `archives`, or `archived` wording
selects only the `archive` tier; without that wording, only `hot` and `cold` are
eligible. Confirm that omitted optional archives are unrelated to current-canon
requests and that any omitted selected shard still fails the read closed.

Cursor-key rotation must prime acceptance before minting K2 on rolling or
multi-replica web deployments. Phase 1 deploys K1 as current and K2 in
`ARCANOS_BACKSTAGE_NOTION_PARTITION_CURSOR_PREVIOUS_SECRET` to every replica;
drain every K1-only replica before continuing. Phase 2 deploys K2 as current and
K1 in the previous slot to every replica. Both phases can unseal either key, so
a new cursor and a rollback remain valid across the rolling boundary; new
cursors are always sealed by that phase's current key. Remove K1 only after its
still-fresh cursors and the approved rollback window drain. The two values must
be exact 32–4096 UTF-8-byte unpadded, non-placeholder, whitespace-free
credentials, distinct from each other and every other purpose-bound credential.

Notion-authority/RAG is an incompatible, two-phase cutover. Do not let the
normal worker-first deployment activate authority while any old web replica or
alias can still serve legacy canon. In phase one, keep
`ARCANOS_BACKSTAGE_NOTION_AUTHORITY_ROOTS_JSON` absent (or keep the target
universe out of it) and keep the authority-mode Notion token off the worker.
Deploy the exact code and additive migration through the normal
worker-first/web-second pair, then prove every active web and worker replica is
running that compatible exact SHA. No worker sync may activate a head during
this phase.

The V3 snapshot-capacity rollout remains reader-first. Its precursor installed
the 4,096-chunk database constraint and read path while retaining a 2,048-chunk
writer fence. This bounded follow-up advances the writer ceiling to the proven
4,096 reader ceiling; 4,097 or more still fails before embedding or candidate
creation. Before permitting synchronization, prove every active web and worker
replica is on a 4,096-capable reader revision and no older reader can restart.
Promote the compatible worker/web pair through the separately authorized normal
workflow. This repository release does not deploy that pair, change variables,
change partition mode, or trigger synchronization.

Deployment verification must inspect active-snapshot state separately from the
latest synchronization attempt. A failed or interrupted refresh leaves the
previous complete active pointer and its metadata unchanged. Continuity can
report that readable state only as `last_known_good`, with its verification time
and bounded failed-refresh metadata; it is never current-workspace proof.
Protected booking generation continues to require `current_complete` and fails
closed for `last_known_good`, unavailable, incompatible, or expired state.

Activation is one-way and intentionally quarantines old canon. Before phase
two, drain/cancel queued mutations for the exact universe, reconcile
commit-unknown results, and take the approved recovery export of the existing
revision-6 legacy state. Put the reviewed authority root mapping on the already
compatible web service first, without a web Notion token, and verify its exact
universe guard is active. Then put the identical mapping plus the read-content
Notion token on the already compatible worker and enable its sync loop. Keep
the authoritative universe out of the legacy page supplement. For each initial
cutover, set `initialMinimumPageCount` to the independently reviewed reachable
real Notion-page count, excluding a synthetic database container (for example,
`18` for a reviewed 18-page hierarchy). Verify one
worker cycle activates a complete snapshot that meets that floor, reports zero
unsupported blocks and zero errors, uses the current heading-index format, and
has a fresh verification timestamp.
Existing heading-empty snapshots from before this format intentionally fail
closed until the worker rebuilds and activates a compatible snapshot; do not
patch them or relax the reader. Do not use the ordinary paired
deployment as the phase-two activation mechanism, and do not proceed if any
old web replica or alias remains reachable.

The first activation drains all nine legacy tables, atomically flips the active
RAG head, and installs trigger-enforced write denial. The compatible web
continuity-query/generation path then requires its saved Backstage bearer and a
fresh active snapshot; missing/stale RAG fails closed. The legacy GET operations
and all six mutations return nonretryable 409 errors for that universe.
The activated root is immutable: changing the mapping to another page is a
configuration error, not a migration mechanism. Removing the mapping also does
not downgrade the durable authority head.

After worker proof, smoke-test the already deployed compatible web revision
with `queryContinuity`. First verify omitted/default `scopeKind: "page"` reads
only one exact `pageTitle`, with optional `pagePath` and `sectionPath`. Then use
explicit `scopeKind: "subtree"` for a parent with descendants, including a
blank navigation parent when available. Confirm it includes the exact parent
and descendants, excludes a sibling, rejects `sectionPath`, and diversifies a
`relevant` sample across pages. Exercise `complete_scope` from a cursor-free
first request and, when `hasMore` is true, continue with the opaque
`nextCursor` and the exact unchanged query, scope kind, and mode. Verify the
action stays request-local and synchronous and creates no worker job.

Confirm a tampered cursor, a changed query/scope/kind/mode, a version-2 cursor,
and a cursor from a superseded snapshot each return nonretryable
`409 BACKSTAGE_NOTION_CURSOR_INVALID`; the safe recovery is to discard the
paged result and restart without a cursor. Confirm all responses report chunk
coverage, while only subtree responses set
`resolvedScope.scopeKind: "subtree"` and add `scopePages`, `selectedPages`, and
`omittedPages`. Confirm omission/truncation fields are truthful and public
sources contain only sanitized paths/categories and opaque hashes—no excerpts
or raw page IDs. Also
exercise the sealed max-output seam: only eligible max-output exhaustion gets
one bounded output-length recovery attempt over the same retrieval and budget,
and a second exhaustion returns the sanitized incomplete-output error. Compact
requests retain their numbered item contract; structured complete-container
requests retain component hierarchy. Confirm each response used one snapshot, no
Notion request originated from web, no legacy repository/fallback was called,
and OpenAI storage/transcript/cache suppression remained active.
Only after the backend serves schema `1.7.0`, re-import that contract into the
existing Builder Action, preserve its saved bearer and visibility, and repeat
one page and one subtree request through the GPT. Then remove any
authority-only Notion token left on web. A failed new crawl
must leave the prior active snapshot unchanged; once its verification age
exceeds the configured limit, generation must stop rather than use old canon.
Restoring PostgreSQL authority is a separate emergency governance operation,
not an automatic rollback or GPT action.

The lane has no previous-token overlap setting. The `1.6.0` deployment maps the
exact current credential to one stable managed principal for new jobs and also
checks the exact-current-token-derived legacy owner for pre-cutover jobs. That
check is result-read compatibility only and does not alias the old idempotency
scope. Keep K1 current, preserve returned job IDs, never resubmit legacy work as
a lookup, and drain both the result-retention and idempotency windows; the
compatibility check cannot read an undrained K1 legacy job after K2 becomes
current. Once the legacy windows are clear, a K1-to-K2 rotation preserves reads
for stable-principal jobs but still
requires a coordinated web-service variable change/deploy and existing-GPT
authentication update, with a brief expected authentication gap. Verify one
retained `1.6.0` result through K2 without printing either credential. To revoke
or roll back, remove the web-service credential, restore the last reviewed
Builder configuration, and deploy the approved backend revision. Those actions
do not erase previously committed canon; any data correction remains a separate
authorized mutation.

Each upload is bounded to 10 minutes, each exact-deployment observation to 45
elapsed minutes with ten-second polling, and every Railway status or variable
subprocess has an explicit timeout and output cap. Each returned ID must reach
Railway `SUCCESS`, remain the active successful and non-stopped deployment, and
pass exact identity/role/readiness checks. After web activation the workflow
re-verifies both new deployment IDs together. A private worker retains
Railway's first-200 activation result instead of being exposed solely for the
workflow. Post-deploy web log retrieval is limited to 30 seconds and 4 MiB.
This is one-time activation evidence, not continuous health monitoring or
effective provider-setting readback.

Each detached upload remains a remote mutation, and the pair is coordinated
rather than provider-atomic. If upload times out before an ID is returned, the
workflow is manually cancelled, the runner is lost, worker promotion succeeds
but web promotion fails, or an exact deployment remains nonterminal past the
observer budget, it may continue remotely without the remaining activation
checks. Reconcile that residual manually against the logged baseline/attempt
IDs and exact project, environment, service, and revision. The workflow does
not guess a prior revision, use generic `railway redeploy`, or automatically
roll application code across a potentially incompatible schema.

The workflow also runs a repository-owned coordinated-writer policy before the
production deployment job can enter its concurrency group. The current
`ARCANOS_COORDINATED_WRITER_ROLLOUT_HOLD` value is the active
`20260830-job-events-worker-budget-v1` ID for the incompatible worker
hard-budget evidence rollout. Automatic `workflow_run` promotion is skipped
without starting or cancelling a deployment. A manual dispatch fails unless
the operator types the exact confirmation
`COORDINATED WRITERS DRAINED: 20260830-job-events-worker-budget-v1`.

The repository policy cannot suppress Railway's separate GitHub-source
auto-deploy trigger. Keep native auto-deploy disabled on both `ARCANOS V2` and
`ARCANOS Worker` while the GitHub paired workflow is canonical. Enabling either
trigger would permit a source push to bypass worker-first ordering, exact-ID
observation, and the shared production concurrency lock.

The typed phrase does not stop a process, apply a migration, validate a target,
or authorize production work. Before using it:

1. Obtain the normal target-specific deployment and database authorization.
2. Inventory every legacy queue claimer and worker-originated provider path,
   including every web/worker replica and separately operated process.
3. Verify Railway-native auto-deploy remains disabled on every production
   writer so a source push cannot bypass the repository hold.
4. Drain or stop every legacy path, allow already admitted work to finish, and
   verify that an older binary cannot restart.
5. Keep every legacy claim/provider path continuously quiet for one complete
   one-hour budget window.
6. Apply and verify all six worker-budget migration phases in documented order,
   then run all six again to prove idempotence.
7. Confirm the compatible revision, identical hard limits for every replica in
   each stats group, and the migration are the approved rollout pair.
8. Dispatch the workflow only for that approved revision. The workflow deploys
   the explicitly configured worker first and web second; inventory and
   coordinate any additional writer through its separately approved mechanism.
9. Verify the installed schema and indexes, exact revision on every writer,
   absence of old replicas, deployment health/readiness, and bounded application
   diagnostics. Keep the hold active through any rollback decision.

Return the hold to the inactive `none` sentinel only in a separately reviewed
repository change after all of those checks pass. The change introducing this
rollout cannot remove its own hold. Missing, blank, whitespace-padded, or
malformed hold values fail closed rather than restoring automatic promotion.

#### Read-only production inspection

When a release receipt is missing, choose `operation=inspect` in the existing
**Railway Auto Deploy** manual workflow. The default remains `deploy` for
previous dispatches. Inspection runs only from the current default-branch tip
and shares the non-cancelling production concurrency lock. Both the policy and
deployment jobs explicitly exclude this mode; it requires no drained-writers
phrase and cannot release or remove the hold.

The inspection job installs locked dependencies without lifecycle scripts before
exposing the existing dedicated production project token to a single collector
step. `scripts/railway-production-readonly-inspection.mjs` binds the fixed
production project, environment, database, web and worker identities. It uses
the already configured PostgreSQL public TCP proxy; it does not create a proxy,
service, key, project or environment. If the proxy or target changes, collection
fails closed pending a reviewed target update.

Database TLS authenticates the server using the system trust store by default.
For a server outside system trust, configure the optional GitHub Actions secret
`RAILWAY_PRODUCTION_DATABASE_CERTIFICATE` with its single PEM server certificate,
obtained and reviewed through an authenticated channel. The collector trusts
that certificate and requires the peer's exact certificate fingerprint at the
fixed proxy host. The reviewed peer is the trust anchor even when another
certificate signed it and that issuer is not supplied; validity checks remain
enabled. System-trust connections retain ordinary chain verification. Do not
populate the secret from an unauthenticated proxy connection. A certificate
rotation requires a reviewed secret update. Missing trust or a mismatched or
expired certificate blocks collection and retains a sanitized failure receipt.
This secret is exposed only to the collector step.

The preview-linked inspection E2E job exercises the actual CLI separately from
the sealed application preview. Run `npm run test:railway-inspection:e2e` on
Linux with a local Docker daemon and installed dependencies to test both
PostgreSQL 17 and 18. Use `-- --postgres-major 17` or `18` to select one. The
runner builds a minimal source snapshot with recorded file hashes, starts a
read-only container with `--network none`, and maps the fixed metadata and
database hostnames to loopback fixtures. It uses real HTTPS, a real bounded
Railway fixture subprocess, real PostgreSQL TLS/catalog queries, and the
unchanged collector entry point and receipt writer. Only fixture setup mutates
the disposable database. Inspection must leave the seeded data unchanged, close
its session and retain sanitized failure receipts. The fixture inventory covers
complete, absent and incomplete catalogs, PostgreSQL 18 unenforced constraints,
TLS trust and expiry, metadata drift, credential withholding, size and timeout
limits, trusted-entry gates and exclusive receipt creation. A passing proof must
contain every case for its PostgreSQL major; setup failures retain a failure proof.
GitHub authority is explicitly
simulated; these results prove the command against fixtures, not production
access or actual dispatch authority. The runner prints the retained proof path;
an explicit `--output-directory` must name a new absolute directory. The
preview label triggers the same PostgreSQL matrix in GitHub Actions.

The collector uses only bounded metadata reads and a PostgreSQL repeatable-read
`READ ONLY` transaction, with connection, statement, lock and idle timeouts. It
selects installed column, constraint and index definitions without importing
application startup or migration code. The migration's verification phases can
create temporary objects and are not substitutes for this read-only operation.
Credentials, variable maps, driver errors and application payloads stay out of
logs and artifacts. The fixed `production-readonly-inspection.json` receipt is
retained as a workflow artifact for seven days, including sanitized failure
receipts. Preserve necessary evidence in the maintained release record before
artifact expiry.
Inventory that exceeds the 64 KiB formatted-artifact limit becomes a minimal
blocked receipt preserving inspection metadata, cleanup state and release
verdicts. Catalog text containing the known project token or database password
is withheld and blocks collection.

Collection is not a deployment or a successful contract-verification verdict.
Compare the exact catalog definition and dependency vectors against the reviewed
migration, verify current writer provenance and limits, and resolve any drift.
A CLI commit message is a source claim; an image digest alone does not identify
the source commit. Missing build provenance remains blocked. This receipt also
cannot recreate a historical one-hour quiet window or prove that every external
writer was drained. Keep those gates distinct, and retain the hold until the
documented rollout requirements or a separately reviewed reconciliation procedure
have actual supporting evidence. No production self-healing fault injection is
part of inspection.

### Decoupled Notion authority rollout

A cold authority synchronization does not require manual preactivation. Keep
the approved release hold until the exact deployment revision and effective
service settings are confirmed. For a new authority universe, follow the
one-way phase-two sequence above. Stage and verify the compatible web guard and
root mapping first, then enable worker synchronization. For a code upgrade of
already guarded universes, use the approved worker-first promotion and verify
the canonical command, `/readyz` activation path, 300-second timeout, and
60-second drain for each role.

The replacement worker becomes Railway-ready after core database, bootstrap,
and queue-slot invariants pass. Its existing coordinator then starts or retries
the authority crawl asynchronously. Database leases prevent overlapping active
writers; shutdown aborts the old attempt, its partial candidate cannot activate,
and a replacement may acquire the lease after expiry and perform a complete new
cycle. Protected booking still requires current-complete authority. In the
protected async-generation lane, a fresh readable snapshot blocked by an active
refresh holds the same job pending against a twelve-minute deadline, releasing the
worker lease between bounded polls. Readiness is revalidated before any model
work; failed synchronization, invalid authority, or expiry returns the fixed
protected failure. The separate 120–180-second generation window retains its
finalization reserves. A pre-provider race may defer only with zero AI calls;
generation that has begun is never replayed by authority waiting. This does not
change synchronization frequency, capacity, cutover rules, or feature flags.

Authority polls use increasing delays capped at 120 seconds and stable per-job
offsets for the early polls. Each poll still consumes an ordinary shared hourly
claim. Eight bookings during an eight-minute refresh require at most 64 claims
including readiness admission; the default budget remains 120 claims/hour.
Unrelated traffic must fit in the remaining capacity. Exhausted capacity can
delay readiness and expiry processing; it never resets the twelve-minute
deadline or permits generation from an expired wait.

After the worker and web roles report the same approved SHA, observe the
authenticated, bounded monolith-authority status rather than triggering a
manual sync. Verify protected generation fails before current activation and
succeeds afterward without restarting either role. A later failed refresh may
preserve explicitly labeled continuity last-known-good behavior but cannot make
protected booking official.

The tracked start command uses
`node scripts/start-railway-service-with-integrity.mjs` and does not require
`notion-authority-root-probe.mjs`, `notion-root-status-diagnostic.mjs`, or
`notion-wiki-root-compat.mjs`. Those files are inert transition shims only for a
stale dashboard fallback. Clearing that fallback is a separately authorized
Railway configuration change; delete the shims only after both effective and
fallback commands have been re-read without preload references.

A push or manual workflow dispatch can therefore be deployment-affecting. Before triggering either:

1. Confirm the approved release mechanism, exact revision, project, environment, and every web/worker service in scope.
2. Review the expected deployment effect and rollback.
3. Obtain explicit operator approval.
4. Before deployment, read the exact web and worker service settings or
   deployment details. Each role must resolve `healthcheckPath=/readyz`,
   `healthcheckTimeout=300`, and `drainingSeconds=60`. During migration, compare
   both saved and effective settings with the [adoption matrix](#typescript-infrastructure-as-code).
5. After deployment, confirm the fresh targeted deployment ID and `SUCCESS`
   status. For a confirmed public web target, make the bounded readiness
   request below. A manual request is read-only but still requires a confirmed
   target:

```bash
curl --fail --max-time 15 https://<your-service>.up.railway.app/readyz
```

The production smoke helper uses this same fixed path and rejects the
non-readiness `/health` dependency-diagnostic response schema:

```bash
npm run railway:smoke:production -- --app-url https://<confirmed-web-service>.up.railway.app
```

That helper reads Railway topology, variables, and logs and makes a live network
request. It is not routine local validation; run it only with exact-target
read-only authorization after confirming the checkout's linked Railway project.
Its topology audit is intentionally stricter than runtime admission: it expects
both resolved URL variables and discrete PostgreSQL/Redis host projections so
it can compare the web and worker services' private-network targets.
The explicit `--app-url` is required and must match a Railway-owned domain from
the selected app service. The helper does not change the locally selected
environment; it selects the named environment explicitly for service-scoped
reads. The automatic workflow separately invokes
`scripts/verify-railway-readiness-activation.mjs` with the exact target's
resolved Railway variable projection. It rejects a conflicting
`RAILWAY_DEPLOYMENT_DRAINING_SECONDS` value when present. Before requesting web
readiness it also requires `NODE_ENV=production` plus the runtime-supported
database and Redis configuration alternatives, preventing a production
identity from bypassing the application policy through a non-production
runtime mode or missing backend reference. A private worker needs
no public domain solely for this check, but its exact Railway `SUCCESS` and the
tracked contract do not replace the effective `/readyz`/timeout/drain readback
required above.

### Production readiness configuration assessment

The assessment below is historical. See the [deployment-level comparison](#typescript-infrastructure-as-code)
for the December 30 migration baseline and the required live refresh.

Read-only Railway `get-service-config` observations at 2026-11-01 03:25 UTC
(October 31 in New York) covered project **Arcanos**
(`7faf44e5-519c-4e73-8d7a-da9f389e6187`), environment **production**
(`fb583147-6c39-4343-9267-500f357d25ab`). No variable values were requested.

| Service | Saved activation path / timeout | Saved start command |
| --- | --- | --- |
| ARCANOS V2 (`c4ade025-3f13-4fca-9309-5d0dd81396fe`) | `/healthz` / 300 seconds | `node scripts/start-railway-service.mjs` |
| ARCANOS Worker (`1765befb-b805-4051-9af9-28634e986886`) | `/healthz` / 300 seconds | Direct role launcher with the three transition preloads described above |

Both saved configurations selected the Dockerfile builder and had no staged
changes. The worker command preloads `notion-authority-root-probe.mjs`,
`notion-root-status-diagnostic.mjs`, and `notion-wiki-root-compat.mjs` before
`scripts/start-railway-service.mjs`. Their tracked implementations are inert.
The snapshot above does not establish their deployed bytes or the effective
configuration of an individual deployment: config-as-code can override saved
dashboard settings without rewriting them. Effective activation settings and
current application readiness remain **NOT_VERIFIED** by this assessment.

Worker `/healthz` intentionally measures launcher liveness, including while
bootstrap, a dependency failure, a budget pause, or shutdown makes `/readyz`
unavailable. The saved activation path therefore differs from the maintained
operational-readiness policy. Normal web `/healthz` similarly does not establish
its database/Redis activation requirements. Preserve these endpoint contracts;
the follow-up is to verify and align effective deployment settings.

Before a separately authorized release, obtain approval for the exact action,
project, environment, and both services above: use the canonical integrity
wrapper, activation `/readyz`, timeout 300 seconds, and drain ceiling 60 seconds
where effective settings differ. The benefit is that a new deployment cannot
activate merely because its listener is alive; worker slots and required web
dependencies must satisfy their existing readiness gates. This does not add
continuous Railway readiness monitoring or a new restart policy.

Capture the prior effective commands, activation settings, and exact successful
deployment IDs before any approved change. If activation fails, retain the
existing successful deployment and investigate the bounded evidence. Restoring
captured settings or rolling back a deployment requires its own scoped approval
and the rollback checks below; do not automatically substitute `/healthz` to
make a failing candidate activate. This operational follow-up is separate from
the code regression and CI verdict, and no configuration change was performed
for this assessment.

### Bounded observation after a separately authorized deployment

This is a prepared read-only plan, **not executed production acceptance**.
Confirm the same project, environment, and service IDs above plus the approved
release SHA and fresh web/worker deployment IDs. Use existing Railway status,
build/runtime/proxy logs, and already-collected metrics only. Do not enable
collectors or verbose logging, read variables, query a database, initialize a
service, request an application endpoint, submit a job, reinitialize a provider,
or trigger inference, repair, restart, or deployment as part of observation.

1. Fix the comparison windows in advance: the last 30 minutes before release,
   the first 10 minutes of candidate startup, and 30 minutes after both roles
   settle. Record UTC boundaries, deployment/replica identities, active slot
   counts, traffic, and any restart. Retrieve only fixed event/metric fields;
   cap each filtered log read at 500 records and at most four pages per service
   per window. Mark truncation or missing coverage instead of extending the
   window or treating a sample as the complete population.
2. Correlate each deployment's existing `build.identity` record with its build
   receipt, source snapshot and image digest where independently available.
   Record `gitSha`, `buildId`, `sourceDigest`, `artifactDigest`, reference status,
   and artifact status separately for web and worker. The application inventory
   digest is not Railway's snapshot digest. A configured reference cannot fill
   a missing verified SHA or prove identical source between roles; retain
   **unverified** when the artifact-to-commit mapping is unavailable.
3. Compare deltas of `worker_liveness_writes_total`,
   `worker_runtime_state_writes_total`, `worker_runtime_history_writes_total`,
   and `worker_runtime_snapshot_skipped_total` only if already collected.
   Separate successful and failed writes, idle and busy periods, and genuine
   restart/dependency/admission/job transitions. State/history writes must belong
   to meaningful transitions or a retry of a reported current-state history
   failure; timestamp-only polls produce none. Normalize comparisons by observed
   slot-minutes. Slow-query logs alone cannot establish total write counts.
4. For the available `db.query.slow` samples, report sample count and selection
   plus median, p95, and maximum separately for `connectionAcquireMs`,
   `clientQueryRoundTripMs`, and `appWallClockMs`. Connection acquisition can
   include establishing a connection; it does not isolate pool queueing alone.
   Preserve `postgresExecutionMs: null` / `postgresExecutionKnown: false` unless
   independent existing server telemetry supplies a compatible measurement.
   Neither `executionMs` nor client round-trip time proves PostgreSQL execution
   time. Synthetic adapter costs remain a separate local comparison.
5. Use existing per-worker heartbeat/status observations to assess freshness
   against the configured stale threshold, with `worker.heartbeat.failed`,
   snapshot-persistence failures, watchdog events, claim-recovery events, and
   queue-acceptance transitions. Aggregate liveness counter growth alone does
   not establish every slot's last-seen time. Missing per-worker evidence leaves
   liveness **NOT_PROVEN**; do not manufacture watchdog incidents or jobs.
6. Read naturally occurring provider startup/failure/recovery events only.
   Keep authentication failures separate from timeout/network failures and
   compare attempt, failure, success, backoff, and superseded-result metadata
   where already emitted. Absence of a new failure/recovery cycle leaves live
   recovery unproven. Healthy `no_actionable_incident` events with
   `providerInvocation: false` establish containment for those events; they do
   not classify unrelated background work or authorize a provider probe.
7. Count `daemon.stopped` separately from `daemon.unreachable`, spawn failures,
   unexpected exit signals, and deployment/replica failures. Correlate an
   informational stop with an observed intentional shutdown. Do not send a
   signal to produce evidence; a window without shutdown does not prove live
   signal handling. Likewise, use existing Railway activation/proxy evidence
   and slot transitions to assess readiness. `SUCCESS` or a `/healthz` response
   alone cannot prove `/readyz` admission; missing observations remain unknown.

Report **VERIFIED**, **FAILED**, or **NOT_PROVEN** per item with the exact window
and evidence source. Any incident or missing release gate goes to the operator
for a separately approved action. Local mocked regressions and a completed
observation window must retain their distinct synthetic and live scope.

### Railway command safety

- Local static validation: `npm run validate:railway` reads tracked configuration and does not contact Railway. Builds and tests may create local artifacts.
- Remote observation: status, targeted variable inspection, targeted logs, and health requests do not intentionally change Railway state, but depend on the current target and can expose identifiers, variable values, request data, or other sensitive output. Confirm the exact project, environment, and service; minimize output and report only sanitized evidence.
- Local CLI state: authentication, project linking, and environment selection change local credential or target state. Do not perform them as routine validation.
- Operational actions: variable changes, deployments, restarts, redeployments, rollbacks, database attachment, remote runtime commands, and live probes can change Railway, application, provider, queue, or database state.

Before any operational action, obtain explicit approval recording:

- Exact command or operator action.
- Project.
- Environment.
- Service.
- Expected effect.
- Rollback plan.

Use `not applicable` rather than omitting a field. Never use `railway run ... npm run dev` as validation: it starts the backend with Railway variables and can execute DDL or write a heartbeat against the configured database.

The `railway:probe:fast-path` and `railway:probe:async` scripts are live operations, not routine post-deploy checks. The fast-path probe invokes the live provider path; the async probe can create and process a durable job. Bare invocation is forbidden because both scripts default to a hard-coded production origin. Each requires separate, target-specific approval and an explicit `--base-url` matching the approved target.

Rollback:
1. Treat rollback as a state-changing production operation and satisfy the approval gate.
2. For a paired-promotion failure, first decide whether the approved recovery
   is to forward-complete the web role onto the verified worker revision or to
   restore the worker's captured baseline. Confirm schema compatibility and any
   coordinated-writer hold before either action; do not guess from `HEAD^` or
   use a generic latest-deployment redeploy as a substitute.
3. If a sealed-producing Backstage web revision has become active, the generic
   worker-baseline option is unsafe until the heavy-generation rollback gate
   above is satisfied. Enforce the approved GPT-write ingress hold, keep the
   sealed-capable web/worker and payload key through the drain and inventory,
   require zero retained protected rows before a result-compatible web
   downgrade, then restore web first and worker second with both replica-drain
   checks. Do not use the normal worker-first workflow for that old-code revert.
   If the gate cannot be proved, forward-complete or retain the sealed-capable
   revision.
4. If Gaming could have queued CLEAR v11 approvals, apply the
   [ingestion status rollback gate](GAMING_GUIDE_ASSISTANCE.md#ingestion-status-during-rollback)
   before changing either role. Keep compatible workers through the drain and a
   compatible reader on every web replica while any v11 job or result is retained.
   Before downgrading Gaming generation, apply the separate
   [active evidence rollback gate](GAMING_GUIDE_ASSISTANCE.md#stored-gaming-evidence-during-policy-rollback).
   Active v11 source revisions can outlast all v11 receipts. If either inventory
   is unknown, keep the compatible release and fix forward.
5. In each confirmed target's deployment history, identify the exact approved
   deployment for that recovery decision.
6. Redeploy only those approved versions, then repeat exact web/worker role,
   readiness, active-deployment, and shared-revision verification.

## Troubleshooting
- Build fails: run `npm ci --include=dev --no-audit --no-fund && npm run build` locally first.
- Launcher fails with `ARCANOS_PROCESS_KIND is required`: verify that the exact API service is configured as `web` or the exact worker service as `worker`. Changing the value requires operational approval.
- Repeated restarts: inspect the exact target's `/health`, `/healthz`, and `/readyz` responses and only the minimum sanitized Railway logs needed. `/readyz` intentionally omits raw root-cause text; correlate its stable codes with approved sanitized logs or authenticated control-plane evidence.
- App boots without AI output: verify through an approved control plane that `OPENAI_API_KEY` is present without printing its value. Changing it requires operational approval.
- Persistence degraded: verify the approved database attachment and `DATABASE_URL` target. Attaching a database or changing the variable requires operational approval.
- Async jobs stay queued: verify the approved worker deployment, role, shared database target, provider key presence, and the web service scopes `jobs.create,jobs.result`. Deployment or variable changes require operational approval.
- Custom GPT cannot import or calls the wrong host: verify the public web-service origin. Changing `ARCANOS_GPT_ACCESS_BASE_URL` or redeploying requires operational approval.

## References
- [Trusted Gaming synthetic preview](RAILWAY_GAMING_SCOPED_PREVIEW.md): separately authorized manual lane; frozen Gaming never uses the broad Notion-containing preview as substitute acceptance.
- [Railway application IaC](../.railway/railway.ts)
- `CONFIGURATION.md`
- `CI_CD.md`
- `RAILWAY_RATIONALE.md`
- Railway docs: https://docs.railway.com/
- Railway CLI docs: https://docs.railway.com/develop/cli
