# Arcanos documentation

This is the navigation map for tracked Arcanos documentation. Start with the
[repository overview](../README.md), then use the canonical guide for the
subsystem you are changing.

Current source, executable configuration, tests, and required CI workflows take
precedence over prose. See [Documentation maintenance](DOCUMENTATION.md) for
ownership, lifecycle, consolidation, and validation rules.

## Lifecycle

| Label | Use |
| --- | --- |
| Canonical | Maintained source of truth for a current workflow or subsystem. |
| Companion | Focused detail that supplements a canonical guide. |
| Docs-as-contract | Tests or validators consume the path or content; coordinate changes. |
| Design-only | Proposal or local-only gate, not proof of implementation or authorization. |
| Generated | Rebuild from source rather than editing by hand. |
| Historical | Dated evidence or snapshot; revalidate before operational use. |

## Start here

| Goal | Guide |
| --- | --- |
| Understand the system | [Architecture](ARCHITECTURE.md) |
| Install and run locally | [Local runbook](RUN_LOCAL.md) |
| Configure the backend | [Configuration](CONFIGURATION.md) |
| Find a supported HTTP surface | [API](API.md) |
| Find a Custom GPT or ChatGPT plugin | [Integration inventory](CUSTOM_GPTS.md) |
| Work across packages | [Workspace packages](WORKSPACE_PACKAGES.md) |
| Change a protocol or schema | [Schema and protocol guide](SCHEMA_PROTOCOL_GUIDE.md) |
| Work on PostgreSQL or migrations | [Database and migrations](DATABASE_MIGRATIONS.md) |
| Deploy or roll back on Railway | [Railway deployment](RAILWAY_DEPLOYMENT.md) |
| Diagnose a local problem | [Troubleshooting](TROUBLESHOOTING.md) |
| Contribute a change | [Contributing](../CONTRIBUTING.md) |
| Work as a repository agent | [Agent instructions](../AGENTS.md) |
| Choose a script and understand its effects | [Scripts guide](../scripts/README.md) |

## Canonical engineering guides

- [API](API.md) — primary supported HTTP surfaces and contracts.
- [Architecture](ARCHITECTURE.md) — repository map, routing planes, jobs, and
  runtime topology.
- [CI/CD](CI_CD.md) — required workflows and environment separation.
- [Gaming exact-commit CI](GAMING_EXACT_COMMIT_CI.md) — companion contract for
  owner-authorized mocked source verification and its isolation limits.
- [Configuration](CONFIGURATION.md) — environment variables and defaults.
- [Database and migrations](DATABASE_MIGRATIONS.md) — schema ownership and
  safe migration workflow.
- [Documentation maintenance](DOCUMENTATION.md) — documentation ownership and
  lifecycle policy.
- [OpenAI Responses and tools](OPENAI_RESPONSES_TOOLS.md) — adapter boundaries,
  tool continuations, retention, retries, and tracing.
- [Railway deployment](RAILWAY_DEPLOYMENT.md) — build, launcher, health,
  approval, deploy, and rollback behavior.
- [Local runbook](RUN_LOCAL.md) — backend, worker, and optional daemon setup.
- [Schema and protocol guide](SCHEMA_PROTOCOL_GUIDE.md) — TypeScript-owned
  protocol and ActionPlan contract families.
- [Troubleshooting](TROUBLESHOOTING.md) — focused local diagnostics.
- [Workspace packages](WORKSPACE_PACKAGES.md) — package ownership, exports, and
  validation.

## Runtime, CLI, and product guides

