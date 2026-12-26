# Local Runbook

## Overview
This runbook covers local backend startup, optional daemon startup, and quick validation checks.

## Prerequisites
- Exact Node.js 24.18.1 with its bundled npm 11.16.0.
- Optional Python 3.10+ for daemon
- OpenAI API key for live AI calls; mock-mode tests do not require a real key

## Setup
Run backend npm commands from the repository root. The copy examples assume a
new checkout with no existing `.env`; preserve existing local configuration.
PowerShell users can use `Copy-Item .env.example .env`.

Backend:
```bash
npm install
cp .env.example .env
```

Use `npm install` for local development. CI and Railway use reproducible `npm ci` installs. The Dockerfile declares its own two-stage dependency install sequence for image builds.

Installation accesses package registries and runs `scripts/postinstall.cjs`,
which can create missing local Git hooks/editor tooling. Inspect that setup
before running it in an existing workspace. Documentation checks below use
already-installed tooling and need no service startup.

Set `PORT` to `3000`. For live generation, set `OPENAI_API_KEY` and select
the [service's final authority](CONFIGURATION.md#trinity-and-clear-model-lanes)
in `.env`.

`PORT=3000` matches `.env.example` and the direct local server default. Railway injects `PORT`, and the Railway launcher also validates `ARCANOS_PROCESS_KIND`.

To use HTTP control-plane, legacy `POST /status`, reinforcement feedback or
inspection, `/api/self-heal/*`, `/api/self-improve/*`, detailed
`GET /status/safety/self-heal`, or `arcanos inspect self-heal` locally, also
configure a distinct `ARCANOS_CONTROL_PLANE_ACCESS_TOKEN`,
`ARCANOS_CONTROL_PLANE_PRINCIPAL_ID`, and the least-privilege
`ARCANOS_CONTROL_PLANE_SCOPES`. Root `/memory`, `/memory/digest`, and
`/reinforcement/metrics` reads use `arcanos:read`; feedback writes and legacy
status mutation use `mcp:invoke`. Self-heal reads use `arcanos:read`; do not grant
`self-heal:probe`, `self-heal:execute`, or `self-improve:control` merely for
local health checks.

`arcanos inspect self-heal` sends the dedicated bearer only to HTTPS origins or
exact HTTP loopback origins and rejects redirects. Use HTTPS for any non-local
backend URL.

For optional daemon setup, follow the platform-specific
[Python daemon installation steps](../daemon-python/README.md#install).

## Configuration
Backend local defaults are documented in [Configuration](CONFIGURATION.md). For daemon routing to backend, set:
```env
BACKEND_URL=http://localhost:3000
BACKEND_TOKEN=<generic-backend-credential>
ARCANOS_DAEMON_ACCESS_TOKEN=<same-distinct-32-plus-character-value-as-backend>
CONVERSATION_RECOVERY_ENABLED=false
```

A Windows console asks the backend to keep each answer until it is delivered. A
local backend without PostgreSQL or `ARCANOS_JOB_READ_CAPABILITY_SECRET` refuses
such questions, so the last line turns that off. Remove it once the backend has
both and its [worker](#run-locally) runs: the console can then recover an answer
after a restart. Without a worker, a question that arrives while another is
answered stays pending.

Put the same `ARCANOS_DAEMON_ACCESS_TOKEN` in the backend root `.env` and
`daemon-python/.env`. It is required for registry, heartbeat, command, result,
and confirmation traffic. Supply `BACKEND_TOKEN` for ordinary Python
backend/GPT requests. See the [daemon credential guide](../daemon-python/README.md#minimal-core-configuration)
for the separate `/system-state` bearer.

## Run locally
Backend:
```bash
npm run build
npm start
```

Backend with rebuild on every run:
```bash
npm run dev
```

Dedicated async worker, after `npm run build`, when `DATABASE_URL` and `OPENAI_API_KEY` are configured:
```bash
npm run start:worker
```

`npm run start:worker` is not a read-only health check. It initializes database state, writes worker heartbeat state, and can claim queued jobs from the configured database. Point it only at an intentionally selected local/test database and queue.

Optional daemon:
```bash
cd daemon-python
python -m arcanos.cli
```

Run the daemon in a separate terminal. Return to the repository root before
running the npm commands below. The TypeScript CLI and Python daemon both
provide an `arcanos` executable; [CLI overview](CLI_OVERVIEW.md) distinguishes
their invocation paths.

Validation:
```bash
curl http://localhost:3000/healthz
curl http://localhost:3000/readyz
curl http://localhost:3000/api/test
```

These requests inspect a deliberately started local service; they are not
offline tests. `/healthz` and `/health` report public registry/lifecycle
snapshots in the normal app. `/readyz` reports activation readiness. Check
queue-slot readiness, synchronized Notion authority, and protected-generation
eligibility through their respective operational surfaces.
Application and worker startup can initialize schema and persistent state; use
an intentionally selected local/test database, never an inherited remote target.

An authenticated passive self-heal check, when the optional control-plane
identity is configured:

```bash
curl -H "Authorization: Bearer ${ARCANOS_CONTROL_PLANE_ACCESS_TOKEN}" \
  http://localhost:3000/api/self-heal/runtime
```

## Common commands
```bash
npm run build:packages
npm run build
node scripts/run-jest.mjs --testPathPatterns=<pattern> --coverage=false
npm run test:unit
npm run type-check
npm run lint
npm run validate:railway
npm run validate:backend-cli:offline
```

For documentation-only changes, from the repository root:

```bash
npm run docs:check
npm run docs:links -- --local-only
git diff --check
```

The first two perform static documentation/index and local link checks. They
do not execute the API examples or contact providers. Review relevant untracked
documentation separately, since the built-in discovery uses tracked Markdown.
There is no root documentation-site build or Markdown formatting command.

Use `npm run build:packages` before full backend validation whenever `packages/*`, protocol schemas, or package exports changed.

### Model-policy end-to-end fixtures

Run `npm run test:model-policy:e2e` to build the backend and verify model policy
through the compiled HTTP app, the installed OpenAI SDK, and the Trinity writing
pipeline. After a current build, `npm run test:model-policy:app:e2e` runs only the
compiled app scenarios; CI runs this command after its build step.

The app scenarios use fresh child processes and temporary state directories.
They retain the real preflight, routes, middleware, and unconfigured Redis
lifecycle, while replacing dependency initialization and background activation
with local fixtures. They verify diagnostics, readiness transitions, missing
authority HTTP 503 responses, invalid-authority startup rejection, and conflicting
override HTTP 400 responses with zero provider requests. A positive vision
request traverses the complete compiled app and real SDK, returning the matching
fine-tune reply and usage from one loopback HTTP provider request. `FORCE_MOCK=true` skips
the startup provider probe; an accepted synthetic key ensures the tested prompt
route reaches policy admission rather than its missing-key mock response.

The transport and Trinity suites use a bounded HTTP provider on an ephemeral
IPv4 loopback port. They verify serialized model IDs, reply identity, structured
reasoning, usage, recovery, and SSE cancellation through the real SDK. These
fixtures prove local application and transport contracts, not live provider
availability, model quality, database or queue behavior, or deployed acceptance.

For an authorized Railway preview, the separate sealed
`GET /models/generative-contract` fixture exercises the same production role
and raw reply-identity primitives with fixed synthetic inputs. The reviewed
exact-head native verifier checks its complete report, proof version, readiness,
and worker/query/method denials over HTTPS. Follow the maintained
[preview lifecycle](RAILWAY_DEPLOYMENT.md#configuration) to obtain and attest
the exact hosts before executing its paired network flags. This served component
proof supplements the app/SDK/Trinity fixtures; it does not run a live provider.

## Repository agent skills

Codex can discover the shared workflows in `.agents/skills/` when working in
this repository. Invoke one by name, such as `$arcanos-validation`, or describe
the matching task. Each workflow rechecks current repository instructions and
source and preserves the authorization already given for the task.

- [PR blocker review](../.agents/skills/arcanos-pr-blocker-review/SKILL.md): inspect code, CI, review threads, and merge readiness at the current PR head.
- [Validation](../.agents/skills/arcanos-validation/SKILL.md): select relevant local checks and report passed, failed, and skipped results.
- [Protocol changes](../.agents/skills/arcanos-protocol-change/SKILL.md): coordinate schemas, TypeScript/Python consumers, tests, and documentation.
- [Safe worktree synchronization](../.agents/skills/arcanos-safe-worktree-sync/SKILL.md): align a checkout with its remote while preserving local work and other worktrees.
- [Preview verification](../.agents/skills/arcanos-preview-verification/SKILL.md): verify an authorized isolated Railway preview and its scoped teardown.

## Deploy (Railway)
Local workflow should pass before Railway deploy:
```bash
npm run validate:railway
```
Then follow `RAILWAY_DEPLOYMENT.md`.

## Troubleshooting
- Backend won't start: check `PORT`, `.env` loading, and the startup error in the terminal.
- Daemon exits immediately: set the `BACKEND_URL` or `BACKEND_TOKEN` that it names in the daemon `.env`. Routing modes that can use a local model also need `OPENAI_API_KEY`.
- Daemon registry/heartbeat/command calls fail: verify `BACKEND_URL` and that
  both processes have the same valid `ARCANOS_DAEMON_ACCESS_TOKEN`. Generic
  GPT/backend failures may separately require `BACKEND_TOKEN`.
- Worker exits with database bootstrap errors: configure `DATABASE_URL` or the full `PG*` connection set. The current resolver returns no candidates when only `DATABASE_PRIVATE_URL`/`DATABASE_PUBLIC_URL` is set; see the source/configuration discrepancy in [Configuration](CONFIGURATION.md).
- Docker Compose note: `docker-compose.yml` builds the Railway-style image for `arcanos-core`, but the service definition does not set `ARCANOS_PROCESS_KIND`. If you use Compose before that config is repaired, set `ARCANOS_PROCESS_KIND=web` for the API container or use the direct `npm run build && npm start` flow above.

## References
- `../README.md`
- `CONFIGURATION.md`
- `RAILWAY_DEPLOYMENT.md`
- `../daemon-python/README.md`
