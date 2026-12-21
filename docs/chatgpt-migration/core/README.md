# ARCANOS Core private plugin migration

The private plugin uses the backend binding `arcanos-core` → `ARCANOS:CORE`.
[PR #1608](https://github.com/pbjustin/Arcanos/pull/1608) merged at
`58727b20c1eed3723f3f1e9acda541c8de9a8c52` with the same Git tree as its reviewed
head `323f265e09e42e3d908cbf681ff5bda17030683f`. The original Custom GPT,
GPT Access Actions and stdio advisory bridge remain available on their existing
entry points. Core MCP is opt-in. Production rollout acceptance and Custom GPT
retirement approval remain open.

## Source changes and rollout evidence

| Merged change | Implemented behavior | Verification boundary |
| --- | --- | --- |
| [#1608](https://github.com/pbjustin/Arcanos/pull/1608), [#1609](https://github.com/pbjustin/Arcanos/pull/1609) | Private Core resource, owned sessions and continuation, encrypted storage, confirmation-gated notes, and the receipt-presentation skill correction. | Transport and database fixtures plus the dated preview, hosted completion and Work observations below. The open acceptance cases still apply. |
| [#1610](https://github.com/pbjustin/Arcanos/pull/1610) | Protected queued Core gives structured reasoning the audit-safe original request alongside intake. The final lane reconciles the answer and caveats against that request. Both honesty passes preserve exact attributed observations and reject unsupported independent verification or execution. | Local SDK/provider fixtures and a PostgreSQL fixture. Historical Railway ingress and worker completion on #1609 covered the stage sequence with stage payloads unavailable. The five-case post-fix live retest was blocked before execution. |
| [#1611](https://github.com/pbjustin/Arcanos/pull/1611) | The Core honesty and verifier follow-up preserves the exact historical observations and evaluates derived comparisons separately from absolute claims. The proposed authority migration selects `gpt-6.1-sol` with `arcanos-behavior/v1` when explicitly enabled on the executing service. | Protected replay with mocked provider transport. The proposed production settings require a separate rollout and effective-role verification. |
| [#1612](https://github.com/pbjustin/Arcanos/pull/1612) | `TRINITY_PRIMARY_REASONING_MODEL=gpt-6.2-sol` opts into dynamic reasoning effort by UTAL tier. Unset the selector or choose `gpt-6.1-sol` to roll back reasoning independently of authority. | Provider-free regression and preview-fixture evidence. The PR recorded the retained fine-tune authority under the then-current production controls and made no production setting changes. |
| [#1613](https://github.com/pbjustin/Arcanos/pull/1613) | The protected queued Core `explained` path allows up to 4,096 final-provider output tokens for complex or critical tiers, while simple uses 1,000. Caller-visible limits, admission, deadlines and rejection of incomplete output still apply. | Local real-SDK fixtures and one bounded isolated provider retest recorded in the PR. The retest delivered output above the former provider allowance. |

Read-only Railway records observed on December 4, 2026 showed successful
production web and worker deployments at
`f57ee15389927b4f98ca0a2009e6a3a8fea0f01a` (#1612). The isolated preview worker
record showed `58727b20c1eed3723f3f1e9acda541c8de9a8c52` (#1608). The preview
web record was image-backed and supplied no source SHA. Those records identify
deployment revisions where present. Effective Core enablement, authority and
reasoning selection, current preview package behavior, and production live
acceptance remain unverified. Follow the [model settings](../../CONFIGURATION.md#trinity-and-clear-model-lanes)
and [Trinity execution guide](../../TRINITY_PIPELINE.md) for the executable
policy and rollback settings.

## Capability inventory

`REUSE` keeps an existing backend implementation. `WRAP` exposes an existing capability through the dedicated Core authorization boundary. `DEFER` leaves an existing capability on its existing authorized surface. `BLOCKED` identifies a capability that this connection cannot provide.

| Core or shared capability | Disposition | Plugin behavior |
| --- | --- | --- |
| Core questions, advice, explanation, planning, review, architecture, summarization, writing and exact answers | WRAP | `coreAsk` sends the complete request to the fixed Core query action. `direct` and `explained` answer modes remain available. |
| Trinity routing, Core time budgets, exact-literal shortcut and configured model selection | REUSE | The existing Core and Trinity services run under a server-owned plugin policy. The tool offers no model identifier, audit override or debug input. |
| GPT Access `createAiJob` and `getJobResult` | WRAP | The Core wrapper uses durable jobs and principal-bound retrieval. A completed answer may arrive during the initial wait. Otherwise the client continues the accepted job, using a result-only tool. |
| Request replay and conflict handling | REUSE | Reuse the existing durable idempotency mechanism with an owner-scoped key and an exact request. Follow-up reads use the existing job ID. |
| Session hydration, conversation persistence, memory recall and save | WRAP | The connection uses its own session authorization. `startCoreSession`, `readCoreMemory` and `writeCoreMemory` are purpose-bound. An explicit save requires a confirmation challenge bound to the requested write. |
| `getRuntimeStatus`, `getWorkersStatus`, and `inspectQueue` | WRAP | `inspectCoreDiagnostics` offers a closed area choice and aggregate fields. Existing runtime, worker and queue services supply the observations. |
| Learning and training status | WRAP | The dedicated `learning` area reads bounded backend observations and reports gaps explicitly. |
| `arcanosAccessHealth`, `getWorkerHelperHealth`, `getSelfHealStatus`, `queryJobEventTimeline`, `runDeepDiagnostics`, `explainApprovedQuery`, and `queryBackendLogs` | DEFER | Keep their existing separately authorized GPT Access surfaces. The plugin provides only the scoped aggregate diagnostics. |
| `ARCANOS:PRODUCTIVITY` summary and focus reads | WRAP | `readCoreProductivity` offers two bounded views through the existing service. The backend requires the productivity read scope and an explicit owner mapping to a trusted productivity principal and workspace. |
| Other productivity operations, including inbox capture, project and task changes, knowledge, and reviews | DEFER | The existing GPT Access service retains the authorized workspace and its operator confirmation requirements. |
| `ARCANOS:LOCAL_AGENT` repository, Git, tests and patch actions, and device pairing/renewal/revocation | DEFER | Keep the separately authenticated device and workspace boundaries. Test runs and patch application require one-time approval bound to the exact request. |
| `listCapabilitiesV1`, `getCapabilityV1`, `listGptAccessModulesAlias`, `getGptAccessModuleAlias`, `runCapabilityV1`, `runDispatch`, and `arcanosMcpControl` | DEFER | Existing GPT Access authorization and confirmation continue to govern these operations. |
| `getGptAccessOpenApi`, legacy public bridge, generic job lookup and route health | DEFER | Existing routes retain their established callers and access controls. The plugin uses MCP discovery and exact owned continuation. |
| Deployment-wide memory list, search, tables, bulk writes and deletes | DEFER | The broad memory plane retains its existing credential and confirmation rules. |
| `arcanos_core.consult` stdio advisory tool | DEFER | The operator client continues to use the separately configured fixed gateway route. A plugin user can ask Core for advice through `coreAsk`. |
| Raw SQL, shell execution, proxying, service mutation, unrestricted MCP tools and cross-module access | BLOCKED | These operations are outside the Core tool catalog. |
| Job, session and memory access granted solely by a supplied ID, legacy credentials or claimed role | BLOCKED | The server derives ownership and grants from verified authorization. Existing legacy job or session IDs convey no plugin authority. |
| ChatGPT web search, image generation and code interpreter | DEFER | ChatGPT manages these host capabilities. The Core MCP tools have no authority to enable them. |
| Original icon bytes and unmapped legacy workspace data | BLOCKED | Icon preservation needs the original asset and a verified host rendering. Existing productivity reads require an authorized mapping. Device data keeps its separate authorization. |

Baseline sources include the [Core module](../../../src/services/arcanos-core.ts), [Custom GPT guide](../../CUSTOM_GPTS.md#arcanos-core), [GPT Access guide](../../gpt-access-gateway.md), [migration inventory](../INVENTORY.md), [advisory bridge contract](../../security/arcanos-core-advisory-bridge.md), and the existing [Booker](../booker/README.md) and [Gaming](../gaming/README.md) migrations.

## Custom GPT parity

The original is the private `ARCANOS` Custom GPT. The Builder inventory in
the #1609 acceptance record captured its saved instructions, one Bearer-authenticated GPT Access
Gateway 1.0.0 Action with 20 operations, zero uploads, five starters, enabled
web search, image generation and code interpreter, and disabled Apps. Keep
the owner-only Builder capture and installed receipts in the ignored
`.local-migration/` boundary or an owner-approved private store.

| Requirement | Status | Evidence and limits |
| --- | --- | --- |
| Canonical name, routing and original GPT access | PRESERVED | The named private plugin uses `ARCANOS` and the existing Core backend. The distinct `ARCANOS Core Renewal Preview` connection was used to verify renewal. The original GPT remains available. |
| Instructions and behavioral policies | PARTIAL | The saved Builder configuration and plugin both cover Core generation, same-job continuation and protected operations. The plugin routes to the dedicated seven-tool contract and uses owned sessions and confirmed notes. Broader operator, local-agent and productivity directives stay on their authorized surfaces. |
| Exact published instruction revision | BLOCKED | The owner view exposes saved Builder configuration and a separate published welcome page. A version-matched export of the published instruction text was unavailable. |
| Core and Trinity execution | VERIFIED | Live ChatGPT Work output on both private entries and provider-correlated completion on the isolated preview verify the conversational path. The plugin skill specifies complete requests, answer modes, result-only continuation and explicit terminal outcomes. |
| Memory semantics | PARTIAL | The dedicated resource stores owner-bound session history and explicitly saved notes. The original Builder also routes remember requests through legacy productivity capture and knowledge. Historical Custom GPT sessions and deployment-wide memory retain their original authorization boundaries. Backend session hydration and isolation passed against the preview. A separately authorized installed save and fresh-client read remain acceptance cases. |
| Operational permissions | PARTIAL | Diagnostics are bounded and scope-checked. The productivity contract limits reads to `summary` and `focus` with a distinct scope and owner mapping. Broader, separately authorized GPT Access operations have no equivalent on this connection. |
| Uploaded knowledge assets | VERIFIED | Builder showed zero uploads and the installed package file inventory contains no knowledge assets. |
| Legacy knowledge and reference workflows | PARTIAL | The legacy productivity knowledge workflow remains available only at its existing authorized surface. |
| Conversation starters | PARTIAL | Builder recorded five starters and the published GPT rendered starter chips. The installed package has no default prompts configured. The plugin metadata supports default prompts. Rendering all five in Work remains unverified and is a presentation difference. [OpenAI plugin packaging](https://developers.openai.com/plugins/build/plugins#add-openai-specific-metadata) |
| Original icon and presentation | PARTIAL | The named private plugin keeps the display name and carries its own integration description. The published GPT renders its circular icon and starter chips. The renewal entry shows a shield, and the installed package lacks the original icon asset. |
| Builder capability switches | UNSUPPORTED | The dedicated Core tool contract has no controls for Builder web search, image generation or code interpreter. Any equivalent host capabilities must be verified in the intended ChatGPT surface. |

## Connection and packaging

The repository has a portable Agent Plugins 1.0
[manifest](../../../integrations/arcanos-core/plugin.json) and
[tool-routing skill](../../../integrations/arcanos-core/skills/arcanos-core/SKILL.md)
under `integrations/arcanos-core/`. The portable manifest identifies
`arcanos-core` version `0.1.0` and displays `ARCANOS`. Release packaging must
bind a registered private MCP app to the exact approved HTTPS resource. See
the [tool and discovery contract](../../ARCANOS_MCP_SERVER.md#private-core-resource).
The skill serves every [frontend](#additional-frontends) and names none of them.
The installed ChatGPT releases keep the text they were packaged with until the
owner publishes a new release.

The two private host records captured for #1609 each used their existing
registered MCP app. The original was on version 0.1.1. The renewal preview was updated to
version 0.1.2 with the repository routing skill and the same private plugin
and registered app binding. Both inventories contain host app-binding
metadata, manifests and the Core skill. The renewal preview binding uses the exact
Railway HTTPS resource and Auth0 registration. The separately retained
release package with `mcp.json` describes the intended OAuth scope request
and the host-bound archive carries the registered app reference. Keep those
artifacts private and record their fingerprints alongside the host release
and deployment identifiers.

On December 4, 2026, the owner's private saved-release metadata listed
`arcanos-core` at version `0.1.3` and the renewal preview at `0.1.2`. Each saved
release listed the portable manifest, compatibility manifest, app binding and
one Core skill. This read-only package inventory identifies the saved releases.
Which version a Work conversation loads, the current connection state and the
effective behavior of those releases still need client evidence.

OAuth uses authorization code with PKCE S256. Core requires
`arcanos:core:query`. Independent grants cover memory read, memory write,
diagnostics and productivity read. Session-backed queries require both
memory grants. The server checks the signed token against the exact resource,
issuer, configured owner and client. The renewed connection requested query,
memory read and write, diagnostics, and `offline_access`. Productivity was
outside that grant. [OpenAI plugin packaging](https://developers.openai.com/plugins/build/plugins) · [OpenAI authentication](https://developers.openai.com/plugins/build/auth)

For an intended release, verify the account's installed version, app binding
and exact web and worker revisions. Use sign-in or reconnect on the existing
registered connection when consent or its refresh family expires. The #1609
receipts cover the two captured Work bindings. Local SDK schema validation
establishes server compatibility with that fixture. Current host import,
installed behavior and published Builder parity require direct evidence.

## Learning diagnostics

Use `inspectCoreDiagnostics` with `area: "learning"` for backend status about
reinforcement, dataset activity, inference influence, adaptive updates,
fine-tuning and trained models. The result distinguishes backend observations,
runtime configuration and unavailable evidence. The `overview` area covers
runtime, workers and queue.

Reinforcement counts describe the current serving process or retained database
records as labeled. Dataset observations count available storage records and
references. Core's queued query path disables dataset-context retrieval. The
diagnostic reports observed dataset influence and feedback-driven policy changes
as unavailable. Fine-tuning submission and completion are unavailable because
the backend has no training-job registry. The final and escalation assignment
fields identify the configured model type for the serving process. Execution
by a separate worker or the provider requires execution evidence.

The server requires the existing signed owner and client binding and both
`arcanos:core:query` and `arcanos:core:diagnostics`. A connection already
granted both scopes needs no additional OAuth consent for this area.

After authorized deployment, use **Refresh** under **Information** on the
existing production App and verify that its `inspectCoreDiagnostics` metadata
advertises `learning`. Apply the learning routing instructions to the
current release of the existing private ARCANOS plugin, preserving its
other instructions and App binding. In a new chat, ask for learning status and
verify that ARCANOS calls `inspectCoreDiagnostics` and uses its returned
observations. [Existing App refresh precedent](../TUTOR_RUNTIME_ACCEPTANCE.md)

## Owned continuity and confirmation

Core session records and job payloads use the existing durable storage with a dedicated encryption key. Conversation hydration draws from up to eight completed, retained Core jobs for the same owner and session, plus bounded saved notes. The existing GPT job retention window limits conversation history. Generic job lookups and generic worker detail views conceal private Core records.

ChatGPT's explicit saves reuse the existing process-local confirmation challenge, bound to the exact note, request key, session, and owner. Other frontends' saves wait for the owner's passkey on the ARCANOS [approval page](../../CORE_FRONTENDS.md#saving-a-note), whose pending approvals also live in the web process. A retry that reaches another web process or a restarted, redeployed or replaced process requires a fresh challenge or approval, so Core requires exactly one web replica. A repeated request with the same key confirms a note that was already saved, so no note is saved twice. Actual human approval handling remains an installed-client acceptance case.

## Additional frontends

The Core resource can approve other OAuth clients beside ChatGPT. The
[Core frontends guide](../../CORE_FRONTENDS.md) covers configuration,
installation, memory policy, acceptance and removal. This section records the
evidence.

| Frontend | Source | Provider-free tests on December 21, 2026 | Installed and live |
| --- | --- | --- | --- |
| ChatGPT | Unchanged client setting and reply format | Every exchange recorded at `de37526a4bc0728013062e47f728c5f6eb285f9d` is unchanged, with and without Claude approved, and with an approval passkey registered. Records stored by that commit stay usable. | The dated observations below still apply. They were not repeated for this change. |
| Claude | Labelled OAuth client, HTTP permission challenges, shared skill and Claude manifest | All seven tools passed over MCP 2026-07-28 and older versions, with note saves approved on the approval page with a synthetic passkey. Without a registered passkey, the six other tools were listed and `writeCoreMemory` was refused. | **Not run.** No Auth0 application, passkey, deployment or connector was created. |

The connector also reaches [Claude Code](../../CORE_FRONTENDS.md#claude-code). Programs
there can request saves but, like Claude's model, cannot approve them, because only the
owner's passkey on the approval page does. Where the API's access policy authorizes
each application, Claude receives memory write only when the owner grants it, first for
the preview's memory cases, and has five tools until then. Where the policy allows
every application, Claude receives memory write when it connects, and lists six tools
until an approval passkey is registered. These counts include `readCoreProductivity`.
Without productivity read, which the [setup guide](../../CORE_FRONTENDS.md#configure-railway)
leaves out until its mapping is approved, each count is one lower.

- The [ChatGPT baseline](../../../tests/chatgpt-core-baseline.test.ts) replays 65
  exchanges recorded from the base commit. It compares statuses, response
  headers, the tool catalog, replies, stored identifiers and provider requests.
  It also opens a session, a note and two jobs that the base commit encrypted.
  The replay is identical with another frontend approved and with an approval
  passkey registered. With broader initial scopes configured, only the scope list
  in the five connection-level challenges changes.
- The [client suite](../../../tests/core-frontend-clients.test.ts) covers
  configuration errors, signed client claims, rejected tokens, signing-key
  requests, independent removal, permission challenges and browser origins.
- The [composition suite](../../../tests/chatgpt-app-composition.test.ts) starts
  the complete application from its environment settings and checks that Core
  authenticates before parsing.
- The [compatibility suite](../../../tests/core-frontend-flow.integration.test.ts)
  takes the current MCP client through PKCE sign-in and all seven tools over
  2026-07-28. It takes the 1.x SDK client through discovery, all seven tools,
  renewal with rotation, permission requests, shared sessions and durable jobs, also
  after a frontend is removed. Both save notes only after a synthetic passkey
  approves them on the page. Its authorization server, model
  and owner are synthetic. The 1.x client asks for a missing permission only when it
  holds no refresh token. With one, the owner must reconnect. How hosted Claude
  behaves there is open.
- The [approval suite](../../../tests/core-frontend-approval.integration.test.ts)
  tries to save a note without the owner's verified passkey: denial, expiry, missing,
  stale, defective, foreign and replayed assertions, simultaneous approvals, changed
  sessions, keys, frontends or text, forged confirmation tokens, form answers such as
  a Claude Code hook's, and bearer tokens or cookies on the page. It also covers
  recovery after a restart and while ARCANOS refuses changes, and the logs.
- The [page suite](../../../tests/core-approval-page.test.ts) checks that link
  previews and other fetches change nothing, the origin, content-type, size and
  method rules that stop cross-site requests, the security headers, and that the
  owner sees each note exactly, including invisible and look-alike characters.
- The [passkey suite](../../../tests/passkey-assertion.test.ts) and the
  [approval service suite](../../../tests/owner-approvals.test.ts) check the
  passkey verification and the approval state on their own.
- The [PostgreSQL fixture](../../../tests/integration/chatgpt-core.pg18.integration.test.ts)
  checks separate and continued sessions for two frontends over real SQL, and that
  simultaneous approvals save one note, also when two web processes approve the same
  request.
- The [package suite](../../../tests/core-frontend-package.test.ts) checks the
  shared skill, both manifests and the connection record.

The independent review identified a failure mode in optional frontend settings,
an overlap between OAuth renewal and step-up, and a gap in generic memory save
approval. Core preserves a valid ChatGPT registration when it rejects optional
settings and separates renewal from step-up for other clients. It first withheld
note saves from other clients, and now offers them only with the owner's passkey on
the ARCANOS approval page, which neither their models nor programs such as Claude
Code hooks can provide.

These tests do not show how the hosted Claude app behaves. Claude support stays
unverified until the [live acceptance plan](../../CORE_FRONTENDS.md#live-acceptance)
passes.

## Acceptance and evidence

The observations below describe the #1609 acceptance window. They record
which behavior was exercised at the time and the cases left open.

### Existing Railway preview

The dedicated Core preview served the merged implementation on its existing
web and worker services. Railway reported both deployments successful and
healthy at `58727b20c1eed3723f3f1e9acda541c8de9a8c52`. The public proxy health
and protected-resource discovery return HTTP 200. A credential-free MCP
request returns HTTP 401 with the OAuth metadata challenge. The direct backend
and worker remain private. The preview uses its own PostgreSQL and Redis.
The proxy health check establishes edge availability. Installed diagnostics and
completed jobs provide separate runtime evidence.

The standard sealed PR preview had no Core fixture. The live evidence below
comes from the dedicated Core preview through installed Work conversations
and authenticated calls to the same renewal connection.
[PR #1608 CI and artifacts](https://github.com/pbjustin/Arcanos/actions/runs/46079189315)

### Installed ChatGPT Work and live provider

| Workflow | Observation |
| --- | --- |
| Natural-language Core questions | The named `ARCANOS` entry returned two complete backend answers to ordinary questions without requiring the user to supply job identifiers. The host displayed identifiers in the presentation. That conversation used independent questions, so it does not verify durable memory. |
| Automatic continuation | In the named `ARCANOS` entry, an ordinary dice question triggered generation, then a result check and a completed answer in the same Work turn. The user supplied no job identifier or polling instruction. A separate queued case confirmed one generation and result-only calls through completion. |
| Real OAuth consent and automatic access-token renewal | Consent and authenticated calls succeeded. The original `ARCANOS` binding lacked `offline_access` and showed reconnect required. The `ARCANOS Core Renewal Preview` binding refreshed twice without reconnect and was connected at closeout, as observed in Auth0 and the Railway MCP responses. |
| Provider-generated response after renewal | The renewal preview answered an ordinary explanatory prompt. The installed result matched a completed Railway job and one successful hosted worker provider response using `gpt-6.1-sol`. Historical responses continue to count for this path. |
| Runtime, workers and queue | An installed Work overview used the Core diagnostics tool and returned runtime status, the observed worker count and available queue aggregates. |
| Productivity | Local tests verify both projections and reject missing or insufficient grants. The installed app exposed six tools. The observed preview grant omitted `arcanos:core:productivity:read`, and the web service lacked the owner-to-workspace mapping. An owner must approve the exact scope, principal and workspace before configuring the mapping and renewing consent. |
| Session creation and confirmation | The installed renewal entry created a fresh preview session and returned a challenge for an exact synthetic save. With approval withheld, a separate backend memory read in the same conversation returned zero saved notes. |
| Sustained conversation | On November 29, 2026, the authenticated renewal connection created two owned preview sessions. Only the seeded session recalled the prior committed turn when both sessions received the same follow-up without the original fact. All three jobs had matching Railway worker completions. The connector calls establish backend hydration without ChatGPT transcript context. Work chat routing of a session-backed follow-up and a human-approved save remain separate checks. |

The owner-side receipts pair the installed plugin identity and selected
tool with timestamps, Auth0 exchange results, Railway role and revision,
and the corresponding backend job outcome. Keep the transcripts and
identifiers in the private acceptance record. A reproduced terminal
completion needs a completed backend result and provider correlation.
For automatic continuation, observe a pending answer, a result-only call
for the same job, and delivery of the completed result without another
submission or a user-managed identifier.

An earlier Work prompt that asked to show the newly created job ID ended in
`CORE_OPERATION_DENIED`. The worker recorded a job-lookup intent with a missing
ID. The same classification reproduced locally on the full user prompt, while
the question alone stayed in the writing plane. The portable skill now keeps
receipt presentation in Work and passes the full generative request to Core.
Trinity enforces the writing/control boundary. The renewed private package
includes the exact corrected repository skill. Work chat still needs to
exercise the corrected new-job receipt and existing-job lookup routing
on that package version.

### Offline and PostgreSQL verification

- The [MCP SDK and route suite](../../../tests/chatgpt-core-mcp.integration.test.ts)
  checks public discovery, the seven-tool contract, authentication before
  parsing, wrong issuer, audience, client and owner, missing grants, and closed
  tool inputs. It uses synthetic signed credentials.
- The [Core execution suite](../../../tests/chatgpt-core-execution.test.ts)
  checks initial completion, pending and result-only continuation, stable
  replay and conflict, session authorization, exact one-use confirmation,
  failure, timeout and fallback suppression.
- The [Core PostgreSQL fixture](../../../tests/integration/chatgpt-core.pg18.integration.test.ts)
  uses real MCP transport and repository SQL against disposable PostgreSQL 18.
  It checks owner-scoped jobs and sessions, confirmed notes, the protected
  memory namespace, concurrent duplicate submission and committed result
  replay. A reconnected client reads the confirmed note and the same session
  hydrates its saved note and committed turn. An independent session under
  the same owner sees neither. The fixture injects the model response and
  directly drives worker claim and terminal commit.
- The [diagnostics](../../../tests/chatgpt-core-diagnostics.test.ts) and
  [productivity](../../../tests/chatgpt-core-productivity.test.ts) suites check
  bounded output, unavailable dependencies, exact tenant mapping and the
  read-only contract.

Reproduce the Core offline suite from the repository root with Node 24.18.1
and npm 11.16.0.

```sh
npm run build:packages
node scripts/run-jest.mjs --runTestsByPath tests/chatgpt-core-mcp.integration.test.ts tests/chatgpt-core-execution.test.ts tests/chatgpt-core-diagnostics.test.ts tests/chatgpt-core-productivity.test.ts --coverage=false --runInBand
```

Run the suites for additional frontends the same way:

```sh
node scripts/run-jest.mjs --runTestsByPath tests/chatgpt-core-baseline.test.ts tests/core-frontend-clients.test.ts tests/core-frontend-flow.integration.test.ts tests/core-frontend-approval.integration.test.ts tests/core-approval-page.test.ts tests/owner-approvals.test.ts tests/passkey-assertion.test.ts tests/core-frontend-package.test.ts tests/chatgpt-app-composition.test.ts --coverage=false --runInBand
```

Run the guarded PostgreSQL 18 fixture with
`ARCANOS_POSTGRES_TESTS_REQUIRE_DATABASE=1`, an explicitly disposable
`JOB_CLAIM_FENCING_TEST_DATABASE_URL` and the target controls in
[database CI guidance](../../CI_CD.md) and the fixture.

```sh
node scripts/run-jest.mjs --runTestsByPath tests/integration/chatgpt-core.pg18.integration.test.ts --coverage=false --runInBand
```

Signed fixture rejections establish the server's scope and principal
boundaries. A separate Auth0 account in ChatGPT Work remains an outstanding
host acceptance case.

## Credential lifecycle

| Credential or grant | Verified behavior | Operator action |
| --- | --- | --- |
| Preview OpenAI provider access | The existing hosted worker forwards provider requests to OpenAI through a preview-only relay. The worker config sets the relay cutoff to December 5, 2026 at 2:57 p.m. EST. The relay rejects new requests at that deadline. The cutoff is independent of the underlying OpenAI credential policy. | The preview configuration has no automatic provider-credential renewal. Continued preview generation beyond its cutoff needs a separately authorized credential/configuration change. Production needs an approved OpenAI project credential with an explicit rotation and revocation owner. |
| Auth0 access token | The renewal binding verified access-token refresh in Work with `offline_access` and the rotating refresh grant. The restored preview access-token lifetime was 15 minutes. The original binding required a manual reconnect when its access token expired. | Account for the supported ChatGPT authorization and reconnect flow on the intended binding. Validate access renewal on that exact binding before relying on it. |
| Auth0 refresh grant | The preview policy has a seven-day maximum rotating refresh-token lifetime. Refresh exchanges within the family leave the maximum lifetime in place. | Plan owner reauthorization when the refresh family expires or is revoked. Treat periodic interaction as part of operations unless a separately approved, supported configuration is verified. |

The preview configuration cannot provide indefinite unattended operation.
The supported production path uses the existing OpenAI project service
credential mechanism and normal Auth0 refresh and reauthorization. Verify
the organization and project policies and document overlapping provider
rotation before relying on continuous provider availability. The preview
relay and the preview grant do not establish production credential validity.
[OpenAI project credentials](https://developers.openai.com/api/docs/guides/api-keys)
· [ChatGPT MCP authorization](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt)
· [Auth0 refresh-token lifetimes](https://auth0.com/docs/secure/tokens/refresh-tokens/configure-refresh-token-expiration)

## Production promotion and rollback

1. Record the exact authorized release SHA, project, environment, web and
   worker services, active deployment IDs, expected effect and rollback
   targets. Confirm the current protected-main gates and exact-head CI,
   required reviews and thread resolution. Use the existing
   [paired Railway workflow](../../RAILWAY_DEPLOYMENT.md#deploy-railway).
2. Satisfy the [coordinated-writer rollout hold](../../CI_CD.md), including
   the writer drain, one uninterrupted hour of quiet and two ordered
   passes through all six phases. The hold was active at the reviewed
   base. The #1608 merge workflow skipped production inspection and
   deployment. At that closeout the configured sources for both production
   services preceded Core MCP. Verify the latest running deployment SHAs and
   effective settings during authorized promotion.
   [Merge deployment run](https://github.com/pbjustin/Arcanos/actions/runs/46107243069)
3. Before Core admission, verify the production OAuth resource, issuer, PKCE,
   exact registered client and owner, minimum scope grants, and supported
   binding of the existing private identity to the approved production
   resource. Verify Core opt-in and shared production storage-key configuration
   on the compatible pair. Verify the existing OpenAI project credential's
   ownership and required provider permissions or authorize a dedicated
   project service-account credential. Configure the same production-only
   Core storage key on the compatible pair. Preserve the preview setup and
   keep productivity out of the grant until its owner/workspace mapping is
   approved. Verify in the web service's settings, without changing them, that
   it runs exactly one replica, and keep one while Core is enabled. An
   outstanding memory-write challenge ends when its process is restarted,
   redeployed or replaced; the client recovers by repeating the same request. [Core deployment settings](../../CONFIGURATION.md#optional-private-chatgpt-core-resource)
4. With separate deployment authorization, deploy through the paired
   infrastructure worker-first and web-second. Verify prior and new role
   identity, readiness, worker activity and protected routing. Enable Core
   only after the receiving worker can safely process its jobs. Run an
   approved, bounded natural-language smoke from the intended installed
   connection, observing same-job continuation, provider completion,
   credential renewal and the required scope and confirmation boundaries.
5. For rollback, quiesce new requests and drain accepted work through the
   compatible pair before disabling Core. `CHATGPT_CORE_ENABLED=false` closes
   result access along with new submissions. Account for pending results
   explicitly if an emergency requires disabling the resource before drain.
   Keep a compatible worker and the storage key through the drain. Restore
   the approved compatible pair and previous connection state through the
   established workflow. Verify both roles, the protected queue and the
   restored binding. An incompatible rollback with unreconciled Core jobs is
   blocked. The retained Custom GPT is an interim option while the owner
   account can access it before retirement. Verify recovery through the
   restored production binding before relying on it after retirement.

## Custom GPT retirement gate

Retain the original Custom GPT until the intended production-bound identity
has passed installed conversation, memory, confirmation, operational and
renewal acceptance. Record the owner-approved disposition for essential
deferred GPT Access and device workflows, required host capabilities, and
legacy sessions. Confirm reauthorization and recovery on the intended client
with the owner. The missing original icon and five starter chips are
presentation differences. Retirement needs a separate explicit decision
after the functional gates pass.

The owner account displayed a December 11, 2026 GPT-to-plugin migration notice.
The original remained accessible in the owner account during migration.
Plan for loss of access on the date in the owner notice. OpenAI documents
later retirement dates for qualifying workspaces and continued access to
existing conversations subject to account and workspace policies.
[OpenAI retirement and migration FAQ](https://help.openai.com/en/articles/20001519-custom-gpt-retirement-and-migration-faq)