| Document | Lifecycle | Scope |
| --- | --- | --- |
| [Arcanos Gaming Custom GPT](ARCANOS_GAMING_CUSTOM_GPT.md) | Docs-as-contract | Builder instructions and OpenAPI contract expectations. |
| [Gaming guide assistance](GAMING_GUIDE_ASSISTANCE.md) | Companion | Player context, guide intake, lexical retrieval, spoiler/depth policy, and deterministic evaluation. |
| [Gaming evidence delivery integration](GAMING_1631_INTEGRATION.md) | Acceptance report | Combined CLEAR and Trinity evidence validation, frozen results, and merge order. |
| [Gaming behavioral parity audit](GAMING_BEHAVIORAL_PARITY_AUDIT.md) | Companion | Verified execution boundaries and gaps across local, preview, production, and installed Gaming. |
| [Gaming behavioral baseline](GAMING_BEHAVIORAL_BASELINE.md) | Companion | Frozen provider-free comparison, public source observations, and remaining release gates. |
| [Gaming identity beyond the registry](GAMING_UNIVERSAL_IDENTITY.md) | Companion | Acquired full-title identity, source-local aliases, unfamiliar-game evidence, and synthetic verification boundaries. |
| [Gaming source acquisition](GAMING_SOURCE_ACQUISITION.md) | Companion | URL admission, protected redirects, provenance, and acquisition limits. |
| [Gaming discovery recovery](GAMING_DISCOVERY_RECOVERY.md) | Companion | Backend selection and coverage, v1/v2 compatibility, bounded recovery and proposed frontend rollout. |
| [Gaming structured evidence](GAMING_STRUCTURED_EVIDENCE.md) | Companion | Bounded table/list/JSON extraction, claim sufficiency, provenance, refresh, and regression evidence. |
| [Gaming semantic evidence validation](GAMING_SEMANTIC_EVIDENCE_VALIDATION.md) | Companion | How evidence is read, answers are reviewed twice and replies are checked before a Gaming answer is delivered: delivery lanes, admission, modes and rollback, limits, threat model, and known limitations. |
| [Backstage Booker Custom GPT](BACKSTAGE_BOOKER_CUSTOM_GPT.md) | Docs-as-contract | End-user workflow, scoped Notion continuity queries, mandatory CLEAR-guided generation, simulation, protected exact reads, approval-gated canon writes, Builder setup, rotation, and rollback. |
| [Backstage Booker GPT Builder instructions](BACKSTAGE_BOOKER_GPT_BUILDER_INSTRUCTIONS.md) | Docs-as-contract | Copy-ready protected-authority and no-local-fallback instructions for the live GPT Builder. |
| [MCP server](ARCANOS_MCP_SERVER.md) | Companion | Current MCP transports, tools, principals, and gates. |
| [CEF hardening controls](cef-hardening-controls.md) | Companion | CEF dispatch and validation controls. |
| [CLEAR 2.0](CLEAR_METHOD_2_0.md) | Companion | ActionPlan CLEAR scoring/decision behavior and the separate Backstage Booker generation policy. |
| [TypeScript CLI overview](CLI_OVERVIEW.md) | Canonical | `@arcanos/cli` commands and transports. |
| [Custom GPTs and ChatGPT plugins](CUSTOM_GPTS.md) | Canonical | Integration entry points, lifecycle, and Builder workflows. |
| [Execution contract](execution_contract.md) | Companion | Compact execution invariants. |
| [Fine tuning](FINE_TUNING.md) | Companion | Dataset and checkpoint workflow. |
| [Async documentation workflow](GPT_ASYNC_DOCUMENTATION_WORKFLOW.md) | Companion | Maintained job and diagnostics baseline, also the allowlisted target for CLI-generated proposals. |
| [GPT fast path](GPT_FAST_PATH.md) | Companion | Inline prompt-generation behavior and fallback. |
| [GPT Access gateway](gpt-access-gateway.md) | Canonical | Protected control-plane API, dispatch, scopes, and safety. |
| [GPT client identity registry](GPT_CLIENT_IDENTITY.md) | Canonical | Registered authenticated clients, model-identity assurance, durable queue provenance, telemetry, and the Booker OAuth adapter. |
| [Local-agent capability bridge](LOCAL_AGENT_CAPABILITY_BRIDGE.md) | Canonical | Protected TypeScript-to-Python execution protocol, local setup, and preview verification. |
| [iPhone voice client](../clients/ios/README.md) | Canonical | Swift edge client, Siri/App Intents, local inference, Gateway contract derivation, confirmation, and pairing prerequisite. |
| [Memory backend](MEMORY_BACKEND_USAGE.md) | Canonical | Persistence semantics and safe usage. |
| [Predictive self-healing](PREDICTIVE_SELF_HEALING.md) | Companion | Predictive healing configuration and execution. |
| [Productivity system](PRODUCTIVITY_SYSTEM.md) | Canonical | Conversational productivity capability contracts, lifecycle rules, and persistence. |
| [Self reflections](SELF_REFLECTIONS.md) | Companion | Reflection and feedback persistence. |
| [Solo operator runtime](SOLO_OPERATOR_RUNTIME_GUIDE.md) | Canonical | Operator-facing runtime and authentication guide. |
| [Trinity pipeline](TRINITY_PIPELINE.md) | Companion | Writing-plane generation, context preservation, model lanes, and final output budgets. |
| [Web search agent](WEB_SEARCH_AGENT.md) | Companion | Retrieval and evidence handling. |

The Python daemon has its own canonical
[README](../daemon-python/README.md). The TypeScript and Python executables can
both be installed as `arcanos`; their guides explain unambiguous invocation.

