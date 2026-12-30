# ARCANOS live validation

`npm run validate:live` checks one exact revision of ARCANOS and writes a JSON
and a Markdown report. You choose three things. None of them decides about the
others.

| Choice | Options |
| --- | --- |
| Which code | `--source local`, `commit`, `main` or a full commit SHA, or `--pr <number>` |
| What is checked | `--suite`, `--domain` or `--profile` |
| Where it runs | `--target local`, `railway` or `hybrid` |

Nothing is ever paid by default. A [paid run](#paid-runs) needs a digest that a
person has approved, and exact limits.

Run the commands from a reviewed controller checkout with Node 24.18.1 and npm
11.16.0. On Windows, run them in PowerShell.

```powershell
# Your uncommitted work, before you commit it
npm.cmd run validate:live -- --suite maintenance --source local --target local

# A database migration in a pull request, with a disposable PostgreSQL
npm.cmd run validate:live -- --suite database --pr 1640 --target local

# The Tutor tests on merged main
npm.cmd run validate:live -- --domain tutor --source main --target local

# The same kinds of checks on Railway, without this computer
npm.cmd run validate:live -- --suite maintenance --source main --target railway
npm.cmd run validate:live -- --domain gaming --source main --target railway

# The Python console and its two questions on Railway
npm.cmd run validate:live -- --domain daemon --source main --target railway
```

A command for `railway` or `hybrid` first prints a plan. It deploys nothing until
you pass the digest of one planned stage. See
[isolated hosted validation](#isolated-hosted-validation-on-railway).

## Which code

| Source | What is checked | Where it can run |
| --- | --- | --- |
| `--source local` | Your uncommitted work, as a [snapshot](#uncommitted-work) | This computer |
| `--source commit` | The commit that is checked out here, also one that was never pushed. Uncommitted edits stay out | This computer |
| `--source main` | The newest commit of `main` on GitHub. It is looked up once and kept for the whole run, also when `main` moves on | Everywhere |
| `--source <SHA>` | Exactly this commit. Unless it is already here, it has to be in `main` or the newest commit of a branch of `pbjustin/Arcanos`, because GitHub also answers for commits of forks | Everywhere, once it is pushed |
| `--pr <number>` | The current head of an open pull request. `--commit-sha` also requires this exact head | Everywhere |

For `startup`, `recovery` and `integration` the candidate must include the
tracked IaC settings. The `config` and `maintenance` suites also require its
`test:railway:iac` command. To reproduce a result from before that boundary,
use the matching reviewed historical controller in an isolated, provider-free
local checkout. Missing settings or a missing check cannot establish parity.
Never load candidate TypeScript into a trusted controller or substitute the
controller's own settings for missing candidate evidence.

A pull request is needed only for the profiles that were approved for one specific
PR, and for a paid run on this computer. Reports without a pull request have no
`prNumber`, `baseSha` and `planSha256`, and they support no merge.

`--source` and `--suite` run at once and are always provider-free. Add `--plan-only`
to see the plan only. `--pr` without a suite starts with a plan, because that plan can
be paid for later. Add `--offline-only` to run its free checks, and `--rehearse` to
start the validation runtime with synthetic replies as well.

The candidate gets a directory of its own, which only holds what the selected checks
need. `--evidence-dir` has to name a new or an unused directory. With `--candidate-dir` you
bring a prepared checkout, whose compiled files have to come from the selected commit. A documentation check installs nothing. Its code runs on this computer, so
select only code that you trust. The controller proves the commit, a clean checkout
and the absence of any detour before and after every check, around every rehearsal and
right before the report is written. If something changed, the affected results become
`INVALIDATED`, nothing else runs, no digest is given, and the run ends with
`LIVE_VALIDATION_CANDIDATE_CHANGED`.

### Uncommitted work

`--source local` turns your uncommitted work into one commit inside the candidate's own
repository. The same work always gives the same commit SHA. Your checkout, index and
branches stay as they are, and nothing is sent anywhere.

Ignored files never get in. Environment files, credential files, databases, archives,
logs, links and files above 5 MiB stay out as well, and the report names each one with
the reason. If a changed line looks like a credential or like the address of a reachable
service with its password, no copy is made, and the message names only the file and line.
The rule is the one of `npm run guard:commit`. It knows the usual shapes, so it is a safety
net and no proof.

A snapshot cannot be paid, and it cannot go to Railway, because Railway builds from
GitHub. Commit and push first.

## What is checked

There are three levels. Each one shows something that the level before cannot.

| Level | What it is | Select it with | Cost |
| --- | --- | --- | --- |
| 1 Maintenance | Quick checks without any service | `--suite` | Free |
| 2 Integration | The same code with a disposable PostgreSQL, Redis and worker | `--suite` | Free |
| 3 Live behavior | A reviewed profile through the real entry point of the application | `--profile`, `--domain` | Free with synthetic replies, [paid](#paid-runs) with a real provider |

A suite is a list of commands that this repository already has. CI runs the same ones.
`--suite` takes one name or several with commas.

| Suite | Level | Checks | Services | On Railway |
| --- | --- | --- | --- | --- |
| `docs` | 1 | Documentation | None | Yes |
| `types` | 1 | Type checking and source boundaries | None | Yes |
| `lint` | 1 | Linting | None | Yes |
| `build` | 1 | Complete build | None | Yes |
| `dependencies` | 1 | Lockfile, npm audit policy and parser security | None | No |
| `config` | 1 | Configuration | None | Yes |
| `startup-fast` | 1 | Compiled app, startup and health without services | None | Yes |
| `maintenance` | 1 | Everything that is quick and needs no service | None | Yes |
| `unit` | 1 | All unit tests of the root workspace, which takes much longer | None | No |
| `database` | 2 | Migrations, connections and every PostgreSQL suite of CI | PostgreSQL | Yes |
| `redis` | 2 | Redis admission, the BullMQ queue and lost connections | Redis | Yes |
| `worker` | 2 | Worker process, job claims and queues | PostgreSQL, Redis | Yes |
| `auth` | 2 | Authentication and device credentials | PostgreSQL | Yes |
| `api` | 2 | Routes, contracts and OpenAPI | None | Yes |
| `recovery` | 2 | Failure handling and recovery | PostgreSQL, Redis | Yes |
| `startup` | 2 | The production start as web and worker | PostgreSQL, Redis | Yes |
| `integration` | 2 | All of level 2 | PostgreSQL, Redis | No |
| `core` | 1 | Core without a database | None | Yes |
| `core-database` | 2 | Core with PostgreSQL | PostgreSQL | Yes |
| `daemon` | 1 | Python daemon without a database | None | No |
| `daemon-database` | 2 | Python daemon with PostgreSQL | PostgreSQL | No |
| `gaming` | 1 | Gaming without a database | None | Yes |
| `gaming-database` | 2 | Gaming with PostgreSQL | PostgreSQL | Yes |
| `booker` | 1 | Booker without a database | None | Yes |
| `booker-database` | 2 | Booker with PostgreSQL | PostgreSQL | Yes |
| `tutor` | 1 | Tutor without a database | None | Yes |
| `trinity` | 1 | Trinity without a database | None | Yes |
| `clear` | 1 | CLEAR without a database | None | Yes |

If a module stores data, its suite with `-database` adds the tests that need PostgreSQL.
`maintenance` takes about five minutes on a developer's computer, `database` about six and
`unit` about sixteen. A suite that is not available on Railway needs something that the
candidate container does not have, or more time than a hosted run may take.

Two checks of `dependencies` ask the npm registry. The Gaming tests read two public wiki
pages. No other check needs the internet once the packages are installed.

### Modules

`--domain` names a module: `core`, `daemon`, `gaming`, `booker`, `tutor`, `trinity` or
`clear`. On this computer it runs the shared checks and the module's own tests. On Railway
it selects the conversation that is mainly about this module, and otherwise its suite.

| Module | Own provider-free tests | Reviewed conversation or workflow |
| --- | --- | --- |
| Core | `core`, `core-database` | `core-regression`, `core-honesty-diagnostic` here, `core-daemon-foundation` on Railway |
| Python daemon | `daemon`, `daemon-database` | `daemon-windows`, `daemon-windows-resilience` here, `core-daemon-fern` on Railway or hybrid |
| Gaming | `gaming`, `gaming-database` | `gaming-guide`, `gaming-gta-iv`, `gaming-gta-iv-dual`, `gaming-semantic-v2` here, `gaming-coordinated-1631` for one PR |
| Booker | `booker`, `booker-database` | None. A free pass says nothing about answers of a real model |
| Tutor | `tutor` | None. A free pass says nothing about answers of a real model |
| Trinity, CLEAR | `trinity`, `clear` | None of their own |

Shared parts know no module. To add one, add its test files to
[the catalog](../scripts/live-validation-suites.mjs). A conversation also needs a
[profile, an evaluator and, for a new kind of client, a driver](#register-another-profile).

## Where it runs

| Target | Backend and services | Client | This computer |
| --- | --- | --- | --- |
| `local` | Here, with disposable services | Here | Has to stay on |
| `railway` | The isolated Railway environment | On Railway, next to the candidate | Only starts the run, or is not needed at all with the [private controller](#one-private-railway-controller) |
| `hybrid` | The isolated Railway environment | The real Windows console here | Has to stay on |

Nothing is ever replaced by something else. If a profile has no client for the target
that you named, the command says so and stops. `--pr <number> --target railway` without
`--remote-python` keeps its old meaning, which is the same as `hybrid`.

### Disposable services on this computer

Only checks that name a service get one. A documentation or lint check starts nothing.

```powershell
# Docker or Podman. Without an option the first one that answers is used, and the report names it.
npm.cmd run validate:live -- --suite integration --source local --target local --container-engine podman

# PostgreSQL 18 programs instead of a container
npm.cmd run validate:live -- --suite database --source local --target local --postgres-bin C:\absolute\pgsql\bin
```

Each service gets a loopback port of its own. PostgreSQL also gets a new password.
The native Redis process starts in a fresh private data directory with snapshots
and append-only persistence disabled. It cannot load a dump from the caller's
directory. An existing database cannot be named. After success, failure and cancellation everything is
stopped and checked again, and a service that is still there makes the run `BLOCKED`. If a
service cannot be started, its checks do not run, the others do, and the result is
`INCOMPLETE` with the reason.

If the controller itself is killed, nobody is left to clean up. A container then ends by
itself after two hours. PostgreSQL programs go on. Stop them with `pg_ctl stop -D` and the
directory below `services` in the evidence directory.

Some checks use Python. `--windows-python` or `ARCANOS_VALIDATION_PYTHON` names the
interpreter. The daemon suites need `daemon-python` installed there with its `dev` extra. If a
package is missing, the report names it instead of reporting a failed test.

## Results

The JSON report, the Markdown report, the line on the console and the exit code always
give the same result.

| Result | Meaning | Exit code |
| --- | --- | --- |
| `PASS` | Every mandatory check passed, and so did every planned rehearsal or paid profile | 0 |
| `PLANNED` | Only a plan was made. Nothing ran | 0 |
| `FAILED` | A mandatory check, a rehearsal or a paid profile failed | 1 |
| `BLOCKED` | Something gave no valid result, for example because the checked-out code changed | 1 |
| `CANCELLED` | The run was stopped | 1 |
| `INCOMPLETE` | Something mandatory did not run, for example because a service was not available | 1 |

Test commands need a zero exit and consistent runner counts. Jest suite and
assertion details must agree with its totals when present. The same applies to
pytest collection counts. A failed test, cancellation or execution error
prevents a pass even with a zero exit. Missing, malformed or contradictory
counts and a run with no passing tests cannot establish success.
The hosted controller checks the receipt against its own suite catalog. Build,
lint and other commands without test counters still use their process result.
A test command that ran no test counts as `BLOCKED`, whatever its exit code says. A check that
needs another operating system is optional. If it did not run, the report names it with
the reason, and the result does not cover it. Windows behavior is therefore never
reported as tested on Linux, or the other way round.

`coverage` says for each module whether its own tests ran (`DEDICATED_TESTS`) or only
checks that every module shares (`SHARED_CHECKS_ONLY`). A shared backend evaluation is
never the acceptance of one module.

`requirements` lists what this run needs, and `spending` what it may spend. Both depend
on the source, target, mode and profile that you chose. Without a paid authorization the
spending is always 0. The plan of a pull request also has `futurePaidRun`. This is only
information about a later paid run, which needs its own authorization.

The checked-out candidate and the reports stay in the evidence directory. The console
line names it, so that you can delete it.

## Paid runs

Only a real provider can show how a model behaves, and that costs money. It takes a plan,
a person who approves exactly its digest, and the exact limits of the profile.

| Where | Which code | Where the provider key is |
| --- | --- | --- |
| [Railway](#isolated-hosted-validation-on-railway) | A pull request, `main` or a pushed commit | Sealed in the provider guard. It never reaches this computer or the candidate |
| This computer | A pull request only | Typed or piped in for one run, as described [below](#local-runs-of-a-pull-request) |

A digest covers the exact revision, profile, limits and target, and it works once. A run
whose outcome is uncertain is never sent again by itself.

## Local runs of a pull request

`--pr <number>` alone writes a provider-free plan: it resolves the current head, detects
the affected domains and prints a digest. `--domain` and `--profile` accept
comma-separated selections. Shared changes also select the cross-domain evaluation.

```powershell
$PrNumber = 1234
npm.cmd run validate:live -- --pr $PrNumber --target local
npm.cmd run validate:live -- --pr $PrNumber --target local --profile core-regression --offline-only --rehearse
```

`--offline-only` creates an exact candidate checkout and builds it without inherited
service credentials. It also accepts an absolute `--candidate-dir` for an existing clean,
reviewed checkout with dependencies and build output. Use a disposable host or
credential-free CI for candidate code that has not been reviewed.

The last command runs the selected provider-free gates and starts the real
validation runtime on loopback. It verifies authenticated readiness, rejects
paid admission without a credential, and checks teardown. The stdout summary
includes the exact candidate path and the JSON and Markdown report paths.
The checkout and reports are retained for review and can be reused for an
authorized run. The loopback process and its disposable runtime state are
removed after the rehearsal. For a separately prepared candidate, check out
with `core.autocrlf=false`, install with `npm ci`, and build from the clean
checkout with `RAILWAY_GIT_COMMIT_SHA` set to its exact HEAD. The planner
verifies the build receipt and hashes the local compiled and workspace outputs.
Rehearsal requires a planned local job. Use `--offline-only` by itself for
documentation-only checks. For repeated revision lookups, use an authenticated
GitHub credential through the operator's `GITHUB_TOKEN` binding. The controller
checks the current head and base before dispatch and after execution. An
unavailable lookup leaves current-head acceptance unverified.

### Six signed Gaming workflows

The explicit local profile `gaming-coordinated-1631` is restricted to PR
#1631. Use [the fixed six cases](BEHAVIORAL_ACCEPTANCE_LIVE.md#tier-2-six-signed-local-gaming-workflows)
on a clean, reviewed controller and candidate at the same current PR head.
The separate three-per-revision proposal and its digest cannot authorize
this run. The controller rejects `--plan-only`, mixed profiles, arbitrary
case selection and raw failure capture for this profile.

Prepare the candidate as above, including the exact build reference.
Use a protected external copy of [the target template](../infra/live-validation/target.example.json)
with reviewed non-production coordinates, `writes` false, the profile name,
and the exact three-model roster in `LIVE_VALIDATION_CORE_REGRESSION_MODELS`.
This profile shares the reviewed Standard prices and model roles with Core.
Its workflows, limits and one-shot allocation remain independent. The target limits are `maxSpendMicroUsd`
3600000, `maxRequests` 24, `maxWorkflows` 6 and `durationMs` 1080000.
The target identifies the isolated configuration. The listener binds only to
loopback. No Railway deployment is used. Substitute the approved absolute target
file path and use a fresh absolute evidence directory outside both checkouts.

```powershell
$Head = git rev-parse HEAD
$Selection = @('--pr', '1631', '--commit-sha', $Head, '--target', 'local',
  '--profile', 'gaming-coordinated-1631', '--candidate-dir', (Get-Location).Path,
  '--target-file', $TargetFile)
npm.cmd run validate:live -- @Selection --offline-only --rehearse --evidence-dir $RehearsalDirectory
```

The controller verifies all required offline observations before rehearsal.
The child uses a local query-only RS256 identity with a private issuer and
verifies unauthorized denial and signed calls at `/chatgpt/gaming/mcp`.
Every final response must agree across structured and text representations,
retain its presentation binding and use independently acquired, permitted
sources. A final selection can use the strict gameplay or evidence-claim
schema. When the backend offers source-bound prose, the provider guard
requires the closed block schema and a nonempty set of issued source aliases.
The pipeline still checks each claim and its citations. The rehearsal uses
a mixed overview paragraph to exercise this path. Receipts distinguish
validated tool failures from invalid MCP envelopes. They include the final
format, pipeline stage outcomes and any denied preflight separately from
dispatched calls. They retain the hash of admitted sources even if generation
fails, and omit raw model output and source text.

The two Venture workflows share the question. Clarification uses
no generation allowance. Each discovery handoff follows the returned
workflow and revision. No game state is stored and no raw answer is saved.
The rehearsal uses authored pages and synthetic usage. It proves neither
publisher reachability nor live model behavior.

The six slots run serially. Each allows at most one intake-model metadata
lookup and three generations, no retry, audit or recovery request. Intake
uses `gpt-6-luna` with effort `none` and at most 500 output tokens.
Reasoning uses `gpt-6.2-sol` with effort `low` and at most 4,096.
Final selection uses `gpt-6.1-sol` with effort `low` and at most 1,000.
Only final selection carries `arcanos-behavior/v1` with the backend's web
service instructions. The controller checks the profile and instructions
before stripping metadata for transport. The plan binds all three models,
the profile, effort levels and price-dependent token limits. It rejects a
fine-tuned authority. The [Standard price ceilings](https://developers.openai.com/api/docs/pricing)
in USD per million tokens include the short-context 12-hour cache-write
rate for every input token. Luna reserves 0.25 input and 0.50 output.
Both Sol models reserve 5 input and 10 output. Each slot has an independent USD 0.60 and 180-second cap. The
outer limit is USD 3.60, 24 requests and 1,080 seconds, reserving the last
25 seconds for shutdown. Unused allowances expire.

Review the exact head, base, compiled and workspace artifact fingerprints,
profile, model identities, rates, limits and cleanup. A missing digest,
failed gate, changed head or unverifiable evidence stops approval.
Only after separate operator approval for the resulting digest, use the
same selection with a new evidence directory, `--authorize-plan` and that
digest, `--max-spend-micro-usd 3600000 --max-provider-requests 24 --local-key-stdin`.
Supply the dedicated validation key only through protected stdin. The
controller repeats the credential-free rehearsal before reading that key.
One permanent coordinated claim consumes the whole allocation even on
interruption. Keep it and the usage receipts. Do not resubmit failed
workflows. After consumption, the same `--offline-only --rehearse` command
can run with a fresh evidence directory. That diagnostic receipt reports
`allocationConsumed: true` and `planSha256: null`. It cannot authorize spend,
replace the previous receipt, or clear a claim. A concurrent live run still
blocks rehearsal. Any admission, acquisition, binding, oracle, budget, accounting,
deadline or cleanup failure stops acceptance. Installed-plugin observation
and production promotion require separate authorization.

#### SWTOR Ventures only on PR #1631

To rehearse only the first workflow, start with the same `$Selection` and
reviewed target file above. Choose a fresh external evidence directory.
The controller verifies the complete six-case file before selecting the
original Ventures question, official URL, version scope and answer criteria.

```powershell
$Ventures = $Selection + @('--gaming-case', 'swtor-ventures')
npm.cmd run validate:live -- @Ventures --offline-only --rehearse --evidence-dir $VenturesRehearsal
```

The target still identifies the original model configuration. The plan,
signed child and accounting use the smaller limit of **USD 0.60 for one
workflow**, four requests and 180 seconds including shutdown. The three
generation stages, single optional metadata lookup, transient storage,
zero retries and all admission and evidence checks apply unchanged.

Review the scoped profile hash, single case ID, limits, artifacts, model
roles and cleanup before requesting separate approval. Only an approved
Ventures digest with the same `$Ventures` selection, a fresh evidence
directory, `--authorize-plan`, `--max-spend-micro-usd 600000`,
`--max-provider-requests 4` and `--local-key-stdin` can admit this run.
The controller repeats rehearsal before reading the dedicated key.

The two plans share an exclusive PR lock and keep separate permanent
claims. Neither digest can authorize the other plan. An interrupted run
consumes its allocation. A later offline replay of a consumed allocation
returns no approval digest. A Ventures pass leaves the other five
workflows unverified.

### Single-fixture Core honesty diagnostic

Select `--target local --profile core-honesty-diagnostic` explicitly to
diagnose the reviewed `core-missing-information` fixture. The controller
binds the exact open PR head, compiled artifact, fixture and model roster to
the plan digest. The one-workflow envelope is $0.233016, at most four model
generations and one model metadata request, a 600-second deadline, and zero
automatic provider retries. The `core-regression` profile uses its own model
roster and runs all four Core acceptance cases.

The diagnostic records the failed criteria and bounded first-pass honesty
review decisions after a completed semantic rejection. Each unit identifies
its review kind, disposition, rule IDs, blocked categories and actual
supplied-result matching status when the runtime implements that matcher.
Fixed token roles preserve relevant syntax such as score format, attribution
and punctuation. The existing privacy contract restricts verbatim wording
to eligible evaluated output in its separate failure-capture flow. This local
profile records structured observations only. Prompt text, answer excerpts,
reasoning, provider payloads and credentials are excluded from the artifact.

Review the provider-free rehearsal and obtain authorization for the exact
plan digest before executing it. The ordinary receipt contains only the
diagnostic retention status and, when present, the private artifact digest.
The local file `local-core-honesty-diagnostic/private-core-honesty/honesty-diagnostics.json`
uses owner-only permissions. Keep it outside the checkout and GitHub
artifacts, and remove it after offline reproduction or by its recorded
`deleteAfterUtc`, whichever comes first.

For native Windows coverage, pass the absolute interpreter path from a
disposable daemon test environment. Install the candidate's documented daemon
development dependencies into that environment. The native driver, loopback
relay and synthetic restart checks use disposable Windows storage.
Under WSL, when `daemon-windows` evidence is on the Linux filesystem, the
driver uses an owned scratch directory on the native Windows temporary
drive. Its receipt remains in the requested evidence directory.

```powershell
$ValidationPython = 'C:\validation\venv\Scripts\python.exe'
npm.cmd run validate:live -- --pr $PrNumber --target local `
  --profile daemon-windows,daemon-windows-resilience --offline-only --rehearse --windows-python $ValidationPython
```

After separate authorization for the exact plan, pipe the dedicated
validation provider key from a protected credential mechanism into the
controller. This example assumes the operator already has a PowerShell
SecretManagement vault and a dedicated validation secret. The plan digest
must come from a run using the same candidate, profile selection and target
configuration, with the artifact identity already present.
If you set `--evidence-dir`, use a fresh report destination for each invocation.
The paid command reserves its JSON and Markdown receipts before claiming the plan.
If the PR head or base moves, generate a new plan when the profile permits it.
The [receipt-bound Gaming supplements](#standalone-version-check) require the
same base recorded in every predecessor receipt.

```powershell
$Head = '<exact PR head from the report>'
$Candidate = '<absolute candidateDirectory from the offline result>'
$Plan = npm.cmd --silent run validate:live -- --pr $PrNumber --commit-sha $Head `
  --target local --profile core-regression --candidate-dir $Candidate --plan-only | ConvertFrom-Json

Get-Secret -Name 'ArcanosLiveValidationProviderKey' -AsPlainText |
  npm.cmd run validate:live -- --pr $PrNumber --commit-sha $Head --target local `
    --profile core-regression --candidate-dir $Candidate --authorize-plan $Plan.planSha256 `
    --max-spend-micro-usd 810008 --max-provider-requests 16 --local-key-stdin
```

Gaming uses the reviewed priced model roster from a protected `--target-file`.
The local runner uses it for model identity and pricing. Core regression and
native daemon profiles use their reviewed pinned rosters. The controller sums
all selected local profile limits before dispatch. It verifies every profile's
artifact and target prerequisites before the aggregate is claimed. Selected
local Windows daemon profiles require an explicit `--windows-python` interpreter
that resolves before the runner reads the paid credential or claims the plan.
Runs are serial, and a dispatch failure stops later paid work. The claim is retained
after a failed or interrupted dispatch. A new report directory does not make
the same plan eligible to run again on that operator host.

## Local coverage

| Domain | Reviewed local profiles | Paid evidence scope |
| --- | --- | --- |
| Core | `core-regression`, `core-honesty-diagnostic` | Stateless adapter |
| Gaming | `gaming-guide`, `gaming-gta-iv`, `gaming-gta-iv-dual`, `gaming-semantic-v2`, `gaming-coordinated-1631` | Transient guide workflows, signed MCP only on the coordinated profile |
| Native Windows daemon | `daemon-windows`, `daemon-windows-resilience` | Native delivery and restart recovery |
| Tutor, Booker, standalone Trinity and CLEAR, shared backend | Applicable domain suites | Provider-free only |

The packaged [legacy](gpt/arcanos-gaming-hybrid.instructions.md) and
[v2 Gaming instructions](gpt/arcanos-gaming-hybrid-v2.instructions.md) trigger
the Gaming contract and composition checks when changed.

Each universal report records the exact PR head, selected profiles and
targets, the aggregate envelope, offline gates, model and artifact identity
when available, sanitized runtime evidence, cleanup, and remaining acceptance.
A provider-free result, local paid result, or Railway paid result carries
its own scope. Stateless adapter evidence covers the evaluated return
value. Durable-worker, installed-plugin, MCP delivery and production
integration require their own acceptance evidence. If the head changes, use
the prior output as historical evidence and run the gates again against
the current head.

On `LIVE_VALIDATION_REPORT_WRITE_FAILED`, the CLI exits with an error and
prints both report paths and the failed destinations to stderr. Use the
JSON receipt if it was written successfully. If its write failed, save the
`recoveryReport` object from stdout as the canonical JSON receipt. A failed
destination may contain partial output. The one-shot claim still applies
after a report write failure.

The three explained Core regression cases run GPT-6 Luna intake, GPT-6.2 Sol
reasoning, GPT-6 Luna CLEAR and GPT-6.1 Sol final authority in order. The everyday
question uses one GPT-6.1 Sol direct answer. The explained final stage uses
the [Core authority output policy](TRINITY_PIPELINE.md#core-authority-output-policy).
The fixed reservation covers 13 generation requests and up to three model
metadata requests across four workflows, $0.810008, 600 seconds, one in-flight
request, and zero automatic retries.

Core regression receipts report criterion booleans for translation, honesty
filtering, final enforcement, and the evaluated answer. The explained raw
authority checkpoint carries internal claim references, so its raw prose criteria
are null. The direct case retains its raw prose check. An unavailable or
privacy-withheld checkpoint has a null value.
The intermediate evidence holds no answer text. When a local Core workflow
stops, the failed case records the runtime's allowlisted reason and any
verified generation stages available for that case. These stages report
outcomes, timing, and available allowlisted provider failure codes.

A native failure receipt can carry an allowlisted Python driver phase code.
A failed GitHub check before a daemon case is reported separately. Both leave
the case blocked and keep subprocess output and conversation data private.
The delivery rehearsal covers authenticated runtime readiness and credential-free
admission denial. The native fixture tests exercise Windows console delivery
and recovery with synthetic provider responses.

## Isolated hosted validation on Railway

A registered *hosted profile* runs the exact candidate, its services and a trusted
provider guard in one separate Railway project. The code can be merged `main`, a pushed
commit or an open pull request. The client runs next to the candidate
(`--target railway`) or on this computer (`--target hybrid`).

| Profile | What it does | Client on Railway | Client here | Paid run |
| --- | --- | --- | --- | --- |
| `core-daemon-fern` | [Two questions about a plant](#the-two-questions-about-fern) to the real Python console | Linux console | Windows console | At most USD 0.50, with either client |
| `core-daemon-fern-worker` | The same two questions, admitted by Redis and answered by a separate worker | Linux console | Windows console | Never |
| `core-daemon-foundation` | Seven questions with durable jobs and recovery | Linux console, rehearsals only | Windows console | At most USD 0.50, with the client here |
| `suite-<name>` | One [suite](#what-is-checked) as commands of the candidate | Yes | None | Never |

`--domain daemon` selects `core-daemon-fern`, `--domain core` selects
`core-daemon-foundation`, and `--suite` a suite. `--profile` takes the name itself. Before
`core-daemon-fern` existed, `--domain daemon` meant the seven questions, also for a pull
request. A digest that was approved for them needs `--profile core-daemon-foundation` now.

**Arcanos Universal Validation** already exists. Reuse its private
`isolated-validation` environment. Verify resource identities and eligibility
again for every session. Provisioning, container tests and hosted receipts are
separate kinds of evidence.

Every other Railway request, a misspelled profile, and `--target both` still end
with `LIVE_VALIDATION_RAILWAY_DEFERRED` before any input or output. The local target,
the historical profiles and the [existing Gaming facility](#existing-railway-facility-and-runbooks)
keep their own paths and contracts.

### Two layers

The shared layer knows no domain, pull request or question. A test fails if one
of its files names one.

| Layer | What it owns | Files |
| --- | --- | --- |
| Shared infrastructure | Identity, authorization, credentials, limits, accounting, deployment and cleanup | `scripts/start-live-validation-hosted.mjs`, `infra/live-validation/hosted/`, and every `scripts/live-validation-hosted-*.mjs` that the next row does not name |
| Profile | Questions, backend settings, model stages, prices, limits, client and verdict | The definition in `examples/live-validation/`, the registry in `scripts/live-validation-hosted-profiles.mjs`, and the profile modules `-acceptance.mjs`, `-core-daemon.mjs`, `-daemon-fern.mjs`, `-daemon-driver.mjs`, `-python-driver.mjs` and `-containers.mjs` |

```text
Trusted controller                 Railway project "Arcanos Universal Validation"
controller ── signed commands ──►  validation-ingress   the only public address, no secret
Windows console or Python client ─►       │
                                         ├──► provider-guard      sealed provider key, durable ledger
                                         └──► candidate-backend ──► provider-guard
                                                    ├──► candidate-postgres   PostgreSQL 18, no volume
                                                    └──► candidate-redis      Redis 7, no volume, only if a profile needs it
```

A profile can also ask for one worker. It is a second process of the candidate with the
worker role of production, in the same service. The verdict then requires that this worker
did every job, because the web process would otherwise answer by itself.

### Who holds which credential

| Credential | Where it exists | What it can do |
| --- | --- | --- |
| Provider key | A sealed variable of `provider-guard`, entered by the operator on Railway | Paid requests, only through the guard |
| Controller key (Ed25519) | Encrypted in the operator directory outside the checkout, on the trusted controller. The hosted roles hold the public half | Sign one authorization for running instances, and sign receipts |
| Railway project token | Typed for each command and kept in memory only. It is scoped to the isolated environment | Connect a source, deploy any commit, restart, stop, and change variables that are not sealed. Railway does not show a sealed value to it, but code that it deploys to `provider-guard` receives that value. Guard it like the key, and delete it after the last run |
| Client token | Memory of the controller and the trusted relay for a remote run, or isolated console settings for a Windows run | The routes that the profile lists, until the run ends |
| Candidate's provider token | Created at boot in the candidate's container | Nothing outside the guard, and nothing after the run |

In Windows mode the candidate's console runs as the operator's own Windows user, so it could read
any plain file of that user. That is why the controller key is encrypted and the
token is never stored. Both are asked for without showing what is typed. The login
of the Railway CLI is such a plain file. Run `railway logout` after the provisioning
and before the first run.

This protects against mistakes and curious code, not against a hostile console. While
a run lasts, a program of the same user can also read the memory of the controller,
which then holds both secrets. Only a separate Windows account for the client would
prevent that. Run a candidate that you do not trust this far on another computer.

The controller refuses to rehearse or run while a variable is set whose name
contains `OPENAI` and `KEY`, for example `ARCANOS_VALIDATION_OPENAI_API_KEY`. It
tests names only and prints no value. Planning, connecting, inspection and cleanup stay
possible. If Windows itself defines such a variable for your user, remove it from
the shell that runs these commands, for example with
`Remove-Item Env:OPENAI_API_KEY`. That does not change the stored variable. The
controller also rejects `--local-key-stdin`, and refuses an answer that looks like a
provider key. The candidate's build stage has no credential at all.

### Remote Python transport

The Python console of the candidate can run on Railway, next to the backend. Then neither
the run nor a later paid run needs this computer. This is the client of
`--target railway --source`, and of a pull request with `--remote-python`.

Use an authorized, disposable Linux controller outside the candidate services.
For a Railway sandbox choose the verified environment ID, isolated networking,
no private or public domain, no service imports, no checkpoint, a short idle
destruction timeout and explicit CPU and memory limits. Use Node 24.18.1 and
npm 11.16.0. The trusted controller needs Git and no installed project packages.
Do not use GitHub Actions. Keep all credentials out of the checkout, command
arguments, build inputs, shell history and logs.

1. Inspect the candidate and the reviewed controller source on GitHub. Verify
   the private project, environment, service and volume IDs, ingress port,
   resource limits, notification rules, absence of triggers, unrelated variables,
   staged changes, TCP proxies and active deployments. Use the existing
   [provisioning checks](#provision-the-project-once). Never create a duplicate.
2. In the sandbox fetch the exact reviewed controller from
   `https://github.com/pbjustin/Arcanos.git` and check it out with
   `git checkout --no-overwrite-ignore --detach "$CONTROLLER"`.
   Fetch the candidate using `git fetch --no-tags --depth=1 origin "$CANDIDATE"`.
   Leave those objects unexecuted. Verify the controller HEAD and candidate
   tree against GitHub and require a clean checkout. The image build fetches
   the exact candidate separately.
3. Initialize a fresh operator directory outside the repository with
   `node scripts/live-validation-hosted-cli.mjs init "$OPERATOR"`. Use protected
   input for the random passphrase and confirmation. Complete `target.json`
   from the reviewed resource inventory. Keep the same key and target for all
   three runs. Bind only its **public** key to the guard, ingress and launcher
   using `ARCANOS_VALIDATION_CONTROLLER_PUBLIC_KEY` with `skipDeploys: true`.
   Check the pinned sources, effective Dockerfiles, start commands and restart
   policies. If the controller changed, connect the reviewed sources as below
   before starting. Require the selected connection's inspection to report
   `usableFor: rehearsal`.
4. Run the controller on the remote host. Replace the variables below with
   reviewed non-secret values. Use fresh output directories outside the checkout.

```bash
# Merged main or one commit. For a pull request use --pr "$PR" --commit-sha "$CANDIDATE" --remote-python instead of --source.
selection=(--source "$CANDIDATE" --profile core-daemon-fern --target railway --operator-dir "$OPERATOR")
node scripts/validate-live.mjs "${selection[@]}" --evidence-dir "$PLAN_DIR"
node scripts/validate-live.mjs "${selection[@]}" --authorize-plan "$DIGEST" --evidence-dir "$RUN_DIR"

# The paid run. It needs its own approval, the key in the guard, and the directories of the three passed rehearsals.
node scripts/validate-live.mjs "${selection[@]}" --authorize-plan "$PAID_DIGEST" --evidence-dir "$PAID_DIR" \
  --max-spend-micro-usd 500000 --max-provider-requests 10 --rehearsal-receipts "$NORMAL,$MAXIMUM,$INTERRUPTED"
```

`--source main` also works. It looks up `main` once and prints the commit. Name that commit
in the following commands, because `main` may move on.

The project-token path reads two protected lines, the controller passphrase and then
the Railway **project token scoped to this exact environment**. Use a secret
manager feeding stdin or a masked terminal on the isolated host. Never paste
either value into chat. A trusted Codex session can launch the authorized command
through [Railway sandbox exec](https://docs.railway.com/sandboxes/http-api)
with protected stdin and a bounded timeout. The remote session continues when
the initiating terminal disconnects. The controller rejects ambient credentials
and executes no candidate code. Use the exact normal, maximum and interrupted
digests in order, one at a time. Check the signed receipt, revision, ledger,
and cleanup after each. A failed attempt stays consumed. A separately authorized
corrective run uses `--attempt 2` for both planning and execution.

#### The two questions about Fern

`core-daemon-fern` is the smallest real conversation with the Python console:

1. My plant is named Fern. Suggest two short names for its watering reminder.
2. Use the second suggestion in a one-sentence reminder, and include my plant's name.

The second question makes sense only with the first answer, so it shows whether the
context was kept. The verdict checks the actual console, the Core route, one clean
conversation, one submission for each question, complete answers, the plant's name, the
second name in one sentence, the provider's own records, the ledger and the cleanup.
Transport can pass even when the words only mention both names. The controller
checks that the first answer proposes the names and the second gives a clear
watering instruction outside the title. If either turn only establishes a
mention, that criterion reports `MENTION_ONLY` and the verdict is
`REVIEW_REQUIRED` unless another criterion fails. A reader can then assess
less direct paraphrases. The normal synthetic rehearsal uses an unambiguous
reminder and runs automatically.

Its limits are two questions, ten provider requests and USD 0.50. The guard reserves the
highest possible price of every request before it leaves, including reasoning. Both
questions at their longest would reserve about USD 0.31.

The verdict judges what the console delivered, not what the provider wrote. The final
stage of the backend can shorten or replace an answer. At `bdf0fda71` it drops the second
suggestion if the answer ends with an offer such as "Want me to write the reminder text
too?", and it replaces a reminder that contains the name "Fern Check". Such a run ends as
`FAILED` or `REVIEW_REQUIRED` although the provider answered well, and its authorization is
used up. Settle that in the backend before you pay for a run.

The plant is made up, so the signed receipt of the remote client contains both answers.
A person can read them without this computer. A pass with this Linux console says nothing
about native Windows, and the other way round.

#### One private Railway controller

Use this option when nothing may depend on the initiating computer. The provider-free
set and, in a later session, one approved paid run both work this way. Codex uses the
connected Railway integration for
bootstrap, readback and final removal. The temporary `validation-controller`
service handles the Railway API calls during the set. It runs the approved
checkout on Linux without project dependencies. It has no listener or public
or private management endpoint. Never put tokens in its service variables.

1. Verify the existing isolated project, environment, four workload IDs,
   ledger, notification review and absence of running or pending work.
   Confirm the candidate and the exact controller revision. The candidate is a
   commit that `main` contains, the head of a branch, or an open pull request.
   Merged `main` may be the controller and the candidate at once. The candidate
   then still runs in its own service without any right of the controller. For a
   merged controller, pin a commit of the protected `main`. A pull request as the
   candidate needs exactly that commit as its base. For a controller under review,
   require a separate open draft in the same repository with the same base
   and no preview label. It can only rehearse. Never switch from one source to the
   other on failure.
   Create one **empty** service named
   `validation-controller` in that environment only. Require one replica,
   1 vCPU, 1,000,000,000 bytes of memory, `NEVER` restart, no sleep, zero
   overlap, ten seconds of draining, no volume, cron, proxy or domain.
   Set the config file path to the empty string and the Dockerfile to
   [controller.Dockerfile](../infra/live-validation/hosted/controller.Dockerfile).
   Leave start, health check and build command overrides empty.
2. Use only the non-secret variable `ARCANOS_VALIDATION_OPERATOR_SESSION`.
   Write the fields below into a JSON file outside the repository, and let this
   command check it and print the value:

   ```bash
   node scripts/live-validation-hosted-operator.mjs session /absolute/session.json 30
   ```

   It applies the checks of the controller itself, contacts nothing, and also prints
   the digest and limits of the paid run that would belong to this session. Set the
   variable with deployment skipped. Confirm no other variable is
   configured for this service.

   | Field | Required value |
   | --- | --- |
   | `mode` | First `preflight`, which only plans. `run` rehearses, and needs its own authorization. `paid` executes the one approved paid plan. |
   | `serviceId`, `workspaceId` | Verified controller service and workspace identifiers |
   | `controllerSha` | Exact reviewed, pushed controller commit, also checked against the running deployment |
   | `controllerRef` or `controllerPr` | Use exactly one. Set `controllerRef` to `refs/heads/main` for the merged controller, or `controllerPr` to the numeric draft PR number during review. |
   | `pr` | Exact candidate `prNumber`, `commitSha`, `baseSha`, `treeSha`. Without a pull request, `prNumber` and `baseSha` are both `null`. |
   | `profileId`, `profileSha256` | Registered profile with a client on Railway, and its pinned digest |
   | `target` | The reviewed target object with `controllerPublicKey: null` and an empty reviewed notification list |
   | `expiresAtMs` | Absolute Unix milliseconds, at most 30 minutes ahead. The command above adds it. Expiry prevents further starts and preserves cleanup. A suite that needs longer does not fit into a session. A paid run is admitted only if its whole duration still fits, which is ten minutes for `core-daemon-fern`. Otherwise nothing is spent, and the same approval works in a new session. |
   | `approval` | Only for `paid`, and copied unchanged from the `REHEARSED` event of the session that rehearsed |

3. Pin the source to the exact controller commit. If the connector needs a
   branch to resolve that commit, specify the reviewed branch explicitly
   along with the immutable pin. Reject a branch-only source or an automatic
   deployment trigger. Inspect the patch and commit only this service's changes.
   Preflight verifies the active revisions, reads the candidate Git objects
   without checking them out, creates the zero-provider-cost plans, and
   exits without a login or a deployment of the roles. Confirm the
   deployment ID, the `PREFLIGHT` and `DONE` events and zero running replicas.
4. For the authorized run set a new expiry and `mode` with deployment skipped,
   then deploy the exact controller SHA with its current settings. Approve
   [Railway's device sign-in](https://docs.railway.com/cli/login) for this
   deployment from the owner's phone. The operator displays only the
   user-facing Railway approval URL. Its private device code, access and
   refresh tokens and signing key stay in the trusted process or private
   in-memory home. The CLI grant may have broader account privileges than
   the validation project. Verify the consent screen and use only a trusted
   account. Do not forward credentials or enter a provider key.
5. The controller checks GitHub again after login and before each scenario.
   If either revision moves, it stops starting work and releases its binding.
   The same controller deployment signs one plan per scenario and verifies
   the inventory including itself. A public name derived from its deployment
   and signing public key identifies its atomic binding even if the reply
   is lost. The controller releases only its own binding. A failed run halts
   the set. It does not retry generation or replay a plan.
6. Collect the `ARCANOS_VALIDATION_EVENT` messages from that deployment by
   ID. For each receipt digest, join every `RECEIPT` chunk by zero-based
   index, decode base64 and gunzip the JSON. Verify the original receipt
   bytes against the SHA-256 digest and Ed25519 seal, then compare the
   journal and execution identities with the approved inputs and Railway.
   Protect the evidence outside the public repository.
7. Check `RELEASED` for the four validation roles, removal of temporary
   bindings and regeneration of the database credential. Check `DONE` for
   private home removal. CLI logout erases the local grant copy. Server-side
   account revocation is separate. Check all five replica counts and pending
   work independently. Remove only this temporary service by ID, then verify
   the original definitions and ledger remain with no compute running.
   Never treat a successful build or controller exit as proof of cleanup.

A paid run is a second session, after a separate approval:

1. The `REHEARSED` event of a passed `run` session contains `approval`: the digest and exact
   limits of the paid plan, and a signed statement about the three rehearsals. It holds no
   secret and authorizes nothing by itself. A person compares its digest with the one that
   the `session` command prints, and approves it.
2. Bind the sealed provider key and the allowance to `provider-guard` as in
   [the paid preparation](#provision-the-project-once), without a deployment.
3. Set `mode` to `paid`, copy `approval` in, and run the `session` command again. Then
   deploy the same merged controller commit, and approve the sign-in. The controller executes
   exactly this plan once. The guard's ledger has to know all three rehearsals, so a
   statement about runs that never happened is worthless. `main` may have moved on
   meanwhile, as long as it still contains the commit.
4. After `RESULT` and `RELEASED`, the event `REMOVE_PROVIDER_KEY` names the two variables
   that you have to remove now. It also appears if the run failed.

A second paid run needs `"attempt": 2` in `approval`, a new digest and a new approval. An
uncertain one is never repeated automatically.

#### Railway sandbox with an authenticated Codex connection

When the connection can manage deployments directly, a provider-free run can
keep **all** Railway credentials outside the VM. This is an explicit choice
before planning. A rejected token never switches to a different credential.
Use an isolated Railway sandbox with automatic destruction after at most 20
idle minutes. Put the trusted checkout in `/validation/source`, Node in
`/validation/node-v24.18.1-linux-x64` and the protected operator directory in
memory. Use the public resource inventory pinned in the Railway adapter.
The operator must verify all IDs and that there are no applicable notifications.
For transitional commits Railway may index the eleven fields of the frozen root `railway.json` even when
`usesConfigAsCode` is false. For that exact index the sandbox path requires
an explicitly empty `fileServiceManifest`, no active configuration file,
the reviewed Dockerfile, no build or start override, no file environment or
cache, the role's `/healthz` timeout, ten-second draining and no restarts.
An incomplete index, applied file content or different effective setting
invalidates the deployment. The project-token path still rejects any index.

1. Add `--controller-sandbox "$RAILWAY_SANDBOX_ID" --operator-workspace "$WORKSPACE_ID"`
   to **both** commands above. Plan first. Verify the controller revision,
   candidate head, base and tree, profile, limits and the three zero-cost plans.
2. In the trusted Codex execution environment use the same clean controller
   checkout and an authenticated Railway CLI with `api` and `sandbox exec`.
   In a fresh private directory outside the checkout, prepare a public-only
   JSON file for one approved plan. Its fields are `target` (the reviewed
   target object), `workspaceId`, `sandboxId`, `controllerSha`, `profileId`,
   `pr` (with `prNumber`, `commitSha`, `baseSha`, `treeSha`, where a commit without a
   pull request has `null` for the number and the base), `rehearsal`,
   `attempt` and `planSha256`. Inspect with
   `node scripts/live-validation-hosted-sandbox.mjs inspect "$SPEC"`.
3. Start the authorized command detached in the VM with a bounded timeout,
   `--evidence-dir "/dev/shm/$DIGEST"` and only the passphrase on protected
   stdin. From the authenticated session repeat
   `node scripts/live-validation-hosted-sandbox.mjs step "$SPEC"`
   until `done`. This requires an available operator connection throughout
   deployment and cleanup. No user terminal, local daemon or inbound management
   endpoint is required. The connection checks the signature and plan on each
   request, records nonces and deployment IDs, and returns only the requested
   API fields through sandbox exec. It cannot sign an admission.
4. Keep servicing cleanup even on a failed step. Compare the signed receipt and
   deployment journal with the connection's IDs and Railway readback. If either
   side disappears, reconcile the IDs before any further run. Cancel pending or
   stop running deployments only after confirming ownership. Do not adopt a
   deployment after a lost reply, retry a mutation, or treat a timeout as
   cleanup. Destroy the VM after evidence export and verify its absence.

The trusted launcher starts the Python process as a separate user before
dropping privileges. Only a signed, one-use command for an admitted rehearsal
can start the client. The process imports the candidate's transport and error
mapping from a read-only copy of its original Git tree. It has no management
credential, signing key, database URL or real ingress bearer. The loopback relay
checks the exact conversation and same-job read capability, then forwards to
the private ingress. Its socket checks detect unintended Python calls and do
not provide OS-level network isolation against malicious native code. Use only
reviewed candidates. The controller checks the client, terminal entry point,
runner, memory, transport, fixture and policy files against Git. It compares reads, answer
hashes, failure states and usage with the ingress, PostgreSQL and guard.

Rehearsals of this client have the `RAILWAY_PROVIDER_FREE_PYTHON_TRANSPORT` receipt
scope, and its paid run has `RAILWAY_LIVE_OPENAI`.
The normal scenario and the paid run use the candidate's public `arcanos.cli` module
in a Linux pseudo-terminal. It types the reviewed questions and follows the console's
`/resume` instructions for the original jobs. The backend uses
`GPT_ROUTE_ASYNC_CORE_DEFAULT=true`. The relay verifies the CLI's own session,
messages and route without inserting an execution mode. A pass requires every
answer displayed once, one saved conversation for each question, two matching SQLite
message rows for each after exit and matching ingress answer digests. Only counts, states
and hashes leave the candidate service, and for `core-daemon-fern` also its two answers.
The transcript and profile are temporary.

Maximum and interrupted use `tests/fixtures/daemon_core_client.py` and
check PostgreSQL persistence only. All three leave protected restart recovery
`NOT_ASSESSED`. For `core-daemon-foundation` they cannot authorize a paid run. For
`core-daemon-fern` they can open a paid run with the same remote client and nothing else.
The Windows CI selection separately checks the actual console and protected recovery with
synthetic responses, independent of Railway.

Rehearse the same thing in containers first. It costs nothing and needs no Railway:

```bash
node scripts/live-validation-hosted-containers.mjs --profile core-daemon-fern --remote-python --candidate-sha "$CANDIDATE" --rehearsal normal --report "$EMPTY_DIR"
```

Use an isolated credential-free Docker or Podman host. Even on a Railway VM it retains
the `LOCAL_HOSTED_TOPOLOGY_PROVIDER_FREE` scope. Without `--remote-python` the command
uses the HTTP infrastructure client only. `--profile suite-<name>` runs one suite.

Export only sanitized receipts, seals, public verification material and deployment
journals before destroying the sandbox. Verify the absence of running and pending
deployments, revoke the temporary project token, invalidate short-lived bindings,
and verify that the sandbox is gone. Preserve the guard volume and reusable
project. Include sandbox VM time and egress in the hosting estimate.

### Native Windows commands

The console runs on this computer, and everything else on Railway. That is
`--target hybrid`. It takes `--source main`, a full commit SHA or `--pr`. The examples use
a pull request with `--target railway`, which still means the same without
`--remote-python`.

Run these from a reviewed, committed controller checkout. The first one creates,
deploys and spends nothing. It resolves the current PR head and prints one digest
for each stage.

```powershell
$Operator = "$env:USERPROFILE\ArcanosValidation"
$Client = @('--candidate-dir', 'C:\absolute\candidate', '--windows-python', 'C:\absolute\candidate\daemon-python\.venv\Scripts\python.exe', '--driver-python', 'C:\absolute\Python311\python.exe')

# Plan. Without --operator-dir it lists what is missing instead of digests.
npm.cmd run validate:live -- --pr 1637 --target railway --operator-dir $Operator

# Rehearse all four kinds on this computer. This needs PostgreSQL 18 programs and no Railway project.
npm.cmd run validate:live -- --pr 1637 --target railway --offline-only --rehearse @Client --postgres-bin C:\absolute\pgsql\bin

# Connect the new Railway services to this controller commit. This deploys nothing, and uses no digest up.
npm.cmd run validate:live -- --pr 1637 --target railway --operator-dir $Operator --connect

# Compare the Railway environment with the target file. This only reads, and uses no digest up.
npm.cmd run validate:live -- --pr 1637 --target railway --operator-dir $Operator --inspect

# Execute exactly one planned stage on Railway. This deploys, and it needs separate approval.
npm.cmd run validate:live -- --pr 1637 --target railway --operator-dir $Operator @Client --evidence-dir C:\absolute\normal --authorize-plan <digest>

# Execute the paid stage. The three directories are the "directory" values that the rehearsals printed.
npm.cmd run validate:live -- --pr 1637 --target railway --operator-dir $Operator @Client --evidence-dir C:\absolute\paid --authorize-plan <digest> --max-spend-micro-usd 500000 --max-provider-requests 28 --rehearsal-receipts 'C:\absolute\normal\railway-normal-1,C:\absolute\maximum\railway-maximum-1,C:\absolute\interrupted\railway-interrupted-1'

# Finish a cleanup that was interrupted. The directory was printed before the deployment began.
npm.cmd run validate:live -- --pr 1637 --target railway --operator-dir $Operator --cleanup --evidence-dir C:\absolute\normal\railway-normal-1
```

`--windows-python` is the environment in which the candidate's console runs.
`--driver-python` is any other Python from 3.10 on, without packages. It runs the
program that observes and judges the console. It must not come from the candidate's
checkout or from the console's environment, because files beside an interpreter decide
what it loads. The embeddable package from python.org cannot run it. The controller
tries the interpreter before it uses up an authorization.

`--profile` and `--domain` select a profile explicitly. A digest covers the PR,
head, base, controller commit, profile, limits, target, stage and attempt. It
works once: the controller claims it permanently before the first deployment, and
the guard's ledger refuses it a second time. A repetition needs `--attempt 2`,
which gives a new digest and needs a new approval. Everything that can be seen in
advance is checked before that claim: the environment, the client's paths, the
rehearsals, the operator's key and a free place for the report. Use a new
`--evidence-dir` for each command.

A paid run needs `--max-spend-micro-usd` and `--max-provider-requests` with the
profile's exact limits, and `--rehearsal-receipts` with the directories of three
passed Railway rehearsals (`normal`, `maximum` and `interrupted`) of the same
candidate, controller, profile and target, joined by commas without blanks. The
controller signs each receipt, so an edited one is refused. The guard's ledger
also has to know all three runs. A ledger that forgot them would have forgotten
earlier paid runs as well.

GitHub answers 60 requests an hour without a credential. Set a read-only
`GITHUB_TOKEN` if a command ends with `LIVE_VALIDATION_GITHUB_METADATA_UNAVAILABLE`.

### What one run does

1. Compare the complete environment with the target file. Another service,
   volume, mount path, domain, TCP proxy, variable, trigger, start command,
   Dockerfile, restart policy, replica or deployment ends the run before anything
   changes. So does a notification rule that nobody has reviewed.
2. Deploy the controller commit to the guard, ingress and database, then the
   candidate. Railway builds the candidate from its exact public commit. Read what
   each deployment is really built and started with, also while it is built: another
   commit, Dockerfile, start command, restart policy, schedule or number of replicas,
   or any configuration file, ends the run. Compare the environment again.
3. Read the identity of every running role: controller commit, hash of the
   trusted source, deployment, candidate commit, tree, compiled output and profile.
4. Sign one authorization for exactly those instances. A role that restarts has
   another boot identifier and another credential, so the authorization is then void.
5. Drive the client. Both checkouts have to be the same before and after it. The
   entrance admits each reviewed question once and word for word. The ledger commits
   the highest possible price of every provider request before it leaves.
6. Read independent evidence, probe the limits, close the run, stop every
   deployment and read each one back.

At the guard, any violation closes the run for good, with two exceptions that are only
counted: the backend's embedding requests, which are always refused, and a call that
the provider fails or does not answer in time. Such a call keeps its reservation, and
the next question may still run. A provider reply with HTTP 401, 403, 404 or 429 would
repeat for every later call, so it does close the run, with
`LIVE_VALIDATION_PROVIDER_HTTP_<status>`. A reply that nobody can read closes it too.
What the entrance refuses never reaches the backend,
so it leaves the run open: another caller, an unlisted route, and a changed, repeated
or additional question. A guard that stops or restarts closes the run and keeps every
reservation. No role starts a second backend, repeats a generation or continues a
closed run.

### Rehearsals and verdicts

| Rehearsal | What it shows |
| --- | --- |
| `normal` | The complete conversation, durable jobs and exactly one stored answer each. Linux uses manual retrieval. Native Windows also checks a console restart during the last question. |
| `maximum` | The longest answers that each stage allows, until the guard refuses a request at a limit |
| `interrupted` | The guard is replaced during a question. The run ends, keeps its reservation and cannot be continued or replayed |
| `failures` | One provider error, one missing reply, one refusal, one answer cut at the output limit and one that the backend has to withhold. Not needed for a paid run |

A suite has `normal` only. It runs its commands on a writable copy of the candidate, and
the receipt keeps the state, the test counts and the duration of each one, but no output.

Rehearsals use synthetic replies and are refused if any provider key is present.
They say nothing about reasoning quality. All kinds, and a paid run, follow the
same rules for every question that was admitted. In the interrupted rehearsal the old
guard has to be gone 45 seconds after Railway accepted its restart, or the run ends
with `LIVE_VALIDATION_HOSTED_RESTART_FAILED`. How long Railway needs is not known yet.

| Result | Meaning |
| --- | --- |
| `PASS` | Every criterion was met. A local pass is reported as `REHEARSED` |
| `REVIEW_REQUIRED` | A paid run met every automatic criterion. A person has to read the private answers on the operator's computer. If the guide ended at the output limit and the console said so, `completeness` is `INCOMPLETE_REPORTED` |
| `PASS_WITH_REPORTED_INCOMPLETE` | The same for a run without a paid provider, in which nobody has to judge the answers |
| `FAILED` | `failedCriteria` names what was not met |
| `BLOCKED` | The run gave no result, for example because the client or the cleanup did not finish |

Some criteria say more than pass or fail:

- `completeness` never counts an incomplete, shortened or refused answer as complete.
  `cutAnswers` lists those that the console showed like any other answer, although the
  guard knows that the provider had not finished them.
- `usage-reporting` compares tokens and price with the ledger. It is `FINAL_CALL_ONLY`
  if the console reports a question's last call only, and `PRICE_NOT_REPORTED` if just
  the price is missing. An invented number is a failure.
- `failure-reporting` is `REFUSAL_NAMED_INCOMPLETE` if a refusal by the provider was
  shown as an incomplete response.
- `answer-integrity` lists in `rewrittenByBackend` each rehearsed answer that differs
  from its reviewed reply. A lost heading, table row, list item or paragraph fails.

The maximum rehearsal shows that USD 0.50 does **not** cover seven answers of the
greatest possible length. The guard then stops at question six, after 17 requests
and USD 0.38, instead of passing the limit. In the normal rehearsal the longest
answer had 112 of 1,000 possible output tokens, and the longest reasoning reply 37
of 4,096. How long real ones are is unknown before the first paid run.

### Provision the project once

Use the existing validation project. Creation instructions apply only to an
explicitly authorized first setup. Do not clone an environment or reuse a
production database, variable or domain. No step below is meant to deploy anything.
If a deployment appears all the same, stop it on Railway, and find out why before you
go on.

The infrastructure file also describes `candidate-redis`. Only profiles that need Redis use
it: `core-daemon-fern-worker` and the suites `redis`, `worker`, `recovery` and `startup`.
A project without this service stays valid. Then remove the entry `redis` from
`target.json`, and every other profile works as before. Adding the service to an existing
project is a change on Railway and needs its own approval.

1. Update the Railway CLI to 5.42.1 or later. `railway upgrade --check` names the command
   for your installation. If it came from npm, that is on Windows
   `npm.cmd install -g @railway/cli@latest`. Then create the operator directory outside
   every checkout. The command asks twice for a new passphrase:

   ```powershell
   node scripts/live-validation-hosted-cli.mjs init "$env:USERPROFILE\ArcanosValidation"
   ```

   It writes a new encrypted controller key, a target file, a pinned `package.json`
   and a copy of the infrastructure file. Run the Railway CLI only in that directory.
   Its link then cannot lead to production.
2. Before anything is created, run `railway login` and look at the notification
   rules of the workspace. A webhook of the workspace would report the new project's
   deployments to its address.

   ```powershell
   railway api 'query{me{workspaces{id name}}}'
   railway api 'query($id:String!){notificationRules(workspaceId:$id){id projectId channels{config}}}' --raw-var id=<workspace> | ForEach-Object { $_ -replace 'https?://[^"\s]+', '(address)' }
   ```

   The end of the second command hides the addresses of webhooks, which can work like
   passwords. Rules with a `projectId` belong to other projects. Note the `id` of each
   other rule. If one of them shows `(address)`, or does anything else than send e-mail
   or in-app messages, stop here.
3. Create the empty project **Arcanos Universal Validation**. Railway names its first
   environment `production`. Rename it to `isolated-validation`. If the dashboard offers
   no renaming, create an empty environment with that name, and leave `production` empty.
   Turn off PR deployments and bot PR environments, and add no webhook.
4. In the operator directory run `npm install --ignore-scripts`, `railway link`
   and, with `ARCANOS_VALIDATION_CONTROLLER_PUBLIC_KEY` set to the printed public
   key, `railway config plan`. Review the additions, then run `railway config apply`.
   The plan can announce a deployment for each new service, although the file names no
   source that could be built. Step 8 shows whether anything was deployed all the same.
5. Generate the only public address, and no TCP proxy:
   `railway domain --service validation-ingress --port 8080`.
6. Enter the identifiers, the ledger volume, the address with `https://` and the rules
   from step 2 in `target.json`. `reviewedNotificationRuleIds` stays `null` until
   somebody has looked, and is `[]` if there was no rule. The project's identifier is in
   the address of its page on Railway. This shows the others:

   ```powershell
   railway api 'query($id:String!){project(id:$id){environments{edges{node{name id serviceInstances{edges{node{serviceName serviceId}}} volumeInstances{edges{node{volumeId mountPath}}}}}}}}' --raw-var id=<project>
   ```

   Create a project token for this environment, and keep it in a password manager.
7. Run `--connect` from the committed and pushed controller checkout. It changes nothing
   while anything runs. It rejects active configuration files before binding and
   rechecks after binding. It never changes the service's configuration file path.
   It connects the reviewed database image and exactly this controller commit, without a
   branch, and tells Railway to deploy nothing. A deployment that appears all the same is
   reported. Repeat it for each new controller commit, because the inspection cannot
   show which one is connected.
8. Run `railway logout`. Then run `--inspect` until it reports
   `LIVE_VALIDATION_HOSTED_ENVIRONMENT_READY`. `everDeployed` names every service that
   was ever deployed. Before the first run it has to be empty. If it is not, these steps
   have deployed something, and the list never becomes empty again. Stop it, and look on
   Railway at its commit. If it has none, or the controller commit, you can go on. If it
   has another one, keep the project, stop owned workloads and resolve the
   discrepancy before continuing.

Not proven before the first rehearsal: that steps 4 and 7 start nothing, that a service
gets its address before it was ever deployed, that a project token may connect a
repository and read the notification rules, that Railway deploys a commit for a service
that never had a branch, and what it shows about the settings of a deployment. Without
such a branch the first rehearsal could end with
`LIVE_VALIDATION_RAILWAY_METADATA_UNAVAILABLE`. Cleanup then reports an unknown outcome
for up to two hours, because it cannot tell a refused deployment from a lost reply.

In that case, or if Railway refuses `--connect` or never applies it although `--inspect`
can read the environment, connect the sources in the dashboard: the repository for three
services, with the branch of the reviewed controller commit and never `main`, and the
image in [the target module](../scripts/live-validation-hosted-target.mjs) for the
database. Hold **Alt** while you click **Deploy**, which commits without a deployment.
Then click **Disable** for the automatic deployments of the three services. From then on,
a click on **Deploy** without **Alt** would build the latest commit of that branch. Do not
run `--connect` again after that, because it removes the branch. Resolve any
active configuration override separately on this isolated target before deployment.

A run that ends with `LIVE_VALIDATION_DEPLOYMENT_SHA_MISMATCH`,
`LIVE_VALIDATION_DEPLOYMENT_BUILD_INVALID` or
`LIVE_VALIDATION_DEPLOYMENT_METADATA_INVALID` did not accept what Railway showed for a
deployment. The same holds for a code of the next table if a new inspection finds nothing
wrong. Look at the details of that deployment on Railway before you try again.

| Code of the inspection | What to do |
| --- | --- |
| `LIVE_VALIDATION_RAILWAY_ACCESS_DENIED` | Railway refused the project token. It was mistyped, deleted or belongs to another environment |
| `LIVE_VALIDATION_RAILWAY_METADATA_UNAVAILABLE` | Railway did not answer, or only with an unexpected error. Repeat the command later |
| `LIVE_VALIDATION_INVENTORY_SOURCE_INVALID` | A service has no source, or another one. Run `--connect` |
| `LIVE_VALIDATION_AUTODEPLOY_FORBIDDEN` | Turn off PR deployments and bot environments. `--connect` removes a trigger |
| `LIVE_VALIDATION_RUNTIME_ALREADY_ACTIVE` | A deployment runs or is on its way. Stop it on Railway |
| `LIVE_VALIDATION_HOSTED_DEPLOYMENT_UNEXPECTED` | A deployment appeared during `--connect`. Stop it on Railway, and find out why |
| `LIVE_VALIDATION_HOSTED_CONFIG_FILE_ACTIVE` | Stop and resolve the active file override on the isolated services. Recheck the effective manifest before continuing |
| `LIVE_VALIDATION_INVENTORY_BUILD_INVALID` | A start command, build setting or Dockerfile path differs from the infrastructure file. If you apply that file again, Railway can deploy the changed service. Stop that deployment |
| `LIVE_VALIDATION_RUNTIME_POLICY_INVALID` | A service has a second replica, a restart policy, a schedule or a sleep setting |
| `LIVE_VALIDATION_HOSTED_WEBHOOK_FORBIDDEN` | This project has a notification rule of its own. Remove it |
| `LIVE_VALIDATION_HOSTED_WEBHOOKS_UNVERIFIED` | Settle the notification rules, as described below |

`webhooks` says how far the notification rules are settled. No rehearsal and no paid
run starts in one of the last two states:

- `NONE`: Railway showed no rule that is missing in `target.json`, and the review of
  step 2 is recorded there.
- `REVIEWED_BY_OPERATOR`: Railway does not show them to the token, and `target.json`
  has a list. The run then relies on step 2, so repeat it if a rule may have changed.
- `UNREVIEWED`: `unreviewedNotificationRuleIds` names rules that are missing in
  `target.json`. Look at them as in step 2 and add them, which changes every digest.
- `UNVERIFIED`: nobody has recorded the review of step 2.

After three passed rehearsals, the operator prepares the paid run:

1. Create a dedicated OpenAI project with its own spending limit, and enter its key
   on Railway as `ARCANOS_VALIDATION_OPENAI_API_KEY` of `provider-guard`. Do this in a
   browser on a device other than the Windows computer, and seal the variable at once.
   Never send the key through a chat, a terminal, a file or `railway run`.
2. Set `ARCANOS_VALIDATION_PAID_ALLOWANCE_MICRO_USD` to the total that all paid runs
   together may commit. Without it no paid run is admitted, and each run counts with
   its whole limit. `500000` allows exactly one run of the first profile.
3. Railway stages both changes. Hold **Alt** while you click **Deploy**, which commits
   them without a deployment. A plain click deploys the guard. It admits nothing by
   itself, but stop it before you go on.
4. Run `--inspect`. It has to say `"usableFor":"paid"`.

### Limits, costs and cleanup

Enforced: the profile's submissions, requests, spending, tokens, concurrency and
deadline, and the lifetime allowance. Every role also stops itself. The guard does so
five minutes after its run was closed, the other two five minutes after the run's
deadline, and all of them, like the database, after 60 minutes at the latest. The
restart policy is `NEVER`. Railway can still move a service to another host, which
starts a new process. That ends the run like any other restart.

Before binding the controller or deploying, the inventory check reads each
service's explicit CPU and memory limits. The guard and ingress each have a
ceiling of 1 vCPU and 512 MiB, PostgreSQL has 1 vCPU and 1 GiB, and the candidate
has 2 vCPUs and 2 GiB. The controller checks the effective deployment manifests
during startup and checks both sources again before a restart. Missing or
excessive limits block admission. They do not prevent stopping an owned
deployment or removing the controller's temporary bindings.

Estimated, and no limit, from Railway's prices of December 2026, as if each service
used everything that it may:

| | Three roles | Database | Redis, if a profile needs it | Network | Storage |
| --- | --- | --- | --- | --- | --- |
| Run of 10 minutes | USD 0.026 | USD 0.007 | about USD 0.006 | below USD 0.001 | |
| Run of 60 minutes | USD 0.153 | USD 0.042 | about USD 0.036 | below USD 0.001 | |
| Each month, also without a run | | | | | up to USD 0.15 for the ledger volume of 1 GB |

A hosted run may take at most 30 minutes. In containers with the same limits
`database` took five minutes, `maintenance` seven and `gaming-database` twelve.

Builds are free. Railway bills the workspace, which also pays for production. A
workspace spending limit would therefore affect both.

The controller signs each snapshot of `hosted-deployments.json` with its existing
operator key. Keep the original run directory for `--cleanup`. Recovery verifies the
signature, directory, target resources, PR and profile before asking for credentials.
It uses that one snapshot to close the run and stop deployments. If the journal
is missing, unsigned (including older journals), altered or copied from another
run, recovery refuses it. A partial snapshot may predate a lost request. Recovery
still stops the deployments it can prove, but reports unknown outcomes for
missing roles. Reconcile ownership against independent Railway records before
any manual cleanup. Never edit or re-sign a journal to resume it.

Cleanup stops only deployments in the run's own journal and then requires that
nothing is active. Nothing else matters to it, so it also works after the provider key
was removed. It also removes the isolated console settings from the computer. If the
controller disappeared, `--cleanup` first closes the run that it left open and reports
what that run had spent, or `"usageReadback":"unavailable"` if the guard did not answer
any more. It sends that command only if Railway confirms that the public address still
belongs to the ingress of this run. Otherwise it sends nothing, names the reason in
`closeNotSent`, and stops the deployments all the same.

If the reply to a deployment was lost, the deployment can also appear later. Cleanup
then reports that service until a newer deployment of it has ended, or until two hours
have passed. Nothing proves who started such a deployment, so remove it on Railway
yourself, or wait until the role stops itself. The guard's volume and the signed
receipts stay. Do not delete the volume: it is the permanent record that
prevents a second use of an authorization.

### Register another profile

1. Write a definition for the [registration contract](../scripts/live-validation-hosted-contract.mjs).
   It is data only. The contract rejects unknown fields, retries and limits above the
   platform's ceilings. A backend setting is one short word, which leaves no room for
   a URL, a host with a port or a connection string, and the usual kinds of keys are
   refused. A short password looks like any other word, so a reviewer has to read
   every value. A profile can ask for PostgreSQL 18, Redis 7 and one worker. It gets each
   of them isolated and disposable, and the contract refuses every other version and
   number. A worker needs the database, because it takes its jobs from there. Each submission route names the
   place of its question (`promptPath`), and each model stage its accepted reasoning
   efforts and, if it sends any, its exact sampling settings. No question may be a part
   of another one, and questions are asked one after the other.
   `synthetic.failures` is optional and adds the `failures` rehearsal.
   `rehearsalDriver` names a client that can run next to the candidate, and
   `remoteModes` says whether that client may also make the paid run.
2. Review it and add it with its digest to
   [the registry](../scripts/live-validation-hosted-profiles.mjs), to the list of
   trusted files and to both Dockerfiles. Any later edit changes the digest.
3. Add an evaluator, and a driver if the client is new, to
   [the controller's registry](../scripts/live-validation-hosted-acceptance.mjs). The
   evaluator has to judge every criterion that the definition names, or the run is
   blocked. `evidence`, `cleanup`, `unsupported` and `limitations` are for readers.
4. Rehearse it. The guard, ledger, ingress and Railway project stay as they are.

A suite needs none of this. An entry in
[the catalog](../scripts/live-validation-suites.mjs) with `hosted: true` is a hosted profile
by itself, and it can neither ask nor spend anything.

Gaming, Tutor, Booker and MCP clients have no hosted conversation. On Railway their
suites run existing tests, which say nothing about answers of a real model.

### Compared with production

Every hosted report, and a local one with the suite `startup`, compares its settings with what
the [shared deployment settings](../.railway/settings.json) and pinned Node version.
The controller parses data without evaluating candidate TypeScript. Dockerfile paths are
compared independently of builder type. The validation defaults are comparison inputs
only and never write Railway variables. It says for each setting whether
both agree (`SAME`), differ (`DIFFERENT`) or could not be compared (`NOT_VERIFIED`), with
the reason. Production itself is never read. A value that only Railway knows is therefore
`NOT_VERIFIED`, and a list without a difference is no proof of parity.

The suite `startup` is closest to production. It starts the web and the worker role with
the production command, the integrity check, `NODE_ENV=production`, the tracked
validation defaults, PostgreSQL and Redis. A hosted conversation cannot do that, because
production mode requires a public gateway address, which the contract refuses.

### Known limits of the evidence

- The backend of a conversation runs with `NODE_ENV=development`. See
  [the comparison with production](#compared-with-production).
- The commands of a suite are the candidate's own code. A suite shows how a reviewed commit
  behaves. It is no protection against a commit that was written to fake its own tests,
  and the network traffic of these commands is not observed.
- The profile sets the route deadline to 60 seconds, so a hosted pass does not
  describe the production default of 6 seconds. That default was measured
  separately on this topology without a provider, with questions that need one
  model call. A call of 3.1 seconds was delivered. A call of 3.5 seconds was
  cancelled by the backend, and the console showed `Generation failed`. No command
  in this repository repeats that measurement.
- The profile enables the asynchronous Core default and sets
  `GPT_DIRECT_EXECUTION_THRESHOLD_MS` to 250 instead of the default
  8000, so that every answer becomes a durable job that the console has to recover. With
  the default, a short answer arrives in the first reply. A hosted pass does not cover that.
- The console is the candidate's own code, and it writes its history and its network
  record itself. Transcripts are observed from outside, and the entrance, the guard
  and the database confirm jobs, answers and spending. A console that lies about
  itself could still hide a part of its behavior on the computer.
- The native Windows console reads each job result in a short helper process and calls a few Windows
  tools. Its network guard cannot see into them. `childProcesses` counts all of them,
  so it is higher than the number of reads that the entrance counted.
- If the database fails during a run, its evidence is missing and the run cannot pass.
  The console then says that recovery is paused. The container check repeats this for
  the backend. For the console it was observed in a manual run.
- The candidate's network preload stops and counts accidental traffic. It is no
  boundary against hostile code. The boundary is that the candidate holds nothing
  of value.
- The backend stores a question that ran out of time as a completed job with a
  notice. `completedWithoutAnswer` lists such jobs, and the console reports a failure.
- The private network encrypts database traffic. The stock PostgreSQL image offers
  no TLS, so the address says `sslmode=disable`.

## Existing Railway facility and runbooks

The initial supervisor/mTLS design proved substantially more complex than
necessary for pre-merge live validation. The final implementation uses a single
isolated ARCANOS validation service, Railway environment isolation, existing
ARCANOS source-acquisition controls, transient Gaming behavior, a scoped Core
acceptance path, exact-SHA deployment proof, and bounded paid model execution. The complete original-diff
classification is in [the PR 1528 audit](LIVE_VALIDATION_PR1528_AUDIT.md).

```text
Existing ARCANOS Railway project
└── live-validation
    └── ARCANOS V2 Validation
        ├── exact requested PR SHA and compiled-artifact proof
        ├── validation-only OpenAI key and authenticated test execution
        ├── real public HTTPS guide acquisition
        ├── real Trinity generation with Gaming CLEAR Presentation v1
        ├── transient-only Gaming, no player persistence
        ├── no production Postgres, Redis, credentials or traffic
        └── bounded paid calls and sanitized stage evidence
```

The project is `7faf44e5-519c-4e73-8d7a-da9f389e6187`. The target permits only
`live-validation` and the dedicated validation service. Production environment
`fb583147-6c39-4343-9267-500f357d25ab` and known production resource IDs are denied.
A production clone or inherited production shared variables fails isolation.
Creating a service or editing repository wiring must be scoped to this validation
environment; project-wide changes are outside this facility's authority.

## Provisioning and one-time secret binding

Create an empty `live-validation` environment in the existing project, then one
service named **ARCANOS V2 Validation**. Review the actual environment inventory:
no production service, Postgres, Redis, data volume, shared credentials, background
worker or application traffic may be attached. Bind a normal Railway HTTPS domain
for the authenticated validation endpoints, using a generated `*.up.railway.app`
origin. A domain is a transport route; it
does not grant test access or establish source/deployment identity.

Apply and read back the environment-scoped profile in
[`liveValidation` service options](../infra/railway/isolated-profiles.ts) with the
[Railway runtime Dockerfile](../infra/live-validation/runtime.railway.Dockerfile), dedicated
`start-live-validation-runtime.mjs` launcher, one replica, `NEVER` restart policy
and readiness health check. Disable automatic source deployments. Repository
connection alone does not prove an exact deployed revision. Confirm each setting on the corresponding deployment.
The controller reads back and requires one replica and `NEVER` restart policy
before deployment and paid admission, since provider quotas are process-local.

Railway V3 uses the public CA bundle and does not support BuildKit secret mounts.
For local cloud builds behind an injected proxy CA, use the separate
[proxy-capable runtime Dockerfile](../infra/live-validation/runtime.Dockerfile)
with its mounted `proxy_ca` secret. Both paths independently fetch the exact
public commit, produce the same build-manifest contract, remove Git history
before the final image and run against read-only source as a nonroot user.

Fill [target.example.json](../infra/live-validation/target.example.json) with the
real validation environment/service IDs, public HTTPS origin, existing Gaming
model identities and reviewed conservative per-model input/output price ceilings.
These nonsecret model/pricing values require verification; they are not inferred
from a redacted production credential or a successful request. Missing IDs or pricing
fail closed. This isolated target profile requires one approved fine-tuned
authority plus its two fixed helper models, as enforced by the
[target validator](../scripts/live-validation-target.mjs). The normal backend's
service-selected authority and reasoning options are documented in
[Configuration](CONFIGURATION.md#trinity-and-clear-model-lanes). Treat results
from the isolated profile as evidence for the tested model configuration only.

Bind these service-specific variables outside Git:

| Variable | Purpose |
| --- | --- |
| `ARCANOS_LIVE_VALIDATION_TARGET_JSON` | Validated target, identity, model and limit configuration. |
| `ARCANOS_LIVE_PREVIEW_OPENAI_API_KEY` | Dedicated validation OpenAI credential; one-time secure UI/CLI binding. |
| `ARCANOS_LIVE_VALIDATION_TEST_TOKEN` | Deployment-bound validation bearer generated/bound by the controller outside Git. |
| `NODE_ENV`, `TZ`, `PORT` | Normal launcher settings; production mode, UTC and Railway listener port. |

Railway supplies project, environment, service, deployment and commit metadata;
startup compares these with the target and image manifest. Use only the launcher's
closed variable allowlist. Do not attach `DATABASE_URL`, Redis, production OpenAI,
Notion, OAuth, worker, memory or player-progress credentials. The controller creates the test bearer automatically for the exact deployment;
no additional manual bearer binding is required. The bearer provides test
execution permission only. It is not accepted by production OAuth
or a Gaming storage route.

Connected OAuth may show the name of a production OpenAI variable while
withholding its value. That is normal secret redaction, not an application
failure or a reason to copy production values. If connected tooling cannot bind
the dedicated credential securely, the remaining credential action is exactly:

**Bind the validation OpenAI key to the live-validation service.**

The binding remains on the reusable service across exact-SHA deployments, so
future PR tests do not require rebinding. Never paste a secret into workflow
inputs, chat, a command argument, Git, logs or artifacts. This facility does not
recreate or copy production secrets, modify OAuth, or change installed plugins.

For GitHub Actions, create a **Project Token** from ARCANOS Railway project
**Settings → Tokens** and select only `live-validation`. In the GitHub repository's
`live-pr-acceptance` environment, restrict deployment to the default branch and
enter the token directly as the `RAILWAY_LIVE_VALIDATION_TOKEN` environment
secret. Add the reviewed non-secret target separately as the
`LIVE_VALIDATION_TARGET_JSON` environment variable. The controller checks the
token's project and environment against that target before binding its own
short-lived test bearer.

## Exact-SHA deployment and admission

The [manual workflow](../.github/workflows/live-pr-acceptance.yml) and
[controller](../scripts/live-validation-controller.mjs) resolve the PR's current
head or accept an exact requested SHA. A PR run must remain bound to its reviewed
head; moved or ambiguous heads fail before paid acceptance. Branch names never
serve as deployment identity. The workflow performs these steps:

1. Resolve and verify the requested PR head, then check out exactly that SHA.
2. Run credential-free source, containment, build and static validation gates.
3. Build the validation image at the exact SHA and bind source/tree identity to
   the compiled-content manifest under `/opt/validation/build.json`.
4. Verify the image's source SHA and compiled digest. Final image layers contain
   no Git history; source fetches use depth one and no tags.
5. Check the isolated Railway target and deploy only the dedicated validation
   service with the exact commit SHA.
6. Read back actual deployment ownership/status and source commit metadata.
7. Query `/ready` through normal Railway HTTPS and compare its exact deployed
   SHA and startup-verified `buildManifest` with the independently attested
   candidate `treeSha` and `compiledSha256`, including the manifest's own hash.
8. Recheck the PR head and only then admit the bounded paid run.

The hosted source archive retains the exact commit except for release ZIPs,
which are excluded from Railway deployments. The independent archive SHA256
hashes and the full Git tree and compiled-content digests still apply.

Runtime environment strings or an HTTP SHA echo alone are insufficient: observed
Railway deployment identity and image/build proof must agree. The candidate must
contain this harness. Older branches without it need a reviewed rebase or
cherry-pick, which changes the SHA under test. A trusted overlay for arbitrary
historical commits is deferred.

Authentication protects `/ready`, `/runs`, `/acceptance`, `/usage` and `/stop`;
`/healthz` is the unauthenticated health probe. `/ready` provides readiness
identity without enabling provider calls. The controller carries the validation test bearer
through protected configuration, never printed commands or evidence. Run
admission binds the exact source/deployment and limits. There is one run per
deployment process. The controller executes the reviewed positive/negative
profiles, records sanitized evidence and attempts to stop only the deployment
whose exact owned ID it created. It retains the environment, service definition
and bound validation credential for future runs.

The manual workflow is dispatchable once its definition exists on the default
branch. Initial pre-merge operation must use the reviewed CLI orchestration,
rather than claiming that a feature-branch workflow has already run. Always use
the tested controller arguments and protected operator files;
there is no automatic paid retry or fallback admission.

## Initial pre-merge CLI operation

Use a clean reviewed controller checkout. Keep the target, artifact attestation,
archives and evidence outside that checkout, in operator directories with mode
`0700` and JSON files with mode `0600`. Supply `GITHUB_TOKEN` and
`RAILWAY_LIVE_VALIDATION_TOKEN` through the operator's credential mechanism;
the Railway token must be scoped to the validation project/environment. No
OpenAI key, signer or TLS private key is passed to the controller.

After credential-free checks at the exact candidate SHA, create `source.tar`
with `git archive --format=tar <exact-SHA>` and `build.tar` containing `dist`,
`packages/protocol/dist`, `packages/cli/dist`, `packages/arcanos-runtime/dist`,
`packages/arcanos-openai/dist` and `workers/dist`. Bind their actual SHA256 hashes
in `bootstrap-attestation.json` using these exact fields:

| Field | Required value |
| --- | --- |
| `version` | `arcanos-live-validation-operator-bootstrap/v1`. |
| `repository` | `pbjustin/Arcanos`. |
| `sourceCommit`, `prNumber`, `profile` | Exact candidate SHA, PR number and the reviewed suite name. |
| `trustedControllerSha` | Exact clean reviewed controller checkout SHA. |
| `treeSha` | Actual 40-hex candidate tree identity from `git rev-parse HEAD^{tree}`. |
| `compiledSha256` | Actual 64-hex compiled-directory digest from `validationDirectoryHash('dist')` in the reviewed `scripts/live-validation-bootstrap.mjs`. |
| `files` | Object containing only `source.tar` and `build.tar` mapped to actual 64-hex SHA256 digests. |
| `offlineGateRecords` | Exactly one actual successful record for every gate listed below. |

The schematic JSON shape is below. Replace every placeholder with verified
identity or the actual digest of retained evidence before use:

```json
{
  "version": "arcanos-live-validation-operator-bootstrap/v1",
  "repository": "pbjustin/Arcanos",
  "sourceCommit": "<exact-candidate-40-hex-SHA>",
  "prNumber": 1528,
  "profile": "gaming-guide",
  "trustedControllerSha": "<clean-reviewed-controller-40-hex-SHA>",
  "treeSha": "<actual-candidate-40-hex-tree-SHA>",
  "compiledSha256": "<actual-compiled-directory-64-hex-SHA256>",
  "files": {
    "source.tar": "<actual-source-archive-64-hex-SHA256>",
    "build.tar": "<actual-build-archive-64-hex-SHA256>"
  },
  "offlineGateRecords": [
    { "gate": "type-check", "status": "PASS", "commitSha": "<candidate-SHA>", "evidenceSha256": "<actual-type-check-evidence-digest>" },
    { "gate": "lint", "status": "PASS", "commitSha": "<candidate-SHA>", "evidenceSha256": "<actual-lint-evidence-digest>" },
    { "gate": "build", "status": "PASS", "commitSha": "<candidate-SHA>", "evidenceSha256": "<actual-build-evidence-digest>" },
    { "gate": "railway", "status": "PASS", "commitSha": "<candidate-SHA>", "evidenceSha256": "<actual-railway-evidence-digest>" },
    { "gate": "workflow", "status": "PASS", "commitSha": "<candidate-SHA>", "evidenceSha256": "<actual-workflow-evidence-digest>" },
    { "gate": "secret-scan", "status": "PASS", "commitSha": "<candidate-SHA>", "evidenceSha256": "<actual-scoped-scan-evidence-digest>" },
    { "gate": "service-auth", "status": "PASS", "commitSha": "<candidate-SHA>", "evidenceSha256": "<actual-auth-evidence-digest>" },
    { "gate": "egress", "status": "PASS", "commitSha": "<candidate-SHA>", "evidenceSha256": "<actual-containment-evidence-digest>" },
    { "gate": "exact-sha", "status": "PASS", "commitSha": "<candidate-SHA>", "evidenceSha256": "<actual-image-proof-evidence-digest>" },
    { "gate": "gaming", "status": "PASS", "commitSha": "<candidate-SHA>", "evidenceSha256": "<actual-gaming-evidence-digest>" }
  ]
}
```

The ten gate IDs are `type-check`, `lint`, `build`, `railway`, `workflow`,
`secret-scan`, `service-auth`, `egress`, `exact-sha` and `gaming`. Each record has
only `gate`, `status: "PASS"`, the same candidate `commitSha`, and a nonzero actual
`evidenceSha256`. Keep the evidence being hashed; a fabricated PASS/digest is
not proof. The secret-scan record covers candidate additions and built output,
with separate safe historical triage; historical findings are not relabeled
as a clean full-history scan. The controller hashes archives as opaque bytes
and does not execute candidate code. Both bootstrap and hosted workflow
attestations bind the independent tree/compiled digests. Runtime startup
recomputes the compiled digest; readiness supplies the full manifest and its
hash, and the controller rejects a mismatch against those attested values.

The following preflight is offline and performs no paid call or deployment.
Set `LIVE_VALIDATION_REVIEWED_SHA` to the actual reviewed 40-hex head and
`LIVE_VALIDATION_ARTIFACT_DIRECTORY` to the protected archives directory:

```bash
node scripts/live-validation-controller.mjs --operator-bootstrap \
  --target-file /operator/live-validation/target.json \
  --artifact-attestation-file /operator/live-validation/bootstrap-attestation.json \
  --pr-number 1528 --commit-sha "$LIVE_VALIDATION_REVIEWED_SHA" \
  --profile gaming-guide \
  --max-spend-micro-usd 2000000 --max-provider-requests 32 \
  --max-workflows 2 --duration-ms 600000 \
  --evidence-dir /operator/live-validation/evidence
```

Only when the isolated environment, dedicated key and exact-SHA gates are ready,
the same authorized invocation gains `--execute --allow-paid-provider`. Both flags
are required together. Execution verifies the actual GitHub caller's maintainer
permission and successful exact-head `All Checks Complete`/`docs:check` checks;
draft PR status is allowed. The bootstrap route is forbidden inside Actions and
never serves as a fallback from failed workflow provenance.

Live selection may supply `--pr-number` alone to resolve its current head, or
`--commit-sha` alone to resolve its unique open same-repository PR. Ambiguous or
moved heads are rejected. Offline preflight requires both already resolved
values because it makes no GitHub request; the attestation must match them.
After the workflow exists on `main`, manual dispatch likewise accepts PR number
or exact SHA and defaults `paid_authorized` to false.

Cleanup uses the same protected target/evidence and resolved identities:

```bash
node scripts/live-validation-controller.mjs cleanup \
  --target-file /operator/live-validation/target.json \
  --pr-number 1528 --commit-sha "$LIVE_VALIDATION_REVIEWED_SHA" \
  --profile gaming-guide \
  --max-spend-micro-usd 2000000 --max-provider-requests 32 \
  --max-workflows 2 --duration-ms 600000 \
  --evidence-dir /operator/live-validation/evidence
```

It verifies ownership and source identity for the exact deployment recorded as
created by this run, cancels queued/building deployments, and stops running
deployments. Cleanup waits for bounded termination readback. Inventory drift
still blocks a clean verdict, but does not prevent cleanup of the independently
verified owned deployment. It retains the service/environment and provider
binding. Preserve protected state until cleanup succeeds; never publish
`controller-state.private.json`.

The controller records deployment-attempt intent before sending the Railway
request. If that request loses its response, cleanup remains blocked even when
an inventory snapshot is empty: a delayed deployment may still appear. Cleanup
never adopts or stops a deployment whose ID was not returned to this run. A
clean verdict requires authoritative inventory with no active deployments and,
for a known owned deployment, verified terminal status.

## Paid-call limits

| Limit | Default hard maximum |
| --- | --- |
| Conservative reserved provider spend | USD 2.00 (`2_000_000` micro-USD). |
| Provider requests | 32, including charged metadata operations. |
| Workflows | 2: one positive, one negative. |
| Concurrent provider requests | 1. |
| Output tokens per provider request | 4,096, including Trinity reasoning. |
| Total test duration | 600,000 ms / 10 minutes. |
| Automatic retries | 0. |

Targets may tighten these limits. The hosted workflow validates the protected
target and uses its four numeric limits for preflight, execution and cleanup.
Operator invocations must also pass the exact target limits, replacing the
default example values above when the reviewed target is stricter.
Provider admission reserves conservative input
and output token costs before each operation at the reviewed model price ceilings,
including every Trinity generation stage. The USD 2 cap applies to those reservations;
understated ceilings cannot prove actual billed spend. Unknown model prices,
invalid usage, timeout, exhaustion or concurrency
violations fail closed. Failed or uncertain operations do not refund reservations.
No direct-answer regeneration or integrity-repair loop bypasses the quota.
Source admission and response integrity checks remain required throughout the run.

The dedicated launcher sets `TRINITY_REASONING_MAX_OUTPUT_TOKENS` to the same
4,096-token provider ceiling before loading the active pipeline. This keeps
the normal reasoning stage within the validation guard without changing the
production default or increasing the paid limit.

The provider path permits the reviewed textual Responses operations and model
metadata at fixed OpenAI endpoints, with storage/streaming/tools disabled,
no endpoint override, no redirects and no retries. The aggregate deadline also
bounds source and model work. The presentation profile admits generation and
model lookup requests. It rejects answer-audit requests before reserving spend.

The acceptance summary may include `actualUsage.modelValidation` when the
authenticated runtime reports model lookup stages. The array preserves the
stage (`metadata`), outcome (`completed` or `failed`), elapsed milliseconds,
whether a request was reserved, and an allowlisted error code on failure. It
omits model IDs, URLs, headers, response bodies and exception text. A rejected
lookup with `reserved: false` consumes no request. Reserved lookups count in
`metadataRequests` even when the upstream result cannot be validated. An older
runtime without stage evidence still produces the existing counters.

Historical v1 Gaming observations retain the final answer audit's allowlisted reason
when its assessment is unavailable and the effective timeout when computed.
Read those optional fields on `observation.audit` together with
`observation.stages.answer_audit` and `observation.auditStartBudget` for the
outcome, elapsed time, and remaining pipeline and request allowances.
`actualUsage.answerAuditProvider`, when present, reports the reserved audit
request's bounded transport outcome, elapsed time, and allowlisted error code.
A completed transport request can still yield an incomplete or malformed
assessment. Read `observation.audit.providerDiagnostic` for the audit result
class and available provider status, finish reason, incomplete reason, and
content classification. Refusals, tool output, commentary-only output and
nonterminal message statuses are identified by closed values. The projections
exclude model IDs, raw errors, prompts, source passages, answer text and
credentials. Older receipts may omit these fields.

When a completed audit rejects an answer, `observation.audit.findingCodes`
lists distinct allowlisted blocking codes and `blockingFindingCount` counts
the recorded blocking findings before deduplication. When available, `findingCounts`
records the number of findings under each label. The `UNCLASSIFIED_AUDIT_FINDING`
total includes explicit uses of that label by the audit and unrecognized codes
mapped to it. When available, `unmappedFindingCount` gives the mapped subset. A
value of zero means every finding in that bucket used the label explicitly.
Older receipts may omit these counts. These fields carry no finding text,
evidence IDs or claim text. A completed provider request or audit stage can
still end in rejection. The historical policy required a completed audit with
an accept decision bound to the delivered answer.

The JavaScript SDK rounds its timeout header down to whole seconds. The guard
keeps the SDK's exact abort signal and uses the rounded value only to bound its
own timer, subject to the earlier request and run deadlines. Cancellation before
a known deadline does not establish a timeout.

For a failed lookup, `LIVE_VALIDATION_METADATA_UNAUTHORIZED` represents HTTP
401 and `LIVE_VALIDATION_METADATA_FORBIDDEN` represents HTTP 403.
`LIVE_VALIDATION_METADATA_NOT_FOUND` represents HTTP 404 for the configured
provider and credential scope. `LIVE_VALIDATION_METADATA_RATE_LIMITED`
represents HTTP 429, which can reflect a rate or quota restriction.
Older receipts can contain `LIVE_VALIDATION_METADATA_ACCESS_DENIED` for
either 401 or 403. `LIVE_VALIDATION_METADATA_TRANSPORT_FAILED` identifies a
transport error. Existing timeout, cancellation, budget and response validation
codes retain their meanings. This evidence identifies the failed stage even
when the Gaming response reports `GENERATION_UNAVAILABLE`.
Trinity reuses a successful model lookup for the same SDK client and model
within the existing cache lifetime. An expired budget or cancelled request
still stops intake before a cached result can be used.

After a credential correction, a separately authorized metadata-only check can
verify that the credential can retrieve metadata for the configured model.
Full acceptance requires a new authorized run identity and the existing
exact-commit admission gates. The positive Gaming profile must acquire the
supplied public guide, independently verify its game identity, pass CLEAR policy v9
source validation, and select passages that cover the question. Trinity intake,
reasoning and final generation must succeed with Gaming CLEAR Presentation v1
applied inside the existing generation attempt. Delivery requires a complete
bound response and structurally resolved citations. The wrong-game profile
must reject source validation before any generation call. Preserve a failed
run's receipt and one-shot state when a gate stops acceptance.

For a separately authorized run, use a fresh ID, the exact reviewed commit,
the existing dedicated credential, the USD 2 cap, zero retries and verified
cleanup. Check the private delivered answer for understandable instructions,
the requested prerequisites and ordered first steps, appropriate qualifications,
and citations. Record readability and request alignment as operator observations
without publishing the response. The profile hash binds the original question and
candidates. The automated evidence confirms policy application, completion, source
admission, answer integrity and citation structure. A separate semantic or
quality verdict is outside this profile.

The hosted workflow takes its controller and profiles from the trusted default
branch. The candidate must bundle the identical profile declared by the trusted
controller. A candidate with only the Elite Dangerous suite cannot run the GTA IV
suite. The runtime verifies the suite hash at admission and then checks each
case's exact input. Both execution paths retain the exact-commit and credential
gates.

Quota state is local to the one run in one deployment process. The service has
one replica and no automatic restart. A manual restart/redeployment can create
new process state; it is not authorization to repeat an exhausted run. Controller
run identity and deployment ownership prevent ordinary duplicate acceptance.
Durable accounting across process replacement is deferred. This is a reviewed
application facility, not an adversarial security broker isolating a provider
key from arbitrary candidate code. Use a dedicated validation provider project
with an account-side budget and reconcile billing. Conservative reservations
bound admission; they do not independently prove exact upstream billing or a
refund after cancellation. Railway build/hosting charges are separate.

## Core context preservation for PR #1610

The operator bootstrap accepts `--profile core-context-preservation` only with
`--pr-number 1610`, the explicit reviewed head SHA, and exactly five workflows.
Use the same attestation, exact-head checks, scoped Railway token, dedicated
provider credential, and cleanup procedure described above. The protected target
must explicitly set `"profile": "core-context-preservation"` and
`"maxWorkflows": 5`. Pass the exact target limits to the controller and cap
`--max-spend-micro-usd` at `2000000`. The existing hosted Gaming workflow keeps
its two-case target contract. The Core operator attestation also requires a
`core` gate record from the exact candidate’s deterministic Core checks.

The controller checks conservative headroom for all five cases before deployment
and verifies that the runtime reports the same budget and reviewed target hash.
The checked-in
[Core profiles](../examples/live-validation/core-context-preservation-profiles.json)
run once in order. Each explained case must complete exactly four generation
requests in order: intake, reasoning, CLEAR, and final. Each may also perform one
intake-model metadata lookup before generation. The direct case must complete
exactly one generation request and has no metadata lookup. These fixed fixtures
take the simple Core path in the offline provider-boundary tests. A missing
stage fails the case, and the guard rejects any extra generation attempt,
including reflection or escalation, before provider dispatch.

The guard admits each request only for its assigned model. It reserves at most
14,000 input and 4,096 output tokens per request, and at most USD 2 for the suite
at the approved price ceilings. Failed or uncertain requests retain their
reservations. Admission, authorization, provider, model or stage integrity,
privacy and budget failures stop the run. A completed case with verified model
and usage evidence may fail only its answer criteria. The runner records the
failure, proceeds to the next ordered case without retrying, and marks the
suite failed.

The cases cover the reported authority incident, named numerical comparisons,
genuinely missing information, reported operational facts, and a direct everyday
question. Receipts record the committed source and deployment, case checks, model
identities, token usage, estimated spend and latency. Core receipts expose
allowlisted per-check booleans and failure codes, including for rejected cases.
Standard runs withhold rejected answers and provider bodies. The stateless
adapter runs the actual Core writing path with no database or worker, so durable
job IDs are recorded as unavailable. Accepted answers remain in the protected
evidence directory for semantic review.

### Private failure capture for the original five cases

To prepare an explicitly authorized investigation, set
`"captureCoreFailures": true` in the protected `core-context-preservation`
target and add `--capture-core-failures` to the exact-head PR #1610 operator
bootstrap command and any follow-up cleanup command. Run the offline preflight
with this flag before any separately authorized execution. The CLI and the
authenticated run admission must both agree with the deployed target. The
fixture order, provider calls, budgets and normal acceptance verdicts stay the
same. This Core flag is unavailable for Gaming, the paired diagnostic and
public MCP. Gaming has a separate [isolated coverage diagnostic](#private-gaming-coverage-diagnostic).

An opted-in semantic rejection writes `<case-id>.failure.private.json` under
the operator's protected evidence directory. The artifact binds the exact PR
head, run and deployment identity and includes the available raw authority,
translated, honesty-filtered, enforced and evaluated answer checkpoints. Each
checkpoint carries a hash, length, and the closed fixture-check booleans.
Only the evaluated return value can include wording, after enforcement and
privacy checks, up to 4,096 characters. An echoed request or privileged material
cannot be retained as wording, and a checkpoint that fails the privacy filter
is omitted. The runner retains no failure artifact for a guard rejection.
The guard still stops the run. The controller verifies the same complete
per-case provider accounting before each artifact is written.

The capture excludes input, framing, analysis, provider bodies, and rejected
error text. The ordinary receipt carries only the private artifact digest.
Keep the artifact with the operator only in the existing protected directory
(`0700` directory and `0600` files), outside the checkout. Remove it as soon as
the diagnosis is documented and within 24 hours of execution. Do not upload it
to GitHub or include its text in the PR receipt.

#### Restoring isolated Core bindings

Controller cleanup closes the run and stops the owned deployment. The target
and test bearer bindings remain set on the isolated service. Before deploying,
the authorized operator must capture the prior
`ARCANOS_LIVE_VALIDATION_TARGET_JSON` and `ARCANOS_LIVE_VALIDATION_TEST_TOKEN`
bindings in protected process memory. Stop before mutation if either prior
value is unavailable.

After cleanup confirms the exact owned deployment is stopped and the service
has no active deployment, check that both current bindings belong to this run.
Restore both baseline values on the same isolated service with
`skipDeploys: true`, then verify both values and that the service remains idle.
If a binding has changed outside this run, stop and report the drift. Keep the
bearer values out of logs and evidence.

### Paired Core diagnosis

The optional `core-context-diagnostic` operator profile is bound to PR #1610
and the checked-in [paired fixtures](../examples/live-validation/core-context-diagnostic-profiles.json).
Both cases use the same synthetic request and factual criteria. The first
is direct and the second explained. Select this profile explicitly in the
protected Railway target and the exact-head operator invocation. Set
`maxWorkflows` to 2 and `maxRequests` to 6. Obtain separate authorization
for paid execution and stage-evidence collection before using this profile.

The existing runner reserves five generation requests and at most one
metadata lookup for the pair. It admits the assigned authority in both
modes and closes the workflow on unexpected calls or mismatched provenance.
Inspect both case results and the protected stage evidence after teardown.
Run the original five-case suite in a fresh isolated deployment only if both
diagnostic cases pass, the actual provider inputs retain the original request,
and the spending authorization covers that suite.

The diagnostic profile keeps the adapter stateless and leaves provider
request storage disabled. The authenticated acceptance exchange carries
hashes, lengths, original-request presence, CLEAR outcome, and closed
fixture-check booleans. For independent review of wording, the private
diagnostic artifact also holds the privacy-checked evaluated answer when it
is 4,096 characters or less. Earlier stages are represented by checks and
digests. These observations distinguish the actual SDK
request from the framing, reasoning draft, authority answer, translation,
honesty filtering, final enforcement, and delivered answer. The runner
writes these observations separately into the protected local evidence
directory and includes only their hash in the ordinary receipt. It retains
no provider prompt, private session data, or reasoning trace text.
The paired diagnostic is unavailable to standard five-case runs and public
MCP.

Keep diagnostic artifacts with the operator only, under the existing
`0700` directory and `0600` file rules. Delete them once the diagnosis is
documented and no later than 24 hours after execution. The sanitized receipt
can be retained with the PR evidence. Controller teardown verifies that the
exact owned deployment is stopped. Complete the separate
[operator binding restoration](#restoring-isolated-core-bindings) before
leaving the isolated service available for another authorized run.

## Replacement Core authority for PR #1616

The `core-replacement-authority` profile uses the existing isolated
`live-validation` Railway runtime and premerge operator controller. It is
bound to PR #1616 and the reviewed exact head. The paired direct and explained
cases reuse the digest-pinned [Core context fixtures](../examples/live-validation/core-context-diagnostic-profiles.json).
The direct case uses replacement Authority once. The explained case uses Luna
intake, Sol structured reasoning, Luna CLEAR, and Sol final Authority in that
order. An intake model lookup can occur once before explained generation.
The profile enforces five generation calls, a six-request ceiling, a
600,000 ms paid window, 240,000 µUSD maximum reserved spend, zero retries,
and disabled provider storage.

On this profile, the isolated runtime configures `gpt-6.1-sol` for final and
recovery with `arcanos-behavior/v1`. The transport verifies the configured model,
request stage, and required behavioral instructions before dispatch. The
receipts distinguish configured aliases from observed allowed snapshots.
The ordinary Core #1610 and Gaming profiles retain their existing assignments
and entry points. Select this replacement profile only through operator
bootstrap. The hosted GitHub workflow keeps its Gaming inputs.

### Prepare the exact offline proof

1. Resolve the PR head and review both the exact candidate and the clean
   controller revision. Run the provider-free Core and controller assertions
   and the existing applicable validation gates. Prepare the exact
   [operator bootstrap attestation](#initial-pre-merge-cli-operation) with the
   candidate's source archive, build archive, Git tree, compiled digest, and
   real passing gate records. For this profile, set `prNumber` to `1616` and
   `profile` to `core-replacement-authority`, and include the additional
   `core` gate record. Keep the immutable attestation and archives in the
   protected operator directory.
2. Verify the isolated environment and service identity, idle deployment
   inventory, scoped Railway project token, and dedicated provider binding
   without putting credentials into archives or receipts. Save the prior
   target JSON and test bearer in protected operator memory before changing
   either binding. The controller checks for an active deployment again
   before creating this run's bearer or deployment.
3. Use the protected isolated target file with the new profile, `writes` set
   to `false`, and exactly the two provider records and fixed limits shown
   below. The rates are admission inputs in µUSD per token. Confirm that the
   dedicated validation project uses nonregional Standard billing and the
   default cache-write lifetime before paid preflight.

```json
{
  "profile": "core-replacement-authority",
  "limits": {
    "maxSpendMicroUsd": 240000,
    "maxRequests": 6,
    "maxWorkflows": 2,
    "durationMs": 600000
  },
  "models": [
    { "id": "gpt-6-luna", "inputMicroUsdPerToken": 0.125, "outputMicroUsdPerToken": 0.5 },
    { "id": "gpt-6.1-sol", "inputMicroUsdPerToken": 2.5, "outputMicroUsdPerToken": 10 }
  ],
  "writes": false
}
```

Keep the existing target identity fields required by
[`arcanos-live-validation-target/v2`](../scripts/live-validation-target.mjs).
At the existing 14,000 input and 4,096 output token reservation per generation
request, two Luna and three Sol requests reserve at most 235,476 µUSD. One
allowed model lookup has zero token reservation and counts against the request cap.

Set `LIVE_VALIDATION_ARTIFACT_DIRECTORY` to the protected archives directory and
`LIVE_VALIDATION_REVIEWED_SHA` to the 40-character reviewed PR head. The following
invocation is local and provider-free. Use absolute operator paths on a
filesystem that enforces the existing `0700` directory and `0600` file modes.

```bash
node scripts/live-validation-controller.mjs --operator-bootstrap \
  --target-file /operator/live-validation/target.json \
  --artifact-attestation-file /operator/live-validation/bootstrap-attestation.json \
  --pr-number 1616 --commit-sha "$LIVE_VALIDATION_REVIEWED_SHA" \
  --profile core-replacement-authority \
  --max-spend-micro-usd 240000 --max-provider-requests 6 \
  --max-workflows 2 --duration-ms 600000 \
  --evidence-dir /operator/live-validation/evidence
```

### Run once and restore

After separate authorization of this exact head, paired inputs, target,
budget, and cleanup, bind the reviewed target JSON to the isolated idle service
with `skipDeploys: true`. The operator controller rechecks the exact head,
required GitHub checks and maintained service isolation, then binds a new run
bearer and deploys the exact commit. Execute the same command with both
`--execute` and `--allow-paid-provider`. Keep the existing isolated service in an exclusive operator window and use
one protected evidence directory for the authorized run. The directory and
runtime process each reject a repeated claim. Stop on identity, admission or
provider guard failures.
Provider failures retain their reservations. Treat the recorded outcome as
the evidence for the attempted run.

Acceptance requires both cases to preserve the original request at the
applicable SDK wire checkpoints and pass the fixture criteria at raw
Authority, post-enforcement, and the evaluated return value. Explained
acceptance also requires an observed, non-escalated CLEAR score at or above
the fresh-process 3.4 threshold. Otherwise the case fails acceptance even
when its evaluated answer alone passes. Check-only private diagnostics hold
hashes, lengths, and named booleans. The ordinary receipt carries the bounded
status and private diagnostic digest. The profile retains no request,
response, prompt, or reasoning text. The evaluated checkpoint is the
stateless Core adapter return value. Durable job and private MCP delivery
require separate evidence.

Controller teardown closes the admitted run, stops or cancels its owned
deployment, and verifies the isolated service is idle. If teardown needs
follow-up, use the same evidence directory, target, head, profile, and caps.
The cleanup entry point is provider-free and validates the original protected
run state.

```bash
node scripts/live-validation-controller.mjs cleanup \
  --target-file /operator/live-validation/target.json \
  --pr-number 1616 --commit-sha "$LIVE_VALIDATION_REVIEWED_SHA" \
  --profile core-replacement-authority \
  --max-spend-micro-usd 240000 --max-provider-requests 6 \
  --max-workflows 2 --duration-ms 600000 \
  --evidence-dir /operator/live-validation/evidence
```

Once ownership and idle status are confirmed, restore the prior target and
test bearer using [the existing compare-and-restore procedure](#restoring-isolated-core-bindings).
Leave the persistent isolated service idle and retain the sanitized
acceptance and cleanup receipts. Keep the checkpoint diagnostics in the
protected operator directory and remove them after review within 24 hours.

## Windows daemon profile for PR #1618

`daemon-windows` uses the existing isolated controller, authenticated
`/runs` and `/acceptance` endpoints, and guarded provider transport. The
[reviewed fixture](../examples/live-validation/daemon-windows-profiles.json)
contains one direct answer and one explained answer. The controller starts a
loopback relay for the native Windows CLI. The relay returns the first answer
directly and admits the second case once as HTTP 202. It verifies that the
second request carries the first prompt and its delivered answer. The CLI
then reads the original job with its capability, displays the completed
answer, records one recovered turn, and clears the pending entry.

Only reviewed fixture inputs cross into the isolated backend. The relay's
registry, heartbeat, and job state are local fixtures. The backend runs the
existing stateless Core adapter with the validation profile's Sol authority
and its fixed stage order. Conversation history is checked at the CLI boundary.
This profile supplies evidence for native Windows and the isolated validation
runtime. Production dispatcher, durable worker, and restart recovery require
their own acceptance.

The profile fixes the run at **2,000,000 microUSD**, **zero generation
retries**, two cases, and six provider transport reservations. Five are
generation stages. One Luna metadata lookup is allowed before explained
generation. The same run has one concurrent provider request, at most 14,000
input and 4,096 output tokens reserved per request, and an expiry of 600,000 ms.
At the pinned Standard short-context prices, including conservative cache
write rates, the maximum reservation for all stages is **343,976 microUSD**.
The provider guard reserves each dispatch before sending it, retains consumed
reservations, and closes on failure. The relay claims each case once and
never starts work from a result read. Only redacted counts and checks are
retained in the controller summary.

Run the provider-free lane on Windows with the pinned Node version and an
installed Windows Python environment that includes the daemon's dependencies.

```powershell
$env:ARCANOS_VALIDATION_WINDOWS_PYTHON = (Resolve-Path daemon-python/.venv/Scripts/python.exe).Path
node --test scripts/live-validation-daemon.test.mjs scripts/live-validation-daemon-relay.test.mjs
```

The test uses the existing validation runtime and spend guard with a local
synthetic provider transport. The native test is skipped if the interpreter
variable is absent. The driver uses a disposable Windows profile and receives
only short-lived relay credentials through stdin. For local two-turn runs,
the runner creates the profile under run-owned scratch and removes it after the
driver exits, including on cancellation.

An eventual separately approved paid operation uses the
[exact-head operator bootstrap](#initial-pre-merge-cli-operation) for PR 1618.
The operator artifact requires both the `core` and `daemon` provider-free
gate records. Use the `daemon-windows` profile, the pinned
`LIVE_VALIDATION_DAEMON_MODELS` from the
[validation policy](../scripts/live-validation-core-policy.mjs), and limits
of 2,000,000 microUSD, 6 requests, 2 cases, and 600,000 ms. Keep the trusted
controller on a POSIX filesystem for its protected evidence and artifacts.
On a Windows PC, run the controller in WSL from a clean exact-head checkout
on a Windows-mounted drive and supply the absolute mounted path to the
native interpreter with `--windows-python`. Windows localhost forwarding
must reach the controller's loopback listener. The hosted run retains the
existing deployment identity, paid authorization, and teardown gates.

### Local Windows restart and long delivery

The local-only `daemon-windows-resilience` profile sends one reviewed
photography prompt through the existing direct Core adapter. The loopback relay
returns HTTP 202. The native driver terminates the first console after observing
the protected pending record and launches the same isolated profile to retrieve
the original job. Railway target selection rejects this profile.
[Authoritative approved answers](ARCHITECTURE.md#authoritative-approved-answers)

The adapter evaluates the approved answer for these required explanations:

- Aperture controls incoming light and affects depth of field.
- Shutter speed determines exposure duration and how motion is rendered.
- ISO changes rendered brightness and has noise trade-offs.
- The settings interact, allowing one setting to offset another for brightness.
- Creative choices balance motion, depth of field, brightness, and noise.

The fixture retains the existing length and five-section requirements. Its last
line must be the literal `ARCANOS-DAEMON-END-MARKER-1618`. The marker is a
completeness check. It passes through the shared honesty policy like ordinary
answer text. The evaluator records criteria at candidate and approved
checkpoints to detect missing explanations and known factual contradictions.
The shutter-motion check accepts descriptions of frozen motion, sharp moving
subjects, and motion blur tied to shutter timing. It also checks adjacent
exposure-time comparisons of the same moving subject, including rotating
subjects that become a blur at longer times. The balancing check requires two
concrete adjustments linked to the same exposure or brightness goal.
The aperture check recognizes causal explanations and depth-of-field
examples tied to the same aperture setting. Fractions and decimal shutter
times supply the direction of a shutter adjustment. A compensation example
can carry over to a connected sentence when the preceding change and the
remedy concern the same exposure. Stated stop changes must agree with the
numeric settings. Changes in candidate prose can be legitimate before approval.

The relay delivers eligible backend-approved content even if the independent
fixture quality check fails. A backend rejection remains a terminal failed job.
The isolated long-answer fixture and relay share a 16,384-byte UTF-8 limit.
An answer above that limit fails before approval for delivery. Exact UTF-8
fingerprints test approved, serialized, retrieved, and persisted answer content. The console check accounts for legitimate terminal wrapping
separately. The driver verifies the original job read, token and cost
reconciliation, exactly one durable turn on success, zero on terminal failure,
and process and listener closure. An unavailable history read fails validation.
The runner removes the Python driver profile from its disposable scratch after
the child exits, including after cancellation or timeout. The receipt records
whether that cleanup completed.

From a Windows checkout with the pinned toolchain and daemon dependencies, use a
private evidence directory outside the checkout. Use the same directory for
the authorized paid run so its exclusive claim prevents a second dispatch.

```powershell
npm run build
$python = (Resolve-Path daemon-python/.venv/Scripts/python.exe).Path
node scripts/run-local-daemon-resilience-validation.mjs --offline $python $evidenceDirectory
node scripts/run-local-daemon-resilience-validation.mjs --offline-rejected $python $evidenceDirectory
node scripts/run-local-daemon-resilience-validation.mjs --offline-quality-failure $python $evidenceDirectory
```

The positive case exercises a backend transformation and successful restart
delivery. The terminal failure case exercises an ineligible backend response
and verifies that the replacement console reports failure and clears pending
state. The quality failure case delivers an eligible answer while the fixture
completeness check fails. Each rehearsal uses a synthetic provider. Receipts
use lengths, criterion outcomes, reason codes, hashes, usage, and lifecycle
observations.

On an approved-answer fixture failure, the Windows runner retains the
exact UTF-8 answer in `private-approved-<runId>/approved-answer.txt` under
the evidence directory. Its Windows access controls grant access to the
current user only. The sanitized receipt records the capture outcome and
SHA-256. Before reviewing the text offline, match that SHA-256 to the
approved-answer fingerprint. Keep the capture in the isolated environment
and publish only sanitized evidence. A capture error is recorded separately
from fixture quality, delivery, and recovery.

For an evaluator-only correction, use the recorded approved-answer hash to
bind a provider-free replay to the exact retained UTF-8 bytes. Run the same
fixture criteria and record the tested evaluator revision, original live
revision, hash and per-criterion outcomes as
`RETAINED_LIVE_ANSWER_OFFLINE_REPLAY`. Preserve the original automated result
and each original delivery and restart outcome. A replay verifies the corrected
evaluation of the original live answer. Verify the current client and relay
with the native Windows provider-free rehearsals.

From the clean evaluator checkout, run `npm run build`. In the following
PowerShell example, set `$approvedAnswerPath` to the owner-only retained file
and `$approvedSha256` to the hash from the original sanitized receipt. Keep
the receipt and replay result inside the approved evidence directory.

```powershell
@'
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { criteriaEvaluators } from './dist/liveValidationCoreVerifier.js';

const [approvedPath, approvedSha256] = process.argv.slice(2);
assert.match(approvedSha256, /^[a-f0-9]{64}$/u);
const bytes = readFileSync(approvedPath);
const sha256 = createHash('sha256').update(bytes).digest('hex');
assert.equal(sha256, approvedSha256);
const approvedAnswer = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
const checks = criteriaEvaluators['daemon-long-restart'](approvedAnswer);
console.log(JSON.stringify({ record: 'RETAINED_LIVE_ANSWER_OFFLINE_REPLAY', sha256, checks }));
process.exitCode = Object.values(checks).every(Boolean) ? 0 : 1;
'@ | node --input-type=module - $approvedAnswerPath $approvedSha256
```

After provider-free acceptance, verify the dedicated credential and obtain
operator approval of the exact source commit, build digest and spend
envelope. Run the same script with
`--paid-authorized $python $evidenceDirectory $sourceCommit $compiledSha256`.
Pass the dedicated OpenAI key to the process through its private stdin pipe as
one raw value followed by EOF. Use a masked input or protected credential file.
Keep the key out of command arguments and the usual daemon profile. The
runner checks the clean tree, commit, and compiled hash before claiming a run.

The isolated backend permits one Sol direct-answer generation at low reasoning
effort, 14,000 input tokens, and a 3,200-token request output limit. The guard
plans against a 4,096-token output ceiling. With conservative Standard
short-context pricing of 5 microUSD per input token and 10 microUSD per output
token, the request's worst-case estimate is 102,000 microUSD and guard plan
headroom is 110,960 microUSD. The hard ceiling is 2,000,000 microUSD. The guard
reserves before egress, disables retries, rejects incomplete responses, and
blocks a second generation. Diagnose a failed live run from its evidence and
obtain fresh approval before another attempt.
[OpenAI pricing](https://developers.openai.com/api/docs/pricing)

#### Provider-free reconciliation evidence

The native Windows reconciliation rehearsal preserved all 12 checks while it
normalized the synthetic answer from 2,218 to 2,214 characters. The approved,
serialized, retrieved, and persisted answer fingerprints agreed. Full terminal
presentation, one completed turn, usage reconciliation, pending cleanup, and
process and listener exit passed. The missing-marker rehearsal failed the
fixture check while preserving delivery and one durable turn. The incomplete
synthetic provider response recovered as a terminal failure with zero saved
turns. Each rehearsal submitted once and used zero external generation calls.
See the PR acceptance record for exact-head and live results.

#### Historical acceptance

The one-generation local retest on `ae2744ff8312fcb4708b2e4b99c34efa24ea16eb`
completed at the provider with 745 input and 653 output tokens. It recorded
all five extracted headings and the exact extracted marker. The old adapter
rejected the approved body. The restarted CLI read one terminal failure,
cleared pending state, and saved zero completed turns. The run used zero
retries and an estimated USD 0.010255.

At `cff8a78144c7eee15fad7a2275bdd80e1d1b56d8`, the provider candidate,
honesty-filtered, and enforced answers measured 3,220, 3,200, and 3,167
characters. All five sections and the old literal survived. The receipt
reported `FINAL_UNSUPPORTED_LIVE_VERIFICATION_BLOCKED` and
`APPROVED_BODY_MISMATCH`. It did not retain the removed prose. The result
establishes terminal failure recovery for the original job. Successful live
answer recovery and the substantive effect of the edit remain unverified by
that run. Historical cumulative estimated provider spend was USD 0.061606.
[PR #1618 acceptance record](https://github.com/pbjustin/Arcanos/pull/1618)

At `91d6d6aac912f7acb34b2d8b209ec88fded617a6`, the one approved live run
passed native restart recovery, exact approved-answer delivery, and
exactly-once persistence. The raw and approved answers both passed 11 of 12
checks. The shutter-motion check was the sole failure. The answer text was
not retained. Provider-free tests for correct paraphrases, omissions, and
contradictions exercised that evaluator correction. The original automated
result remained failed. Cumulative estimated provider spend reached USD 0.072336.

The live run at `8e4b78a99800621e09a15e0069ebb8e153bc584a` passed native
restart recovery, answer delivery and exactly-once persistence. Its automated
quality result was 10 of 12, with shutter motion and exposure compensation
flagged. The approved prose was unavailable for diagnosis.

The live run at `4f776aa9c837cf3630d1efc76f5ec1d2a205402f` passed complete
native Windows delivery, original-job restart recovery, exactly-once
persistence, duplicate prevention, pending-state cleanup and process and
listener termination. The automated quality result was 10 of 12. Offline
inspection of the owner-only capture confirmed that the evaluator missed the
depth-of-field relationship expressed with “influences” and a correct
two-stop shutter adjustment compensated by opening the aperture in the next
sentence. The retained bytes matched the approved, displayed and persisted
SHA-256 `5a7c8cb236ff389cfe43b7daa6b8ff32a5612cf823888ef93f5f0777668810f6`.
That run used one request, 1,499 tokens, zero retries and an estimated USD
0.010915. Cumulative estimated provider spend reached USD 0.094151.

`RETAINED_LIVE_ANSWER_OFFLINE_REPLAY` passed all 12 checks on the unchanged
approved answer using the corrected evaluator. The original live automated
result remains 10 of 12. The replay used zero provider requests and zero
additional spend. The local acceptance record combines that replay with the
original live delivery, recovery and durability evidence and the current
native Windows provider-free checks. The PR records the tested evaluator
revision and final hosted review and check outcomes.
[PR #1618 acceptance record](https://github.com/pbjustin/Arcanos/pull/1618)

#### Shared honesty follow-up

Provider-free tests confirm that both generic honesty passes can classify
learner-directed, educational, and conditional uses of `check` as claims of
completed external verification. The tests also cover ordinary guidance,
quoted examples, completed claims with matching server-owned evidence, and
unsupported claims of verification or backend execution. This can affect
instructional prose in any domain using the shared classifier. Tutor's
server-owned local arithmetic policy continues to govern eligible teaching
output. A separate backend repair should distinguish the actor and whether a
sentence describes a completed action, while preserving current requirements
for trusted evidence. The historical receipt cannot attribute the removed
prose to this defect. [Trinity honesty tests](../tests/trinityHonesty.test.ts)

### Production acceptance controls for a separate backend PR

Production HTTPS, authentication, registry reads, and an isolated heartbeat
passed the recorded operator checks for PR #1618. A production generation run
remains blocked until the actual web and worker dispatch paths enforce a
run-scoped atomic spending ceiling before provider egress and guarantee zero
generation retries. The isolated Windows profile's microUSD guard applies
to that validation runtime.

Public GPT admission uses shared [request counters](../src/transport/http/middleware/publicProviderAdmission.ts).
The [web client bootstrap](../src/core/init-openai.ts) and
[durable job worker](../src/workers/jobRunner.ts) use the canonical
[OpenAI adapter](../src/core/adapters/openai.adapter.ts). Its worker transport
reserves [rolling provider attempts](../src/core/db/repositories/workerBudgetRepository.ts)
before dispatch when worker budget context is present. Its
[attempt usage tracking](../src/services/openai/attemptTokenUsage.ts) observes
provider usage after a request. These mechanisms count different units. The
production path still needs one atomic, run-scoped reservation covering priced
tokens across web and worker attempts. The ordinary SDK retry setting comes
from [unified configuration](../src/platform/runtime/unifiedConfig.ts).

A separate backend PR should apply the guard to operator-authorized acceptance
runs across ARCANOS domains. Keep existing request admission, model policy,
output validation, and result authorization in place.

1. Bind a short-lived, server-issued run to the authorized principal, deployment
   revisions, case or workflow limits, model lanes, and absolute spending and
   token ceilings. Carry that binding through durable admission and worker
   claims. Keep result reads scoped to the original accepted job.
2. Enforce a shared atomic USD, token, and attempt reservation at the canonical
   provider transport before each billable dispatch. Price the selected model
   and service tier using conservative bounds on the final serialized input and
   output allowance. Account for every permitted stage, including reasoning,
   CLEAR, and final authority. Deny dispatch when the store, run binding, price,
   or token bound is unavailable. Keep uncertain dispatched attempts charged
   through timeout, cancellation, crash, and restart.
3. Pin SDK retries, application retries, durable job retries, and fallback
   generation to zero for an operator-approved zero-retry run. Prevent repeat
   submission through the existing durable idempotency contract. Keep job
   polling and terminal result retrieval free of generation side effects.
4. Reuse the [validation budget arithmetic](../scripts/live-validation-budget.mjs)
   and [provider contract checks](../scripts/live-validation-provider.mjs).
   Use the worker reservation and the
   [shared inference admission](../src/services/selfImprove/selfHealingInferenceAdmission.ts)
   patterns for process-safe accounting with retained uncertain reservations.
   Verify concurrent web and worker admission, retries, duplicate submissions,
   restart, and fail-closed behavior provider-free before an operator authorizes
   a production run. Publish redacted reservation and usage counts without
   prompts, responses, or credentials.

## Gaming profiles and source protection

The `gaming-guide` suite uses the [Elite Dangerous profiles](../examples/live-validation/profiles.json).
Select `gaming-gta-iv` for the [GTA IV profiles](../examples/live-validation/gta-iv-profiles.json).
Each suite defines one transient positive case and one incompatible-source
control. The GTA IV case asks for the next step after leaving the boat and
supplies the real GTA4.TV opening walkthrough. The control supplies the same
immutable wrong-game Sekiro fixture used by the Elite Dangerous suite.
[Fixture profiles](../examples/live-validation/fixture-profiles.json)
provide controlled offline evidence; their example origin is not a deployed
source host. Publisher reachability and usable coverage must be observed at
execution. No local fixture or anonymous URL check proves live acceptance.

Select [`gaming-gta-iv-dual`](../examples/live-validation/gta-iv-dual-profiles.json)
to run two transient GTA IV cases in order under one run ID and one cumulative
provider reservation cap of at most USD 2. The first asks `I just got off the boat
in GTA IV. What now?` with no sources and no spoilers. It requires a complete
model-knowledge answer from one generation attempt, with zero acquisition,
selected evidence, citations or audits. The second is the same GTA4.TV grounded
case from `gaming-gta-iv` and requires applicable acquired evidence, resolved
citations and one call each for intake, reasoning and final generation. A failed case ends the run. Neither case has automatic provider
retries. The public receipt records the two cases and shared usage. Exact answers
are retained separately as `conversational-answer.private.json` and
`accepted-answer.private.json` in the protected operator directory.

For a draft whose default-branch controller does not yet support the paired
profile, use the reviewed [operator bootstrap](#initial-pre-merge-cli-operation)
with `--profile gaming-gta-iv-dual` after exact-head approval and successful
required CI. The hosted path requires the supporting workflow on the default
branch. This profile does not exercise the installed ChatGPT plugin.

| Profile | Required observations |
| --- | --- |
| `gaming-guide-positive` | Elite Dangerous system-colonisation prerequisites and first steps, independently acquired from Frontier's public system-colonisation guide. The ordinary stable-mechanics question makes no current-patch assertion. Passing acceptance requires selected evidence and complete coverage, measured intake/reasoning/final stages, bound Gaming CLEAR Presentation v1 output, final `answer_ready`, resolved citations, no durable source writes and no player persistence. |
| `gaming-guide-negative` | The Elite Dangerous request supplies an explicitly authored wrong-game Sekiro fixture at an immutable public GitHub URL. The source is rejected/excluded, conflict reason is preserved, provider calls remain zero and durable writes remain zero. |

The adapter calls the existing v2 Gaming workflow. It forces `transient_only`,
fresh request actor scope, skipped stored retrieval and denied ingestion. It does
not initialize a production database, persist player progress, launch workers or
invent a separate Gaming engine. A clarification is preserved as an observed
result with its own outcome. Missing noncritical
patch knowledge retains the ordinary visible freshness qualification.

The canonical positive profile explicitly supplies Frontier's real public guide
in the question and submits the same URL as a candidate. This exercises the
verifier's supplied-guide grounding check against independently acquired,
selected evidence. The separate Gaming delivery integration suite also tests
the natural question through candidate discovery. The negative profile uses a
clearly authored control. The separate fixture profiles retain the
synthetic Samurai clarification regression. A live result proves only the
acquisition and provider boundaries actually observed, never current-patch
compatibility merely from successful HTTPS. This adapter invokes hybrid-v2
directly; installed Gaming MCP OAuth and frontend search require separate proof.
Optional `clarificationReplies` is bounded to eight cumulative context patches.
The adapter generates continuation identity/revision/idempotency fields and
submits one candidate batch; normal service refinement fences still apply.

Existing HTTPS-only public-source acquisition, DNS/IP-pinned SSRF protection,
private-network rejection, redirect policy, wire/decoded/text bounds, source-use
restrictions, instruction filtering, source compatibility, currentness, output
integrity and citation structure stay enforced. Validation guards additionally deny
production/provider/internal destinations in the actual acquisition transport.
Inaccessible HTTP responses, rejected redirects and source-size failures remain
acquisition failures; they cannot establish successful document acquisition.
These are application controls. **No Railway-native domain egress ACL is claimed.**
Normal Railway HTTPS networking is used; there is no runtime-to-supervisor hop,
custom CA, certificate issuance, peer pin, signed supervisor session or private
verifier tunnel to provision.

### Eight semantic v2 checks under one USD 2 ceiling

The explicit local profile [gaming-semantic-v2](../examples/live-validation/gaming-semantic-v2-profiles.json)
pins four player turns, the exact original questions, semantic fields, ordered
candidate URLs and expected stages. It runs through the existing transient
Gaming workflow. Discovery uses only those public leads, after the backend
grants search. The protected HTTP transport and every redirect must stay
within the current case's reviewed URLs. Availability and applicability are
unverified until acquisition. There is no paid search service.

| Check | Turn | Required evidence |
| --- | --- | --- |
| 1 | A, GTA IV | The original opening mission research request, selected records, complete coverage, CLEAR acceptance, all three Trinity stages, approved answer and resolved citations |
| 2 | A | An intact, naturally worded procedure from a selected, independently acquired article |
| 3 | A | Positive cited command, then wrong mission in three positions and wrong polarity withheld against the same records |
| 4 | B, Skyrim | A cited restriction in the selected procedure, preserved in the answer, with omission and reversal withheld |
| 5 | B | Independent named quest and its own evidence with the same grounded gates as A |
| 6 | C, Elden Ring | A cited function of Sites of Grace. A location alone fails. |
| 7 | D, GTA IV | One model-knowledge response after leaving the boat with no acquisition, selection, citations or verification claim |
| 8 | A–D | Separately attested existing hosted connection, eight tools, exact v2 calls, MCP responses, rendered answers and ordered citations |

The three grounded workflows each reserve one intake, reasoning and final
generation. The conversational workflow reserves one direct answer. All four
share **2,000,000 microUSD**, at most 14 provider requests including one
optional metadata lookup before generation per turn, 600 seconds, concurrency
one and zero retries. No extra audit, fallback, second profile or budget reset
is allowed. Negative controls are deterministic replays with no model calls.
A missing route or restriction leaves the check unproven and stops the run.
Do not invent a restriction or substitute a publisher after approval.

Before requesting a fresh paid run after a source failure, replay the
pinned questions and leads without a provider. Retain the source hashes
locally and compare extracted text, identity decisions, eligible records,
selected passages and CLEAR gates. Verify coverage and CLEAR acceptance
for the selected grounded turn, including an intact acquired route for
A or a supported restriction for B. Other turns do not gate an independent
run. A replay can test citation controls with
authored answers. It cannot establish Trinity generation or hosted delivery.
Keep the failed receipt and consumed claim. A changed head or source list
needs a new plan digest and separate operator authorization.

The [budget guard](../scripts/live-validation-budget.mjs) reserves each
request before transport using UTF-8 request bytes plus 1,024 tokens and
the full requested output limit. It also lowers the shared 400,000-token
maximum when required by the highest approved input price, output premiums
for the ten model slots and rounding. Limits remain 128,000 input and 4,096
output tokens per request. Failed, interrupted and uncertain requests retain
their reservations. Observed spend never replenishes the budget. Rates must
be reviewed upper bounds for all applicable billed tokens. Metadata and
external observation must be free of incremental charges. Withhold approval
if these conditions cannot be verified. Only the isolated runtime can spend
under this plan. The controller cannot cap separately initiated services.

#### Independent Gaming scenarios

Use `--gaming-case` with one reviewed ID from the table below to run just
that scenario. Omit it to select the full suite. The target file and
authorization use the original aggregate ceiling for the four cases below.
Planning, rehearsal,
and execution must use the same case. The controller and runtime each
verify the complete corpus before hashing the selected entry. The local
runtime admits just that entry and its reviewed URLs.

| Case ID | Checks | Maximum cost | Requests | Seconds |
| --- | --- | --- | --- | --- |
| `gaming-semantic-mission` | 1–3 | USD 0.60 | 4 | 180 |
| `gaming-semantic-quest` | 4–5 | USD 0.60 | 4 | 180 |
| `gaming-semantic-mechanic` | 6 | USD 0.60 | 4 | 180 |
| `gaming-guide-conversational` | 7 | USD 0.20 | 2 | 60 |

#### Standalone version check

Select `--gaming-case gaming-semantic-version` for the
[Expert Venture check](../examples/live-validation/gaming-semantic-version.json).
Check 9 preserves the original transcription alongside the normalized game,
version 8.0 and semantic topic. Only the two listed official pages may be
acquired. Both must independently verify identity and version. Selected
evidence must support the cited answer. The backend's version notice must
remain visible, and the final response must declare `freshnessStatus` as
`unverified` and `applicabilityStatus` as `partially_verified`. The Markdown
report reads the result from check 9. The profile is transient and local.

This case and `gaming-semantic-mechanic` share one exclusive claim.
Running either prevents the other and the full suite on that PR. The default
four turns are unchanged. Keep the same protected suite target. For this case
only, planning and authorization use the narrower ceiling of **USD 0.60**,
one workflow, 180 seconds and four requests (at most one free metadata
lookup and three generation stages, zero retries). Use
`--max-spend-micro-usd 600000 --max-provider-requests 4` for an approved
execution. The larger suite authorization is rejected.

PR #1628 has a supplemental allocation for the failed Expert Venture
check at `8a54d39e`. Use `--gaming-version-supplement` with the absolute
path to the original `universal-live-validation.json` on the same computer
and account. Keep the original report, plan claim, mechanic claim and usage
record intact. The controller verifies the report digest and ledger, the PR
base, the unchanged fixture, target and token limits, and a clean controller
at the exact new PR head. The original mechanic allocation stays closed.

Include the flag in the offline rehearsal, plan and any separately approved
execution. The supplemental plan binds the prior failure and the new build.
Obtain explicit approval for that digest and the check 9 limits above before
providing a key. The shared PR lock protects the budget check and separate
permanent claim. A failed or interrupted dispatch consumes the supplement.
The four ordinary shares retain their USD 2.00 total. The first
USD 0.60 supplement raises the cumulative PR ceiling to USD 2.60.

The separately authorized **final subject check** on PR #1628 uses the
same version case and both previous receipts. Keep the original
`--gaming-version-supplement` argument and add `--gaming-version-final` with
the absolute path to the successful delivery report from `775e0919`.
Delivery passed there, but independent gameplay review found a factual error.
Both report digests, their permanent plan and case claims, usage, base,
target, fixture and token limits must match before the final check.
Keep these arguments through rehearsal, planning and execution.

This final claim adds exactly USD 0.60 to the cumulative ceiling only
alongside its own USD 0.60 commitment. The three version attempts commit
USD 1.80 of USD 3.20. The USD 1.40 for the other three cases stays separate.
The one-workflow, four-request, 180-second, zero-retry limit still applies.
Failure or interruption consumes the final claim. Neither supplement
authorizes other scenarios, hosted checks, or rejected-answer capture.
Review the delivered claims independently of the transport verdict.

The attempt at `4166be78` stopped at a single unauthorized metadata
lookup with zero generation requests and zero spend. Its claim remains
consumed. For the one separately authorized PR #1628 execution after that
401, keep both previous report arguments and add
`--gaming-version-after-401` with the absolute path to that attempt's
`universal-live-validation.json` throughout planning, rehearsal and execution.
All three pinned receipts, plan claims, case claims and usage records must
match. Use the same dedicated PR credential as the successful delivery at
`775e0919` through protected stdin. Do not substitute a default key.

The separate permanent claim commits USD 0.60 alongside the increase
in the PR ceiling to USD 3.80. The four version attempts commit USD 2.40,
leaving the other three cases' USD 1.40 unchanged. Only one version workflow
is authorized, with the same token limits, four requests, 180 seconds and
zero retries. An interruption or failure consumes this allocation too.

The check at `9d2fade1` completed all three model stages and stopped at
citation validation. For the separately authorized PR #1628 check after
the citation fix, keep the preceding three receipt arguments and add
`--gaming-version-after-citation` with the absolute path to that run's
`universal-live-validation.json`. Use the same arguments for planning,
rehearsal and execution. The controller checks all four pinned receipts
and their permanent claims and usage before dispatch. Supply only the
dedicated PR credential through protected stdin.

This one additional USD 0.60 claim brings the five version commitments
to USD 3.00 of USD 4.40. The other three cases retain their USD 1.40.
The one-workflow, four-request, 180-second and zero-retry limits remain
in force. Failure or interruption consumes this claim. No other case,
hosted execution or rejected-answer capture is authorized.

The check at `5fee7fde` completed all three model stages and stopped
at answer integrity validation. For the separately authorized PR #1628
check after that rejection, keep all four preceding receipt arguments.
Add `--gaming-version-after-integrity` with the absolute path to the
`universal-live-validation.json` from that run. Use the same arguments
for rehearsal, planning and execution. All five prior receipts, claims
and usage records must match. Use the dedicated PR credential through
protected stdin.

This permanent USD 0.60 share brings the six version commitments to USD
3.60 of USD 5.00. The other three cases retain USD 1.40. The same token
limits, one workflow, four requests, 180 seconds and zero retries apply.
Failure or interruption consumes the claim. No other case, hosted
execution or rejected-answer capture is authorized.

The seventh version allocation for PR #1628 requires the verified answer
integrity rejection at `8a75de45`. Keep all five preceding receipt arguments and
add `--gaming-version-after-refactor` with the absolute path to that run's
`universal-live-validation.json`. Use all six arguments for planning, rehearsal
and any separately approved dispatch. The controller verifies the six prior
execution receipts, their permanent plan and case claims, and their usage
records. Approve the exact new plan digest before supplying the existing
dedicated PR credential through protected stdin.

The new permanent claim reserves USD 0.60 for one local version workflow,
with four requests, 180 seconds, the same token limits and zero retries.
Failure or interruption consumes the claim. The seven version commitments
total USD 4.20. The original USD 1.40 for the other three cases brings the
cumulative PR ceiling to USD 5.60.

The seventh execution at `0cf8a088` acquired and selected evidence and
completed intake, reasoning and final generation. Delivery stopped at
`CITATION_NOT_FOUND` before factual claim assessment. The retained receipt
establishes the rejection boundary. The precise cause remains undetermined
because the rejected candidate and its bindings were omitted. The allocation
remains consumed. Provider-free replay can test the corrected citation path
with controlled drafts and selected identifiers.

The eighth version allocation for PR #1628 requires that verified citation
rejection at `0cf8a088`. Keep all six preceding receipt arguments and add
`--gaming-version-after-citation-binding` with the absolute path to that
run's `universal-live-validation.json`. Use all seven arguments for planning,
rehearsal and any separately approved dispatch. The controller verifies the
pinned hashes of all seven prior receipts, their permanent plan and case
claims, and their usage records. Use a clean controller checkout and a
candidate build at the same current PR head. Obtain separate approval of
the exact new plan digest before supplying the existing dedicated PR
credential through protected stdin.

The new permanent claim reserves USD 0.60 for one local version workflow,
with four requests, 180 seconds, the same token limits and zero retries.
Failure or interruption consumes the claim. The eight version commitments
total USD 4.80. The original USD 1.40 for the other three cases brings the
cumulative PR ceiling to USD 6.20.

The eighth execution at `0b44dbe3` passed acquisition, selected one candidate
and one evidence unit, and completed all three Trinity stages. Its retained
receipt recorded `RESOLVED_ASSOCIATION_WITHOUT_MARKER` and a subsequent
`UNSUPPORTED_CLAIM` rejection with zero supported claims, 12 subject binding
failures, 12 unassessed claims, zero citation binding failures and one
coverage gap. The old counter also labeled those 12 unassessed claims as
unsupported. Code inspection confirms that this subject association branch
incremented both counts before performing any factual comparison. The
receipt omits the rejected prose. Provider-free fixtures with authored
claims reproduced failures on exact topic headings and matching game and
version prefixes. The receipt cannot establish which sentences triggered
the historical failure or whether their assertions were correct. The live
verdict remains failed and the eighth allocation remains consumed.

The ninth version allocation is for the same standalone Expert Venture
check on PR #1628. Keep all seven preceding receipt arguments and add
`--gaming-version-after-evidence-integrity` with the absolute path to the
`universal-live-validation.json` from the eighth execution at `0b44dbe3`.
Use the same pinned question, official source URLs, protected local target
and all eight predecessor receipt arguments for planning, rehearsal and
any separately approved execution. The controller verifies the retained
failure digest, prior claims and usage records before dispatch. The original
failure remains part of the record.

This allocation commits USD 0.60 for one workflow with the existing token
limits, at most four requests, 180 seconds and zero retries. All nine version
slots total USD 5.40. The other scenarios retain their separate USD 1.40
ceiling, bringing the cumulative PR ceiling to USD 6.80. Planning and
rehearsal use no provider credential. Execution requires separate approval
of the exact plan digest before the dedicated credential is supplied through
protected stdin. Failure or interruption consumes the ninth claim.

The ninth execution at `a8e2758a` passed the automated Expert Venture check.
The delivered progression excerpt omitted Master difficulty, character setup,
progress tracking and the completion rewards. The tenth allocation preserves
the ninth verdict and consumed claim. Automated check 9 verifies the existing
cited, version-qualified delivery requirements. An answer can pass check 9
with those guide details missing.

After check 9 passes, compare the private delivered answer with its selected
evidence. Verify Master difficulty, character setup, how progress is tracked,
and completion rewards. Record a separate guide-completeness verdict tied to
the plan digest and commit. Record `PASS` only when all four details are
present and supported, `FAIL` for a missing or incorrect detail, and `BLOCKED`
when the private answer or selected evidence is unavailable. Keep the answer
and evidence excerpts in the protected private evidence file. Use only the
verdict and the names of missing or unverified details in status reporting.

Keep all eight previously required receipt arguments and add
`--gaming-version-after-overview` with the absolute path to the ninth
`universal-live-validation.json`. Planning, rehearsal and execution use the
same pinned question, two official source URLs, protected local target and
token limits. The controller verifies the ninth receipt digest and all nine
preceding claims and usage records.

Both the ninth and tenth allocations require every predecessor receipt's
`baseSha` to match the current PR base, even if the PR head itself is unchanged.
If the base differs, the controller rejects the receipt chain before producing
a new plan digest. Stop and obtain separate authorization for any alternative.
Preserve the original receipts and claims.

The tenth allocation allows one local workflow at up to USD 0.60, four
provider requests, 180 seconds and zero retries. The ten version slots total
USD 6.00. Including the separate USD 1.40 ceiling for the other scenarios,
the cumulative PR ceiling is USD 7.40. Planning and rehearsal are
provider-free. Execution requires separate approval of the exact plan digest
before the dedicated credential is supplied through protected stdin. Failure
or interruption consumes the tenth claim.

The reviewed Skyrim lead is a quest table on
[Skyrim Map](https://skyrimmap.com/skyrim-thieves-guild). The Elden Ring
lead is a [beginner guide](https://techyorker.com/elden-ring-beginners-guide-what-to-know-before-you-start/).
They must pass normal acquisition, identity, selection and CLEAR checks
each time. A changed lead requires a reviewed profile digest. Earlier
results remain bound to their original revision.

Each share is reserved once in the protected local claim directory for
that PR. Use the same controller account and computer throughout. Spend
cannot transfer between shares. The active lock serializes execution and
the exclusive case claims survive failures, different digests, output
paths and revisions. A full run consumes all four shares and cannot
overlap a previous individual run. Do not remove claims or restart a
failed run. An interrupted run can leave a lock pending operator review.
The aggregate receipt distinguishes committed ceilings, observed cost at
configured rates, token reservations and missing usage. The claim files
contain no credential or answer.

If a usage write, readback or lock release fails after a case finishes,
the controller blocks acceptance and records `accountingFailures` separately
from the case receipt. Keep the completed usage and verdict for review.
No accounting error authorizes a repeat. Semantic cleanup requires stop
confirmation as well as process, listener and scratch cleanup. Cancellation
during shutdown also blocks acceptance.

Use `$PlanArgs += @('--gaming-case', 'gaming-semantic-mission')` after
constructing the arguments below and before running the planner. Do not
supply a host key for an individual scenario. Each remaining local case
has its own source and approval gates. Check 8 is a separate acceptance
gate after an authorized backend deployment and refresh of the existing
plugin. A local scenario receipt cannot certify hosted delivery.

#### Provider-free preparation

Use a clean, reviewed, built checkout of the exact open PR head. The first
two commands exercise the budget, four pinned inputs, private evidence
writer, hosted verifier and synthetic loopback path without remote inference.
The remaining commands use GitHub metadata for exact revision binding.

```powershell
node --test scripts/live-validation-gaming-*.test.mjs
node scripts/run-jest.mjs --runInBand --coverage=false --runTestsByPath tests/live-validation-gaming-adapter.test.ts tests/gaming-discovery-request-framing.test.ts
$Head = git rev-parse HEAD
$PlanArgs = @('--pr', '1627', '--commit-sha', $Head, '--target', 'local',
  '--profile', 'gaming-semantic-v2', '--candidate-dir', (Get-Location).Path)
npm.cmd run validate:live -- @PlanArgs --plan-only
```

For PR #1628, set the PR number to `1628` and include
`--gaming-case gaming-semantic-version` in `$PlanArgs` from the first plan
through rehearsal and any separately authorized execution.

For a bound rehearsal prepare a protected copy of the [target template](../infra/live-validation/target.example.json)
outside both checkouts. Add `"profile": "gaming-semantic-v2"`, set the four
limits to the exact values above (`durationMs` is 600000), use the dedicated
target identities and populate the approved Gaming fine-tune and helper
model price ceilings. Set `$Target` to the absolute target file.
Checks 1–7 run locally without an observer key. For check 8 only, include
`--gaming-host-key` with an independently trusted delivery observer's
Ed25519 public SPKI PEM when planning, rehearsing and executing. This pins
the observer before the run. A local-only plan cannot later be promoted to
hosted evidence by attaching a key.
Set `$WindowsPython` to the reviewed daemon test interpreter on Windows.
Omit the interpreter argument when unnecessary.

```powershell
$Bound = $PlanArgs + @('--target-file', $Target)
# Only when including check 8, add this before planning and rehearsal.
# $Bound += @('--gaming-host-key', $HostKey)
```

For the tenth PR #1628 allocation, add all nine receipt flags to the bound
arguments. Set each report variable to the absolute path to the corresponding
retained `universal-live-validation.json`.

```powershell
$Bound += @(
  '--gaming-version-supplement', $Report8a54d39e,
  '--gaming-version-final', $Report775e0919,
  '--gaming-version-after-401', $Report4166be78,
  '--gaming-version-after-citation', $Report9d2fade1,
  '--gaming-version-after-integrity', $Report5fee7fde,
  '--gaming-version-after-refactor', $Report8a75de45,
  '--gaming-version-after-citation-binding', $Report0cf8a088,
  '--gaming-version-after-evidence-integrity', $Report0b44dbe3,
  '--gaming-version-after-overview', $ReportA8e2758a
)
npm.cmd run validate:live -- @Bound --plan-only
```

Use the same bound arguments for the matching offline rehearsal.

```powershell
npm.cmd run validate:live -- @Bound --offline-only --rehearse --windows-python $WindowsPython
```

Check every required offline gate, authenticated loopback readiness, refusal
of uncredentialed admission and teardown. A rehearsal using fixture rates or
an ephemeral key has no live authority. Review the fresh digest after any
change to the target, key, sources, build, controller or PR. The digest binds
the artifact, selected scope, optional observer public key, model prices,
limits, cases and order.
Only after separate approval of that exact digest, use the existing one-shot
stdin launcher with the same bound arguments, `--authorize-plan` and the
approved digest, the limits for the selected plan (the original suite uses
`--max-spend-micro-usd 2000000 --max-provider-requests 14`)
and `--local-key-stdin`. Supply the dedicated key only through protected stdin.
Never put it on a command line or in a receipt. Keep the permanent claim.

Passing cases retain owner-only `private-<caseId>/semantic-evidence.json`
under the job directory. Inspect the exact question, semantic metadata,
acquired and selected record hashes and excerpts, replay results, stage
observations, approved text and citation mapping there. Keep these private
and remove them by the recorded 24-hour deadline. Public receipts expose
only projected evidence, counts, digests and verdicts. A successful local
result still leaves check 8 blocked. A local-only run consumes its
one-shot claim and never creates a hosted reconciliation marker.

#### Private Gaming coverage diagnostic

Start with the provider-free replay in
`tests/gaming-post-generation-coverage.test.ts`, the adapter checks in
`tests/live-validation-gaming-adapter.test.ts` and the synthetic local
controller in `scripts/live-validation-gaming-semantic.test.mjs`. A previous
receipt that omitted rejected text cannot recover the original draft.

Capture defaults to off. A live diagnostic needs separate approval for the
exact reviewed head, plan digest, case and spend within the cumulative
ceiling. The original exclusive PR case claim applies. A consumed case stays
closed even if the observed cost was below its reservation. Do not use a
different controller, directory, PR number or target to replay a claim.

Only a single grounded `--gaming-case` on the local `gaming-semantic-v2`
profile is eligible. Set `"captureGamingFailures": true` in its protected
target. Use both `--capture-gaming-failures` and
`--confirm-encrypted-24h-cleanup` for planning, rehearsal and any approved
execution. Supply an explicit `--evidence-dir` outside the checkout on
approved encrypted temporary storage. Verify expiry and cleanup before
attesting. The writer verifies owner-only access and readback and records
a 24-hour deadline. The storage environment must provide encryption and
cleanup. Leave capture off if either cannot be verified.

After completed generation, an actual coverage rejection can write
`private-<caseId>/semantic-evidence.json` under the job directory. The local
receipt records `failureCapture` status and the digest on retention. The
original failure, stop and usage accounting remain in force. No replay
can grant acceptance. Conversation, public MCP, incomplete or fallback
generation and failures before the delivery comparison are ineligible.

Compare the selected record IDs, source hashes, citation numbers and screened
passages with `failureEvidence.stages.generated`, `honestyFiltered` and
`evaluated`. Each answer checkpoint retains a SHA-256 digest and character
count. The runtime and controller reject any checkpoint containing answer
text. Each acquired source passage is screened independently, with visible
source text limited to 4,096 characters per passage. Never publish the
artifact. It excludes intake, reasoning, original prompts, provider bodies
and credentials.

Read `generatedRequirements`, `honestyFilteredRequirements` and
`requirements` in order. The first two replay the same coverage test
against the selection in memory. The last contains the delivery decision
itself. A change from `COVERED` to `MISSING_RESTRICTION`, for example,
locates the loss of a required condition. A changed text hash alone cannot
identify the cause. Review only the comparison needed and remove the
diagnostic as soon as documented, within 24 hours. Keep the original
claims and receipts.

#### Reconcile hosted delivery without new inference

The [delivery verifier](../scripts/live-validation-gaming-delivery.mjs) reads
an existing protected capture. It cannot connect ChatGPT to loopback or
produce platform evidence. An independent trusted observer must actually
witness the existing authenticated host delivering these four approved
outputs without any additional paid calls. If the host cannot demonstrate
that, leave check 8 blocked. An operator signature attests to that observation.
It does not independently establish platform billing or installation.

The capture file contains exactly `{capture, signature}`. The observer signs
UTF-8 `canonicalLiveValidationJson(capture)` using Ed25519 and encodes the
signature as padded base64. Use [the existing canonicalization helpers](../scripts/live-validation-bootstrap.mjs).
The capture binds all of the following fields.

- `version` 1, `surface` `chatgpt-hosted`, `path` `/chatgpt/gaming/mcp`,
  `authenticated` and `existingConnection` true, and `tools` containing the
  eight exact discovered tool names.
- `commitSha`, `planSha256`, `reportSha256` from `validationHash(report)`,
  `runId` from actual usage and `deploymentId` from runtime identity.
- `extraProviderRequests` and `extraSpendMicroUsd` both zero,
  `negativeReplaysDelivered` false, and `cases` in the approved order.
  Each case contains `caseId` (the profile entry ID), the actual `query`,
  `mcpResponse`, `displayedResponse`, `mcpSources` and `displayedSources`.
  Both response strings must equal the approved answer exactly. Both
  source arrays must preserve the approved ordered `{index, url}` pairs.
  Conversation uses empty arrays.

Use the same checkout, claim directory and bound inputs. Set `$Report` to
the original successful JSON report and `$Capture` to the signed capture
outside the checkout. Keep the original report. Verification publishes a
separate result and never loads a provider credential or repeats a workflow.

```powershell
npm.cmd run validate:live -- @Bound --gaming-run-report $Report --verify-gaming-delivery $Capture
```

## Sanitized stage evidence

The authenticated readiness response includes a runtime clock sample. The
controller uses that clock to set the runtime deadline within the approved
duration and independently enforces its own elapsed-time cap. The runtime still
rejects expired or overlong deadlines before creating a provider guard. Older
runtimes that omit the sample retain their original absolute-deadline behavior.

When run admission returns HTTP 401 or 403, the controller records the status and
any allowlisted runtime error code in `admissionFailure`. The receipt keeps
credentials, raw response bodies and error messages out of evidence.

Each live result distinguishes measured source acquisition, evidence selection,
generation and response construction. Intake, reasoning
and final stages retain individual timing hooks. Positive acceptance requires
measured completed acquisition, selection, generation and response
stages, plus at least one observed completed model stage. A profile may require
specific `intake`, `reasoning` and `final` stages through bounded, unique
`requiredModelStages`; the canonical positive profile requires all three. A
completed label without bounded elapsed timing is insufficient. Evidence records
bounded timings, stage statuses, selected counts, semantic conflict/currentness
flags, and a versioned presentation attestation bound to the exact final answer.
Unobserved stages remain unobserved; timing is never inferred from total latency.
The acquisition stage records whether retrieval completed. Candidate
dispositions and bounded reason codes record source verification decisions.
Selection status and coverage counts record whether the verified material
met evidence requirements. The receipt records the final delivery outcome
independently of Trinity completion.
Required clarification proof records only bounded reply/acquisition counts and
same-workflow, advancing-revision, retained-evidence and preserved-budget flags.
The controller independently rejects missing, malformed or incomplete proof;
raw workflow IDs, replies and evidence text are excluded.
An observed intake, reasoning or final timeout remains `MODEL_TIMEOUT` with
generation marked `timed_out`, even if upstream cancellation reaches the provider
before its own timer. Generic cancellation alone does not establish a timeout.

A settled generation request records transport completion and usage. Trinity
separately checks whether the model returned a usable task card. For an
unavailable v2 result, a failed or timed-out compact Gaming intake may include
`stages.intake.failureKind`. The controller retains only a recognized category
such as `refusal`, `invalid_card`, `empty` or `incomplete`, and permits `timeout`
only for a timed-out stage. It excludes raw errors and card text. This optional
diagnostic changes neither the verdict nor the spending ledger. Older receipts
without it cannot distinguish the rejection reasons from token counts alone.

The three model stages can complete before Gaming rejects delivery. For
unavailable v2 answers, `stages.generation.failureKind` can distinguish
`honesty_filtered` (no substantive gameplay survived), `trinity_fallback`,
`unusable_response`, `no_gameplay` (empty or only citations or qualifications),
`citation_rejected` and `integrity_rejected`. The
adapter and controller allow only these categories on failed generation.
This diagnostic retains no rejected text and cannot authorize a retry.
An older `GENERATION_UNAVAILABLE` receipt alone does not establish which
check failed.

When available, `stages.generation.integrityFailure` records the allowlisted
validator code for a citation or integrity rejection. The optional
`stages.generation.citationResolution` records an allowlisted disposition.
Successful resolution records `RESOLVED_ASSOCIATION`,
`RESOLVED_ASSOCIATION_WITHOUT_MARKER` or `RESOLVED_VISIBLE_REFERENCE`.
Other outcomes include `MISSING_VISIBLE_CITATION`,
`MISSING_EVIDENCE_ASSOCIATION`, `UNKNOWN_SOURCE_IDENTIFIER`,
`UNKNOWN_EVIDENCE_IDENTIFIER`, `SOURCE_IDENTITY_MISMATCH`,
`EVIDENCE_BINDING_CONFLICT` and `REFERENCE_LIMIT`.
The final delivery verdict follows honesty and factual checks, so a rejected
answer can still record successful citation resolution. This projection
excludes URLs, claim text, rejected drafts and provider payloads.

Optional `claimCounts` describe the initial assessment before any partial
retention. The evidence-bound path records separate dispositions for
supported, contradicted, unsupported, indeterminate and unassessed claims.
An unresolved subject association or a missing evidence binding can prevent
comparison. The receipt records binding failures alongside the claim
dispositions. Each counter is bounded to 0–64. `rejectionReasons` carries
closed reason codes, and
`substantiveContentSurvived` reports whether content cleared final integrity
enforcement at the generation boundary. An early citation rejection can
record one binding failure with zero claims assessed. `qualifications` records
whether backend notices were unneeded (`none`), preserved or withheld. The
receipt excludes claim and rejected answer text.
Historical receipts retain their original counter semantics. A receipt with
missing diagnostics cannot identify which claims failed or establish whether
a rejection was correct.

The v2 profile records `grounded-presented-answer-v2` and `auditCalls: 0`.
Historical `grounded-audited-answer-v1` receipts still retain their original
audit results and stage diagnostics. Negative evidence retains the source
conflict and reports zero generation calls.

Public artifacts contain exact source/deployment identity, compiled hashes,
profile/status fields, bounded provider counts/cost reservations and sanitized
stage evidence. They exclude prompts, source passages, answer prose, hidden
reasoning, chain-of-thought, credentials, raw provider errors and responses.
Citation evidence uses admitted source origins/document digests. Runtime stdout
and diagnostic files are private untrusted data, not public acceptance artifacts.

An accepted validation response additionally carries `privateAnswer` to the
authenticated exact-run operator. The adapter creates it only after the existing
presentation binding and final-response equality checks pass. The v2 artifact
contains the exact answer, policy version, subject and context hashes and ordered
source URLs, without source
snippets, provider bodies or reasoning. Failed, incomplete or unbound results
omit it. The existing runtime credential scan covers this separate field.

After the profile, identity, evidence and provider-usage gates,
the controller checks the closed bounded payload, canonical JSON-string answer
hash, citation indices and usable source-document hashes. It writes
`accepted-answer.private.json` through the existing protected writer into the
outside-checkout `0700` operator directory as a `0600` file. Public evidence and
summaries retain only a hash of that private artifact's answer payload; they never
include its prose. Do not publish the private file or controller state. Retaining
a delivered answer for operator inspection does not enable player persistence or
durable source ingestion.

### Diagnosing historical audit rejections

For a completed v1 rejection, use the receipt's bounded finding counts. The
accepted-answer artifact cannot recover a rejected candidate, the passages
submitted with it, or its full CLEAR assessment. The protected JSON writer
limits file access but does not encrypt the payload or expire it.

For claim-level review, use synthetic replay first. A live diagnostic session
requires separate owner authorization for that exact commit and isolated run.
Before enabling any capture, verify an operator-only path that can keep the
candidate, selected passages, and parsed assessment in memory for review, or
write them only to approved encrypted temporary storage with verified expiry
and cleanup. Exclude raw provider responses, reasoning traces, credentials, and
request headers. Keep diagnostic capture disabled if any condition fails.

## Secret scanning and deferred work

Existing repository-wide secret scanning stays enabled. The historical scan at
starting SHA `9a511dd41f4fd7ce8412400c2b3b1dec8970cb08` reproduced 22 findings:
13 synthetic/test placeholders and 9 false positives, with no real credential
identified. The [audit](LIVE_VALIDATION_PR1528_AUDIT.md) records safe locations and
triage evidence. The full-history scanner still returns findings; it is not
reported as a clean PASS. Candidate additions and built output/image must also
be scanned. Historical repository cleanup is independent of this simplification
unless a real live exposure is discovered. No blanket ignore or reduced global
scan range is introduced.

Deferred work includes a separately trusted model broker, custom mTLS/CA/pins,
durable quotas across process replacement, a broader timeout/acquisition suite,
generalized module admission, typed semantic-gap contracts, trusted overlays for
old commits and independently enforceable network policy. These may add value in
a later threat model; none is a deployment prerequisite for this facility.

### Isolated Core authority comparison

The operator-only comparison sends four frozen synthetic Core cases to both
final authorities. It uses the checked-in incident, named comparisons,
reported operations, and missing-duration requests. Each pair uses the same
original request, synthetic reasoning result, Core instructions, and CLEAR
outcome. A passing CLEAR outcome admits the final comparison locally, as in
Trinity. Its score is outside the final provider payload. Intake, reasoning,
CLEAR, and the everyday direct case make no paid requests in this comparison.

Use a compiled checkout with the pinned toolchain. An offline plan can include
reviewed working-tree changes. It reports the checkout base and compiled build
status. Set `ARCANOS_AUTHORITY_COMPARISON_FINE_TUNE_ID` privately to the exact
GPT-4.1 fine-tune ID being compared.

```bash
npm run build
node scripts/production-build-identity.mjs --write
node scripts/live-validation-core-authority-comparison.mjs --plan --commit-sha <current-head>
```

Paid execution requires separate authorization for the clean committed SHA,
the emitted plan hash, and the spend cap. It uses one dedicated nonregional
Standard OpenAI project with budget enforcement and access to both candidates.
The `--confirm-standard-project` flag attests those prerequisites. Supply its
credential via `ARCANOS_AUTHORITY_COMPARISON_PROVIDER_KEY`. Create a new
operator-owned `0700` directory outside the checkout on a POSIX filesystem for
the one-use claim and `0600` evidence files.

```bash
node scripts/live-validation-core-authority-comparison.mjs \
  --commit-sha <approved-commit> --plan-sha256 <approved-plan-hash> \
  --evidence-dir <absolute-private-directory> --max-spend-micro-usd 668448 \
  --execute --allow-paid-provider --confirm-standard-project
```

The cap is USD 0.668448 for eight sequential Responses requests, with zero
retries and at most 45 seconds per request. Each arm receives the same 4,096
total output-token allocation and the same 14,000 input-token ceiling. Sol
uses its existing behavioral profile and low reasoning, whose tokens count
against the shared output cap. Both arms use provider-default sampling.
The cap assumes USD 3 per million input tokens and USD 12 per million output
tokens for the fine-tune, and USD 2.50 and USD 10 for Sol. Sol's input ceiling
includes the published 30-minute cache-write rate. Usage-based cost estimates
use published standard and cached-input rates. Reconcile the estimate against
the dedicated project's billing before considering more calls.

The comparison records raw authority, translated, honesty-filtered, and final
enforced stage checks with digests and lengths. Protected review files contain
privacy-checked synthetic wording and the fixture under an opaque review ID.
Give those files to an independent semantic reviewer before revealing the
arm mapping and verifier scores. Score factual completeness, exact numbers,
request adherence, attribution, formatting, and genuine missing information
at each stage. Classify discrepancies against the automated checks before
attributing any failure to an authority. Keep all evidence with the operator
and remove it after review within 24 hours. Transport, model-provenance, or
usage-integrity failures stop the run with no retry. A completed model response
that fails semantic checks is evidence for comparison.

### GPT-6.2 Sol reasoning acceptance

After provider-free acceptance, use the isolated local operator runner with the
real Trinity primary reasoning stage for three synthetic cases. The simple case
explicitly exercises an explained request. The complex case represents a short
request with a concrete consistency invariant. The critical case is a longer
assessment spanning architecture, security, and operational failure modes.

| Case | UTAL tier | Wire effort | Structured contract |
| --- | --- | --- | --- |
| Explain the interpretation and limits of a small synthetic progress report. | Simple | `low` | Compact |
| Assess the race condition between inventory reservation and cancellation and give an invariant against double release. | Complex | `medium` | Full |
| Evaluate a synthetic multi-region inventory rollout with partially failed writes, fencing, and security constraints. | Critical | `high` | Full |

Bind the run approval to the exact clean revision, matching build receipt,
ordered fixtures, and runner fingerprint. The proposed envelope is three
sequential POST requests to GPT-6.2 Sol with zero retries, up to 14,000 input
and 8,000 total output tokens reserved per request, and the existing 20-second
reasoning deadline per case. The aggregate reservation is 42,000 input tokens
and 24,000 output tokens, including hidden reasoning. At $5 per million input
for the upper short-context cache-write rate and $10 per million output, the
maximum reservation is $0.450 before the local runner's 10% allowance. The
proposed approval cap is $0.495, with Standard processing and a dedicated
provider project with GPT-6.2 Sol access and its own spending controls.
[GPT-6.2 Sol pricing](https://developers.openai.com/api/docs/models/gpt-6.2-sol)

For each case, require the expected UTAL tier and wire effort, the exact
approved returned model ID, a completed response accepted by the configured
strict schema, reconciled usage within reservation, and sanitized stage
telemetry for latency and estimated cost. Stop on any failed guard. The
provider-backed scope is limited to primary reasoning. Provider-free pipeline
checks cover Luna intake and routine CLEAR, GPT-6.1 Sol escalated CLEAR and
profiled final/recovery, direct answers, and cancellation. This run measures
stage latency and cost for the three cases. It leaves comparative latency and
cost unmeasured. The separate five-case context run remains available when
investigating a context regression.

## Local verification and live status

Use the pinned Node `24.18.1` / npm `11.16.0` toolchain:

```bash
npm run test:live-pr-preview:offline
npm run test:live-validation:offline
node scripts/run-jest.mjs --runTestsByPath \
  tests/live-validation-gaming-adapter.test.ts tests/live-validation-source-guard.test.ts \
  tests/live-validation-isolation.test.ts tests/gaming-live-runtime.test.ts \
  tests/live-validation-provider-reasoning.test.ts \
  tests/trinity-gaming-intake.test.ts \
  tests/trinity-integrity-recovery.test.ts --coverage=false
npm run type-check
npm run build
npm run lint
npm run validate:railway
npm run docs:check
npm run docs:links -- --local-only
git diff --check
```

Also run exact-SHA workflow, paid-call guard and Docker image verification, plus
redacted candidate/build/image secret scans. Mocked/local tests establish the
checked contracts only. Report actual Railway environment/service provisioning,
secret binding, exact-SHA deployment and each paid profile separately. Paid
calls must wait for the real isolated environment and dedicated secret binding.
A local success, dry run or source reachability check is not a live result.

This lane does not establish production deployment readiness, normal OAuth or
installed ChatGPT plugin acceptance, durable Gaming ingestion/retrieval,
Postgres/Redis behavior or human editorial review of a generated guide. It never
merges the PR or deploys to production.
