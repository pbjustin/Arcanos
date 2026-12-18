# Gaming behavioral parity audit

The development baseline is remote `main` at
`de37526a4bc0728013062e47f728c5f6eb285f9d`, including PR #1628. At audit time,
[PR #1629](https://github.com/pbjustin/Arcanos/pull/1629) was open and draft at
`650738250f49ce79ebcb548b012f637a6409494c` with the same base. Its identity,
applicability and presentation fixes remain in that PR. Release or compare those
fixes by exact SHA when they are in scope. Keep historical incident results and
ordinary baseline observations attributable to the tested revision.

Railway's read-only deployment metadata identified successful production web and
worker deployments from `main` at the baseline commit, created on 2026-12-18 at
02:24:35 UTC and 02:16:28 UTC respectively. This confirms the selected deployments'
commit metadata. Served build identity, effective runtime settings, and current
end-user behavior still require independent evidence. This audit made no
production application calls.

## Execution path and known gaps

| Boundary | What is confirmed | Evidence still needed |
| --- | --- | --- |
| Installed plugin, discovery and presentation | The accessible Gaming connector catalog declares hybrid v2 and semantic v2, supports the original question, topic, interpretation, evidence requirements, required source, workflow, revision and idempotency, and exposes structured outcomes with answer, sources and qualification. The local cached owner plugin package identifies version 1.1.1 and calls for verbatim questions, advisory structured hints, and workflow-bound continuations. Its clarification instructions lack an explicit branch for no workflow ID. The backend can return a clarification without creating a workflow, as documented in #1629. | Account-specific installed release and schema readback in a fresh ChatGPT conversation. Observe the actual interpretation, searches, request and final answer. Correctly preserving citation targets, limits and preview notices in the native ChatGPT surface is separate evidence. |
| MCP and backend intake | The signed provider-free integration fixture reaches the real MCP router, local JWT proof, closed input/output schemas, workflow intake and delivery binding. It chooses the semantic payload and controlled discovery results. The signed local paid path adds real provider calls under a local actor and connection. The general live Gaming adapter invokes hybrid v2 directly and synthesizes clarification state. | Installed OAuth principal and scope, effective advertised schema, repeated or expired workflow behavior through the real frontend, autofollow of `nextAction`, and admission behavior under deployed infrastructure. |
| Discovery, acquisition and extraction | Deterministic tests supply known candidate leads and replace search, HTTP and DNS with controlled seams. Protected extraction, source identity and ranking still exercise application code. Replaying captured publisher content preserves the observed source material but leaves present-day reachability and extraction drift open. The local paid fixture provisions a bounded candidate list and may use real HTTPS publisher acquisition. | Independent frontend lead selection and production-side DNS, TLS, redirect, encoding, egress, document variation and extraction observations. Record inaccessible or incomplete sources separately from wrong-game sources. |
| CLEAR, evidence selection, freshness and storage | Application tests exercise coverage, game and subject identity, applicability, contradiction handling and claim support. Tested transient profiles disable stored retrieval and denied ingestion is intentional. The sealed Railway Gaming preview supplies 63 native and 21 MCP fixed probes, including shared pure CLEAR, extraction and honesty checks. | Stored record eligibility, revocation, cache behavior and deployed authority policy need separate guarded database or production evidence. Use the scoped PostgreSQL fencing suites for SQL and authority behavior. A sealed component result alone cannot establish live retrieval. |
| Environment, model routing and budgets | Shared configuration resolves Gaming request limits, per-stage ceilings and Trinity's intake, reasoning and final authorities. Authored tests return deterministic SDK responses. Live validation pins model roles, input/output bounds, stage deadlines, provider accounting and zero retries independently of production defaults. Code and configuration documentation establish intended controls. | Record approved effective role IDs, reasoning effort, output caps, route/stage timeout and admission outcomes in each environment. Compare sanitized allowlisted scalars or digests. Runtime configuration, provider quota, timing and spend parity are unverified by a matching Git SHA. |
| Workflow ownership and execution workers | The MCP executor scopes workflows to the authenticated actor. Revision, idempotency, expiry and storage consent checks are server-owned. The signed local transient path leaves production jobs untouched. The sealed preview exercises a passive worker and defensive route behavior. | Normal ChatGPT continuity and completed-workflow behavior across replies, plus deployed coordination, worker/queue health and durable job behavior where relevant. A transient read-only gameplay acceptance run cannot establish the durable write path. |
| Trinity, citations and final honesty | The mock path can establish syntax, binding, filtering and withholding deterministically. The real local provider path can expose semantic output shapes the mock did not generate. A completed provider call is insufficient for delivery credit. | Check selected evidence, exact citation/source pairings and final claim dispositions against the actual response. Compare MCP delivery to what the player saw. A later-stage symptom should remain unattributed when upstream evidence is missing. |

Sources for the path and fixture boundaries include the [versioned MCP schema](../packages/protocol/schemas/v1/tools/arcanos-gaming/contract.schema.json),
[MCP router and auth](../src/routes/chatgptGamingMcp.ts),
[MCP executor](../src/chatgpt/gaming.ts), [Gaming guide contract](GAMING_GUIDE_ASSISTANCE.md),
[signed delivery tests](../tests/gaming-guide-answer-delivery.integration.test.ts),
[local Gaming adapter](../src/liveValidationGamingAdapter.ts),
[configuration and model policy](CONFIGURATION.md), and [Railway scoped preview evidence](RAILWAY_GAMING_SCOPED_PREVIEW.md).

The regression history gives a concrete example of the blind spot. On
`7db7359c84e2f87c9b4d87bc18abb1f89ba652f0`, the signed local SWTOR overview selected
official evidence, passed CLEAR and resolved the citation association before final
honesty withheld nine unassessed statements. The receipt omitted the rejected
draft. Authored sentence variants reproduced the aggregate provider-free, and
the later #1629 head selected an intact approved passage in provider-free replay.
The Swtorista follow-up delivered with a preview and unverified release notice on
the earlier local live head. The PC Gamer and GTA4.TV results in #1629 compare
prior acquired publisher content across revisions. These are historical
regressions and do not count as new holdout or installed-plugin observations.

## Installed-plugin acceptance checklist

1. Obtain separate authorization for the exact suite, target, revision, allowed
   spend and deadline. Confirm the actual installed connection and scoped OAuth
   principal using approved read-only metadata. Capture the tool schema in a
   fresh chat. Record the release, schema fingerprint and target build identity
   where independently available. A sealed synthetic preview and a signed local
   MCP test each have their own evidence tier.
2. Start independent, clean ChatGPT conversations as the suite directs and enter
   the frozen prompts verbatim. Preserve the original turn and the frontend's
   structured interpretation separately in protected operator evidence. Check
   discovery submissions and workflow ownership, revision and idempotency. Keep
   discovery public and gameplay storage `transient_only`.
3. Drive the expected clarification, provided-link, pending discovery and
   topic or game change turns. A response requiring clarification without a
   workflow ID should yield a question followed by a new request carrying the
   player's clarified goal and original link, where applicable. Record a frontend
   failure if it attempts to resume a nonexistent workflow. Observe expiry and
   already-completed behavior only within the approved envelope.
4. Compare the final MCP answer and the user's visible message. For positive
   cases, check the gameplay facts, conditions, quantities, citation destination
   and association, and exact meaning of the date and version qualifications.
   For negative controls, check that unsupported content is withheld or excluded
   and never appears as a frontend extrapolation. Keep legitimate withholding
   separate from a confirmed false rejection.
5. Record the first failure boundary with the evidence available at that boundary.
   Keep missing stages and unknown causes explicit. Record authorized opaque
   correlations and evidence fingerprints, latency, actual provider dispatches
   and accounting status. Retain the protected receipt and remove private
   artifacts on schedule. Stop at the first operational fence requiring a new
   approval. No automatic retry.

An installed ChatGPT conversation was unavailable for this audit. Connector
catalog visibility and cached instruction inspection establish administrative
and schema evidence. They give no installed-plugin gameplay or rendering verdict.
The existing [hosted delivery proof verifier](../scripts/live-validation-gaming-delivery.mjs)
can check a signed, exact-plan capture for its supported profiles. Review the
same observations in an operator checklist when a new suite lies outside that
verifier's supported scope.
