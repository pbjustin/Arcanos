# Arcanos Deprecation Register

Status: active register
Last reviewed: 2026-12-04 (source at `188d0bf95fe558c078f29150291fee649d78ac19`)

This file tracks legacy, compatibility, and deletion-candidate code. Nothing listed here is approved for immediate source deletion unless `status` explicitly says `delete approved` and the evidence columns are complete.

## Policy

- Do not delete code based only on appearance, age, or naming.
- Every deletion requires import, route, runtime, test, or owner evidence.
- Prefer deprecate, quarantine, and monitor before removing behavior.
- Protected, privileged, queue, worker, GPT access, and OpenAI paths require reviewer approval before removal or rewrite.

## Register

The previous target dates were planning estimates. Their expiration grants no
removal authority. Where repository evidence shows retention but current user
or deployment usage is unknown, the status below remains pending that evidence.

| Surface | Current behavior and migration path | Disposition and evidence needed |
| --- | --- | --- |
| `legacy/` | Historical Python CLI and agent core. A tracked import search found no active production imports from the maintained runtimes. Current entry points and packages live under `daemon-python/`, `packages/cli/`, and `packages/protocol/`. | **Archived source retained.** Unpublished callers and local imports are unverified. Recheck imports, packaging, CLI contracts, and owner approval before removal. |
| `/brain` | Deprecated ask compatibility route. Its normal ingress returns HTTP 410 by default. A normalized `ASK_ROUTE_MODE=compat` enables the old path. New generation uses `/gpt/:gptId`; control reads have dedicated endpoints. [Mode resolver](src/shared/http/gptRouteHeaders.ts) · [Route](src/routes/ask/index.ts) | **Opt-in compatibility retained.** Confirm caller telemetry and compatibility tests, then obtain an owner decision before removal. |
| `/api/arcanos/ask` | Independently registered compatibility envelope. It serves its compatibility path even when `/brain` is gone and emits deprecation metadata. [Route](src/routes/api-arcanos.ts) | **Deprecated and active in source.** Verify legacy callers and preserve envelope regression coverage before any approved withdrawal. |
| `legacyGptCompat` and `legacyRouteAdapters` | Active adapters for compatibility consumers, including `arcanos`, `ai-endpoints`, and `modules`. [Dispatcher](src/routes/_core/legacyGptCompat.ts) · [Adapters](src/routes/_core/legacyRouteAdapters.ts) | **Intentionally retained.** Require import and route inventory, caller evidence, and dispatch regression coverage before removal. |
| `Procfile` | Historical process entry points launch compiled web and worker code directly. Railway and the container use the integrity wrapper and explicit process role. [Historical entry points](Procfile) · [Railway IaC](.railway/railway.ts) | **Historical entry point retained.** Get owner confirmation of all launch paths before a deletion decision. |
| `src/middleware/confirmGate.ts`, `src/middleware/capabilityGate.ts` | Re-export the transport implementations. Compatibility tests still import the old paths. [Confirmation shim test](tests/confirmGate-oneTimeToken.test.ts) · [Capability shim test](tests/capability-gate.test.ts) | **Compatibility imports retained.** Confirm external users and migrate covered imports only under a reviewed removal plan. |
| Python `request_gpt_job_status` and `request_gpt_job_result` | Retained names use the canonical `/jobs/:id` and `/jobs/:id/result` paths with a job-specific `x-arcanos-job-read-token`. [Python client](daemon-python/arcanos/backend_client/chat.py) | **Transport migration complete.** Keep exact-job capability and negative route tests for these compatibility names. |
| Worker runtimes | The root PostgreSQL worker claims durable jobs. The optional in-process worker runtime, separate `workers/` workspace, and standalone BullMQ/Redis runtime have distinct entry points and ownership. [Architecture](docs/ARCHITECTURE.md) · [Workspace runtimes](docs/WORKSPACE_PACKAGES.md) | **Coexistence retained.** Any consolidation needs caller/deployment evidence and worker verification. |
| `src/server/bootstrap.ts` | Exports historical GPT5 worker registration. Normal server startup enters `src/start-server.ts` and calls `startServer`; a tracked search found no import of the old bootstrap entry. [Old bootstrap](src/server/bootstrap.ts) · [Current entry](src/start-server.ts) | **Unused in reviewed startup graph.** External users and removal approval remain unverified. |
| Missing-target npm aliases and retired probe | Some aliases remain in the root manifest but point to absent targets. The unsafe root probe was retired. The scripts guide lists affected commands. [Known unavailable targets](scripts/README.md#known-unavailable-package-script-targets) | **Unavailable commands.** Their presence in the manifest conveys no support. Repairs or removals require separate review. |
| Legacy fine-tuned authority | Default service authority remains a configured fine-tune. The GPT-6.1 Sol replacement is opt-in with its behavioral profile. Rollback uses the retained legacy configuration. [Authority configuration](docs/CONFIGURATION.md#gpt-61-sol-authority-migration) | **Supported authority path.** Retirement requires approval and effective-role evidence. |
| Original Custom GPT and superseded instructions | The original Core GPT coexists with its private MCP package. Pinned Gaming profiles and historical Tutor/Booker instructions retain their version-specific scope. [Integration inventory](docs/CUSTOM_GPTS.md#integration-inventory) · [Core retirement gate](docs/chatgpt-migration/core/README.md#custom-gpt-retirement-gate) | **Coexistence and historical evidence preserved.** Current installed parity and retirement approvals remain separate. |

## Deletion Evidence Checklist

- No production import or only explicit deprecated imports remain.
- No registered route depends on the module.
- No package script, Railway config, Dockerfile, Procfile, or runtime entrypoint depends on it.
- Tests prove replacement behavior.
- Logs or owner review confirm no active caller where runtime evidence is required.
- Reviewer/Critic approval exists for auth, queue, worker, OpenAI, GPT access, and control-plane changes.

## References

- [Reusable-code refactor audit](docs/audits/reusable-code/2026-04-29/refactor-audit.md)