### ChatGPT migration records

- [Private Core plugin](chatgpt-migration/core/README.md) — original GPT
  coexistence, hosted and Work receipts, OAuth renewal, promotion and retirement.
- [Gaming](chatgpt-migration/gaming/README.md), [Tutor](chatgpt-migration/TUTOR_MIGRATION.md),
  and [Booker](chatgpt-migration/booker/README.md) — product-specific contracts
  and acceptance evidence.
- [Four-GPT foundation inventory](chatgpt-migration/INVENTORY.md),
  [connection decision](chatgpt-migration/ARCHITECTURE.md),
  [authentication](chatgpt-migration/AUTHENTICATION.md), and
  [platform/client evidence](chatgpt-migration/PLATFORM.md).

## Operations and resilience

| Document | Lifecycle | Scope |
| --- | --- | --- |
| [Railway rationale](RAILWAY_RATIONALE.md) | Companion | Why Railway is the preferred target and when to reconsider. |
| [Production Git identity](PRODUCTION_GIT_PROVENANCE.md) | Runbook | Build SHA propagation, independent Git source proof, trust limits, and Railway configuration follow-up. |
| [Startup resilience](STARTUP_RESILIENCE.md) | Canonical | Listener, dependency lifecycle, and health semantics. |
| [Redis resilience runbook](REDIS_RESILIENCE_RUNBOOK.md) | Canonical | Redis outage diagnosis and recovery boundaries. |
| [Local-agent preview E2E report](PREVIEW_E2E_REPORT.md) | Historical | Dated isolated-preview deployment, security, test, confirmation, and teardown evidence. |
| [PR 1408 merge readiness](MERGE_READINESS.md) | Historical | Consolidated seven-reviewer production-readiness decision, validation evidence, residual risks, and merge recommendation. |
| [Railway Redis lifecycle preview](RAILWAY_REDIS_LIFECYCLE_PREVIEW.md) | Design-only / approval-gated | Isolated preview proof procedure; not routine validation or deployment authority. |
| [Railway stacked draft preview](RAILWAY_STACKED_DRAFT_PREVIEW.md) | Disabled / owner-gated | Immutable Gaming draft-stack admission, isolated sealed services, threat model, and activation prerequisites. |
| [Gaming scoped preview](RAILWAY_GAMING_SCOPED_PREVIEW.md) | Offline / hosted disabled and owner-gated | Frozen Gaming's fixed 84-case offline scope; trusted artifact provenance, kernel egress boundary and verified hosted cleanup prerequisites. |
| [Backend evaluation](BACKEND_EVALUATION.md) | Companion | Versioned domain rubrics, provider-free baseline comparisons, Authority checkpoints, and holdout governance. |
| [Behavioral acceptance](BEHAVIORAL_ACCEPTANCE.md) | Companion | Matched behavioral cohorts, stage attribution, measured denominators, and tier-specific release gates. |
| [Live behavioral acceptance](BEHAVIORAL_ACCEPTANCE_LIVE.md) | Companion | Bounded paired live proposal and operator checklist for installed Gaming. |
| [Live PR validation](LIVE_VALIDATION.md) | Companion / deployment-gated | Single isolated Railway service, exact-SHA build/readiness proof, versioned Gaming acceptance, bounded paid calls and one-time validation key binding. |
| [PR 1528 simplification audit](LIVE_VALIDATION_PR1528_AUDIT.md) | Audit | Complete original-diff classification, deliberately removed supervisor/mTLS path, preserved controls and redacted historical scanner triage. |

Operational prose does not authorize live probes, deployments, restarts,
variable changes, database access, or provider calls.

## GPT-OSS local runtime and private-serving design

GPT-OSS documentation describes a local controlled runtime plus design-only
private-serving gates. It does not prove public serving, production readiness,
Custom GPT readiness, or authorization to connect to live infrastructure.

### Local runtime

- [Local runtime guide](GPTOSS_LOCAL_RUNTIME.md)
- [Runtime architecture](GPTOSS_RUNTIME_ARCHITECTURE.md)
- [Database governance](GPTOSS_DB_GOVERNANCE.md)
- [Railway bridge](GPTOSS_RAILWAY_BRIDGE.md)

### Private-serving boundary and operations

- [Private endpoint contract](GPTOSS_PRIVATE_ENDPOINT_CONTRACT.md)
- [Private-serving boundary](GPTOSS_PRIVATE_SERVING_BOUNDARY.md)
- [Threat model](GPTOSS_PRIVATE_SERVING_THREAT_MODEL.md)
- [Private-serving runbook](GPTOSS_PRIVATE_SERVING_RUNBOOK.md)
- [Operations readiness](GPTOSS_PRIVATE_SERVING_OPERATIONS_READINESS.md)
- [Incident response](GPTOSS_PRIVATE_SERVING_INCIDENT_RESPONSE.md)
- [Go/no-go checklist](GPTOSS_PRIVATE_SERVING_GO_NO_GO_CHECKLIST.md)
- [Final readiness review](GPTOSS_PRIVATE_SERVING_FINAL_READINESS_REVIEW.md)
- [Phase 6 entry criteria](GPTOSS_PHASE6_IMPLEMENTATION_ENTRY_CRITERIA.md)
- [Production no-go checklist](GPTOSS_PRODUCTION_NO_GO_CHECKLIST.md)

### Durable replay, keys, and rate limiting

- [Durable replay store design](GPTOSS_DURABLE_REPLAY_STORE_DESIGN.md)
- [Durable replay implementation plan](GPTOSS_DURABLE_REPLAY_STORE_IMPLEMENTATION_PLAN.md)
- [Durable replay implementation readiness](GPTOSS_DURABLE_REPLAY_IMPLEMENTATION_READINESS.md)
- [Durable replay security review](GPTOSS_DURABLE_REPLAY_SECURITY_REVIEW.md)
- [Durable replay rollback plan](GPTOSS_DURABLE_REPLAY_ROLLBACK_PLAN.md)
- [Production key-management design](GPTOSS_PRODUCTION_KEY_MANAGEMENT_DESIGN.md)
- [Key-rotation runbook](GPTOSS_KEY_ROTATION_RUNBOOK.md)
- [Durable rate-limit design](GPTOSS_DURABLE_RATE_LIMIT_DESIGN.md)
- [Rate-limit runbook](GPTOSS_RATE_LIMIT_RUNBOOK.md)

Most private-serving documents are docs-as-contract and are consumed by
validators or tests. Preserve their paths unless the corresponding validators
and tests are intentionally migrated.

## Security and execution contracts

These documents combine normative rules with dated decision evidence. Read
their lifecycle notes before treating present-tense snapshot statements as
current topology.

- [ActionPlan execution ownership](security/action-plan-execution-ownership-contract.md)
- [ActionPlan lifecycle](security/action-plan-lifecycle-contract.md)
- [ActionPlan migration-attempt history](security/action-plan-migration-attempt-history.md)
- [Arcanos Core advisory bridge](security/arcanos-core-advisory-bridge.md)
- [CLEAR decision contract](security/clear-decision-contract.md)
- [Credential verification](security/credential-verification-contract.md)
- [Local-agent bridge security review](security/LOCAL_AGENT_CAPABILITY_BRIDGE_SECURITY_REVIEW.md)

Migration-local implementation notes live beside their artifacts under
[migrations/](../migrations/).

## Generated indexes, current audits, and historical evidence

- [Backend TypeScript index](BACKEND_INDEX.md) — generated by
  `npm run reindex`.
- [Python CLI index](CLI_AGENT_INDEX.md) — generated by `npm run reindex`.
- [Dated audits](audits/) — current audit dashboards may live beside historical
  evidence, proposals, incident reviews, and approval records; each audit must
  label its own authority and lifecycle.
- [2026-04-29 refactor audit](audits/reusable-code/2026-04-29/refactor-audit.md)
  — relocated baseline snapshot retained only as historical evidence.
- [2026-07-28 repository-health audit](audits/repository-health/2026-07-28/progress.md)
  — dashboard at its recorded reconciliation cutoffs, not a continuously
  refreshed statement of this checkout or live PR/deployment state. Its dated
  source, review, CI and production observations retain their original bounds.
  Arcanos Gaming PRs #1425/#1426 are excluded from that audit lineage. It has separate
  [findings register](audits/repository-health/2026-07-28/findings.md),
  [evidence](audits/repository-health/2026-07-28/evidence.md), and
  [historical narrative](audits/repository-health/2026-07-28/history-through-2026-07-31.md)
  companions.
- [Governance](../governance/README.md) — consolidated self-improvement
  versioning, branch-protection, rollback, and evidence policy.
- [Deprecation register](../DEPRECATION.md) — compatibility and removal
  candidates; dates alone never authorize deletion.

## External references

- [OpenAI API documentation](https://platform.openai.com/docs)
- [OpenAI Node SDK](https://github.com/openai/openai-node)
- [OpenAI Python SDK](https://github.com/openai/openai-python)
- [Railway documentation](https://docs.railway.com/)
- [Railway CLI documentation](https://docs.railway.com/develop/cli)
