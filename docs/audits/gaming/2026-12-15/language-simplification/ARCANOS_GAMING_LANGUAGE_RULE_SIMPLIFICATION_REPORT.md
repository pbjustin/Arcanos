# Arcanos Gaming language rule simplification

**Draft [PR #1627](https://github.com/pbjustin/Arcanos/pull/1627) · 15 December 2026 · provider-free results**

The backend now checks the exact answer assembled from verified source spans without making that answer pass a second English prose test. The change applies to grounded semantic v2 selections. The backend still decides which sources, subjects and procedures qualify for the catalog.

The final local replay delivered **23 of 26 valid requests** and rejected **24 of 24 invalid requests**. Two separate blind evaluations exposed defects that were then fixed. The final replay includes those fixes and is no longer blind. No model intelligence was measured live.

| Revision | Verified identity |
|---|---|
| Starting PR head, checked against GitHub and the remote ref before editing | [`93e0d347d8b7518dea1baa7744ea504e5bdc1a16`](https://github.com/pbjustin/Arcanos/commit/93e0d347d8b7518dea1baa7744ea504e5bdc1a16) |
| Final implementation, tests, instructions and generated indexes | [`7cc15c48f5c3735f9fdaaa9f871134c6c55ed50b`](https://github.com/pbjustin/Arcanos/commit/7cc15c48f5c3735f9fdaaa9f871134c6c55ed50b) |
| Tested implementation tree | `dd84ff29e42a988a2ab606bbfc3f0c310fd9edbc` |
| PR base at review | `f81fd13279c255a17a358697dadf89e329bab0e3` |

The reporting commit adds this evidence directory only. Its Git identifier is available in the [file history](https://github.com/pbjustin/Arcanos/commits/codex/gaming-sem-v2/docs/audits/gaming/2026-12-15/language-simplification/ARCANOS_GAMING_LANGUAGE_RULE_SIMPLIFICATION_REPORT.md) and the PR description. The reporting and implementation commits have identical executable contents.

The [site inventory](inventory.csv) locates each counted rule, including its disposition and justification ID from the [inventory tables](#language-rule-inventory). The [case ledger](comparison.csv) records each expected verdict, path and outcome. This is a dated engineering audit. The [Gaming guide](../../../../GAMING_GUIDE_ASSISTANCE.md) and executable contracts govern behavior.

## What changed

| Responsibility | Starting behavior | Behavior at the tested revision |
|---|---|---|
| Frontend | Supplied tentative interpretation, ranking terms, section suggestions and a preference for a title the backend already recognized | Can also nominate the exact player-supplied objective in a fragment or reordered request. Instructions cover slang, alternatives, research intent, shared constraints and separate goals. |
| Request interpretation | A fixed request frame decided most named completions. A missing match could leave a broad topic check. | A unique proposed span can locate the name. A player quote wins over conflicting hints. The backend still checks residual words for intent, competing goals and constraints. Quoted siblings can share a completion predicate and need separate evidence. |
| Acquisition and CLEAR | The early prose filter could omit an action that the later procedure check recognized. | Screening uses the same completion vocabulary for a requested procedure. This changes candidate visibility only. Ownership, applicability, integrity, coverage and CLEAR still decide eligibility. |
| Evidence interpretation | A list could veto an unfamiliar action even with an explicit player directive. A passive mechanic construction worked at delivery alone. | A direct, named goal with an explicit player instruction or player-bound outcome and a concrete object can supply an unfamiliar verb. Passive effects use the same predicate at source and delivery. Adjacent qualifications and repeated occurrences are checked before selection. |
| Trinity | Reasoning mapped objectives to evidence. The final authority already selected whole procedures and effects. | The final prompt explicitly asks Trinity to resolve unfamiliar actions, references and alternatives against the full passage and to reject a suggested objective that changes intent. The selected source span determines every rendered instruction. |
| Delivery | The selector and hybrid workflow both called general answer coverage on backend-rendered answers. A changed delivery could be evaluated as ordinary prose. | The selector checks supported facts per requirement, uniqueness, citations and integrity. Delivery verifies the exact presentation and recomputes its binding. A changed body, source, condition, revision, notice, coverage or CLEAR assessment fails closed. |
| Other paths | Build, meta, patch, conversational, unassisted and semantic v1 paths have distinct evidence and output rules. | Those routes retain their existing authority. Shared source, freshness and lookup changes apply where called. They do not all use the gameplay selector. |

### What the AI decides

The frontend proposes meanings and likely source sections using the existing `topic`, `interpretation` and `evidenceRequirements` fields. It sends the verbatim player question. A possible alias stays advisory. The backend keeps unrelated hints out of public search terms and cannot accept an invented name as the player's objective. Research, version, live-state, permission and storage decisions remain server-owned.

Trinity can connect a draft such as “let the satnav guide you” to an eligible source procedure, choose the supported procedure, or abstain. The server accepts only the closed selection response and renders the complete passage-derived steps or effect, with original citations. An ID paired with generated prose is rejected. Extra prose, invented IDs, wrong numbers, dropped restrictions and altered post-selection answers have separate regression controls.

No new route phrasings were added to production. The [signed MCP examples](../../../../../tests/gaming-guide-answer-delivery.integration.test.ts) exercise six differently worded drafts. They prove that draft language does not control the selected body. They cannot prove that a live model will always choose the correct procedure. The legacy `routeKey` rules and the four `completionDetail` substitutions still affect unbound prose or source matching. English action and qualifier rules still decide initial eligibility. The original acquisition, identity and freshness checks cannot be delegated to a model.

### Maintenance impact

The Gaming count fell by five semantic sites across 94 production files. Twelve duplicate regex sites and one delivery-only passive branch were retired. Six regex sites were added for binding and integrity, along with one small neutral framing word list and one literal comparison. **No synonym dictionary was deleted.** A broader stopword list was unsafe here because it could hide a request for strategy or a different subject. The new list is deliberately limited to question framing. No game-specific vocabulary was added.

Of the 1,464 original sites, 1,440 are retained, 17 are simplified into 11 and seven are removed. Eight new sites bring the final count to 1,459. The delegation entries describe responsibility at call boundaries and do not count the same regex twice. The selector's two general delivery comparisons became zero on its successful serving path. The separate local verifier still replays its controls. The 63-helper sample fell from 327 to 324 direct calls. Decision operators inside semantic owners fell by 12, while all scanned Gaming declarations gained 22. These figures show a local simplification and some additional integrity code. They do not establish a general reduction in backend complexity.

## Behavioral results

The two sets in [the cross-game suite](../../../../../tests/gaming-language-heldout.test.ts) were authored independently and frozen before their respective evaluations. Their original off-tree test-file SHA-256 values were `8995600f87e8d65cc2cf69f1fecd6f23b74c94782710bafd62afd36a5d70f538` and `8e5cf5190a5e643138c32486d6e3ec7dd32d052e30ad75e45674c444a823536c`. The committed suite combines the original examples, shares the harness and asserts the improved acceptance floor. Those hashes identify the separate original files.

The workflow uses mocked DNS, acquisition, model and persistence seams and the actual hybrid workflow, source checks, Trinity orchestration and delivery. A valid case is a miss if no answer is delivered. An invalid case is a false acceptance if an answer is delivered. A prose answer counts toward delivery. Only exact source selections count toward the selector column. The tests record three remaining valid misses as known limitations so that a green suite cannot be mistaken for perfect coverage.

| Panel and stage | Valid delivered | Of those, verified selections | False rejection | False acceptance |
|---|---:|---:|---:|---:|
| Initial, starting code | 9/18 | 6 | 9/18 | 1/16 |
| Initial, first blind run | 10/18 | 7 | 8/18 | 1/16 |
| Initial, final replay | 15/18 | 12 | 3/18 | 0/16 |
| Independent challenge, starting code | 5/8 | 1 | 3/8 | 3/8 |
| Independent challenge, second blind run | 8/8 | 6 | 0/8 | 1/8 |
| Independent challenge, final replay | 8/8 | 6 | 0/8 | 0/8 |
| **Combined starting code** | **14/26** | **7** | **12/26 (46.2%)** | **4/24 (16.7%)** |
| **Combined final replay** | **23/26** | **18** | **3/26 (11.5%)** | **0/24 (0%)** |

The first blind run exposed a location question answered with an item's function. A name match alone had passed the original topic gate. The fix requires location support for the original lookup and checks the delivered destination. The second blind run exposed a wrong-objective answer when a misleading interpretation prevented a quoted title from reaching verified selection. The original quote now binds independently of the proposed title. The second set targeted mechanisms changed after the first set. The two blind columns represent different implementation snapshots. Their results should not be pooled as a single blind score.

The 26 valid requests span ten titles. The authored fixtures for Minecraft, Stardew Valley, Terraria and Hollow Knight test seven valid questions. All seven delivered on both revisions. The other 19 use six invented titles outside the registry, including Whistle Archipelago and Dusk Canal. Delivery on those titles improved from 7/19 to 16/19. All articles and drafts are synthetic. The sample is small, targeted and unsuitable for estimating population accuracy.

Three valid cases still stop at evidence coverage. Two use indirect requests for a walkthrough (`invitation` and `elliptical`). One gives an unfamiliar bare imperative with a quantity (`direct`). Accepting an arbitrary word as a verb under a title also admitted narrative and negative statements in adversarial testing. The narrower rule requires stronger player attribution. The five final prose successes include two location responses and three informal questions. They did not receive the selector's exact-render guarantee.

## Validation and security

- Windows with Node 24.18.1 and npm 11.16.0 passed **12,246 tests in 285 Jest suites** selected for Gaming, Trinity, protocol, native previews, provider adapters, fallback and conversion. This includes the 50-case suite. The negative tests cover forged citations and IDs, unrelated or wrong-game evidence, destination and quantity changes, missing or reversed restrictions, conflicting conditions, detached prerequisites, extra text and misleading hints.
- The Gaming contract and integration checks passed all 139 tests in their focused run. All eight MCP tools, existing semantic v1 and v2 schemas, scopes and storage boundaries are preserved. The [proposed frontend addendum](../../../../gpt/arcanos-gaming-semantic-assistance.instructions.md) was reviewed against the query contract and MCP initializer. Owner review of the complete instruction artifact, deployed contract verification and separately authorized activation remain outstanding.
- All 67 synthetic preview tests and 39 Gaming controller tests passed. An additional 24 offline signed local MCP replays used cached pages for the earlier GTA IV, Skyrim and Elden Ring profiles. Fifteen mapped successful outputs reached delivery. Nine simulated refusal, malformed and reasoning-only outputs stopped without exposing model text. These local diagnostics used private cached material outside the repository.
- Type-check, build, source and emitted preview integrity, syntax, documentation, local links, reindex, sync and commit guard passed. Lint reported 76 warnings outside changed files and zero errors. Generated indexes were refreshed for the new test. PostgreSQL, installed OAuth, live services and production were outside this provider-free run. The signed harness uses fixture credentials. Mocked storage denial is not proof of live database behavior.

### Calls, cost and readiness

The normal grounded path still has intake, reasoning and final authority with no extra model stage or default retry. In the 50-case simulation the baseline reached generation in 28 workflows and the final revision in 34, for 84 versus 102 simulated stage calls. More requests can now reach generation. No paid provider request was issued and the additional incurred cost was **$0**.

For scale only, the two previously completed live grounded cases at `86711799` were estimated at $0.048374 and $0.049828. Six additional comparable workflows would be about **$0.295** using their mean. This historical illustration grants no reservation and does not predict an invoice. Output lengths, evidence and rates can change. The prior 43-request record stays at **$0.541178 estimated usage** and **$3.425327 cumulative reservations**. No previous receipt, consumed plan or live verdict was changed.

The local provider-free gates are complete. No current-head live or hosted acceptance is claimed. A new live run needs its own revision-bound plan, rehearsal, budget and authorization. The private plugin, connection identity and OAuth were untouched. This remains a draft, with merge readiness unestablished. The required GitHub checks are `docs:check` and `All Checks Complete`. No CI wait, new review request, merge, deployment or production operation was performed.

## Language rule inventory

The original line numbers refer to `93e0d347d8b7518dea1baa7744ea504e5bdc1a16`. Repeated file names are omitted within each group. “New at” refers to the implementation revision. Follow the same declaration after line shifts. A disposition covers every listed site in its row. A retained rule still runs, even when it could eventually be delegated. The reasons describe why each rule is still present. Some preserve compatibility on legacy paths. Newly introduced checks classified as `RETAIN` enforce the residual scope of a delegated task.

| Measurement | Gaming before | Gaming after | Shared Trinity before | Shared Trinity after |
|---|---:|---:|---:|---:|
| Production TS files scanned | 94 | 94 | 4 | 4 |
| All regex literals and constructors | 1,807 | 1,799 | 432 | 432 |
| Semantic regex sites | 1,106 | 1,099 | 192 | 192 |
| Of those, regex literals | 951 | 943 | 176 | 176 |
| Of those, RegExp constructors | 155 | 156 | 16 | 16 |
| Other regex sites | 701 | 700 | 240 | 240 |
| Word lists, field aliases and dictionaries | 228 | 229 | 4 | 4 |
| Separate pattern fragments | 63 | 63 | 12 | 12 |
| Direct lexical comparisons and string operations | 26 | 27 | 6 | 6 |
| Additional named lexical or selection predicates | 41 | 41 | 0 | 0 |
| Total handwritten semantic sites | 1,464 | 1,459 | 214 | 214 |
| Distinct semantic rule owners | 461 | 471 | 80 | 80 |
| Owners that are functions or methods | 272 | 273 | 36 | 36 |
| Decision operators inside those owners | 6,012 | 6,000 | 916 | 916 |
| Decision operators across scanned declarations | 11,772 | 11,794 | 1,779 | 1,779 |

### Counting method

The audit walked the TypeScript syntax tree for production `src/**/*gaming*.ts` files, case-insensitively, excluding preview, fixture, canary and live-validation paths. The adjacent Trinity sample covers `trinity.ts`, `trinityStages.ts`, `trinityHonesty.ts` and `trinityGenerationFacade.ts` under `src/core/logic/`. The sample separates shared language controls from Gaming-specific counts. Shared module totals include all regex sites for reconciliation. Their semantic subset excludes Core-only historical report parsers, Tutor-only math and unrelated syntax. The audit of route aliases, generic web fetching, prompt catalog, MCP transport and output mapping found no separate Gaming language parser outside this scope. Validation harnesses and tests are excluded.

Each regex literal or `RegExp` construction is one site, including dynamic constructors. Repeated call sites do not multiply it. The audit distinguishes meaning-sensitive patterns from whitespace, Unicode cleanup, syntax-only sentence splitting, Markdown and citation layout, URLs, credentials, IDs, escaping, dates and other structural checks. Conditional linguistic rules that mix these concerns are counted as semantic. Source-use restrictions and instruction filtering remain semantic when they inspect language. A configured phrase and the constructor that consumes it are distinct pieces of maintenance work.

Other sites include standalone pattern fragments, vocabulary arrays, split word banks, dictionary definitions, direct lexical comparisons and named predicates that bind or compare subjects without a fresh expression. Each list counts once regardless of the number of words. Ranges identify starting lines, including multiline collections. Several expressions on one line count separately. Pure contract enums, schema validation, identity and provenance values, prompt text sent to models and arithmetic thresholds alone are excluded. The counts measure handwritten work in the audited code.

A rule owner is the innermost named function declaration, method or top-level variable containing at least one selected site. Anonymous callbacks are charged to their parent. Decision operators count `if`, ternaries, case clauses, loops, catch clauses, `&&`, `||` and `??` in those declarations once per syntax node. These are maintainability indicators. They include defensive branching in mixed functions and do not measure actual model understanding. A new branch that chooses a verified path can reduce runtime parsing without removing legacy code.

### Backend decision points

To distinguish rules from their use, the following fixed panel counts direct TypeScript calls to named request, evidence, coverage and delivery helpers. It excludes declarations, imports, callbacks passed by reference and generated code. Calls are counted even in statically unreachable branches. This panel excludes low-level utilities such as `mechanicAction`, refactored shared helpers such as `gamingActionBody` and `focusedCompletionTitle`, and presentation-binding methods such as `matchesDelivery`. The number of evaluations per answer varies with the request and selected evidence.

| Helper with changed count | Calls before → after |
|---|---:|
| `assessGamingAnswerCoverage` | 3 → 2 |
| `buildGamingRequestRequirements` | 17 → 16 |
| `gamingTermCoverage` | 41 → 39 |
| `requestedCompletionTitle` | 2 → 3 |
| **All 63 helpers** | **327 → 324** |

Unchanged counts by helper include `assessGamingProgressionRequest` (6), `assessGamingRequestCoverage` (2), `assessGamingStructuralUsability` (16), `buildGamingClaimCoverageTerms` (9), `buildGamingRetrievalTerms` (18), `checkGamingAnswerIntegrity` (6), `checkGamingConversationalAnswerIntegrity` (2), `citedStatements` (2), `classifyGamingQuestionFreshness` (19), `completionCommands` (4), `contradictsActionLimit` (2), `createGamingGameplaySelection` (1), `createGamingPatchClaimReview` (1), `gamingAcquisitionObjectRequest` (4), `gamingActionInstruction` (8), `gamingAnswerClaimsVerifiedCurrentness` (4), `gamingAnswerCoversRequest` (1), `gamingAttributableClaimText` (14), `gamingClearGuideTopicCoverageText` (5), `gamingCompletionActions` (2), `gamingCompletionAnswerDecision` (2), `gamingCompletionProcedures` (3), `gamingDetachedQualification` (8), `gamingDisembarkationHandoffs` (3), `gamingEligibleCompletionProcedures` (3), `gamingLiteralAcquisitionTitle` (2), `gamingMechanicClaims` (13), `gamingMechanicSentences` (4), `gamingNamedProcedureTopic` (5), `gamingNarratedDisembarkation` (2), `gamingObjectiveRowProcedure` (3), `gamingPatchChangeRequest` (2), `gamingPatchClaims` (8), `gamingProcedureRequest` (2), `gamingQuestionRequestsCitations` (2), `gamingRequestClauses` (2), `gamingRequestFraming` (2), `gamingRequestNeedsSources` (1), `gamingRequestRefersToSpecificSource` (1), `gamingRequestRequirementLimitExceeded` (2), `gamingRequestScopeUnresolved` (2), `gamingRequestedActionCount` (2), `gamingRequirementPassages` (4), `gamingRequirementSupported` (10), `gamingResearchInterpretation` (1), `gamingSelectedPreference` (3), `gamingSemanticTerms` (1), `gamingTopicalRequest` (3), `isGamingDocumentOverviewOnly` (4), `isGamingPatchChangeQuestion` (7), `isGamingSemanticCoverageRequirement` (4), `prioritizeGamingTerms` (3), `requestedEquipmentUpgrade` (1), `requiresGamingGameplaySelection` (1), `resolveGamingAnswerPolicy` (4), `resolveGamingPlayerContext` (9), `resolveGamingUserDecisionGap` (6), `supportedPatchAnswer` (2), `supportsEquipmentUpgrade` (1).

| Changed file | All regex sites | Semantic regex sites | Semantic sites | Decision operators in file | Named helper calls |
|---|---:|---:|---:|---:|---:|
| `gamingAnswerIntegrity.ts` | 103 → 103 | 59 → 59 | 61 → 61 | 339 → 339 | 35 → 35 |
| `gamingDocumentExtraction.ts` | 38 → 36 | 13 → 12 | 13 → 12 | 48 → 46 | 0 → 0 |
| `gamingGameplaySelection.ts` | 3 → 3 | 0 → 0 | 1 → 1 | 75 → 78 | 10 → 9 |
| `gamingHybridKnowledge.ts` | 43 → 41 | 32 → 30 | 33 → 31 | 870 → 870 | 35 → 35 |
| `gamingClearSource.ts` | 102 → 102 | 66 → 66 | 72 → 72 | 649 → 649 | 15 → 15 |
| `gamingQuestionFreshnessPolicy.ts` | 66 → 61 | 66 → 61 | 66 → 61 | 70 → 66 | 4 → 4 |
| `gamingRetrievalPolicy.ts` | 476 → 477 | 390 → 391 | 454 → 457 | 979 → 1005 | 106 → 107 |
| `gamingStoredEvidenceCore.ts` | 9 → 9 | 2 → 2 | 6 → 6 | 338 → 337 | 21 → 18 |

### Reading the site inventory

The companion CSV lists one record per source site. Filter on a nonempty `before_line` or `after_line` to reproduce a snapshot. Lines and UTF-16 columns start at one. `owner` is the original enclosing declaration, or the current one for an addition. `changed_owner` records moves. Repeated expressions at multiple positions are separate maintenance sites. A duplicate consolidated into one shared expression has at most one surviving coordinate.

The `regex` and `RegExp` rows are semantic regex literals and constructors. Other lexical rows count once per fragment, list, dictionary, comparison, string operation or additional named predicate. Paths under `src/core/logic/` form the shared Trinity sample. All other paths are Gaming-specific. Exclude `call` and `prompt_role` from the site totals. The call rows supply the decision panel. The prompt row documents the allocation of interpretation work to Trinity. A delegation label records a responsibility assigned by code or instructions. No model response is inferred from it.

The `justification_id` column maps to the rule-family tables below or to one of the following call-path entries.

| ID | Why this use is retained or changed |
|---|---|
| C01 | Original question, player context, scope, clarification and preference checks keep material conditions in the request. |
| C02 | Retrieval and ranking consume advisory terms only within the server-owned request and admitted documents. |
| C03 | Evidence and source predicates bind each objective to an eligible passage, procedure, effect or intact record. |
| C04 | Freshness, release and historical-use predicates keep evidence within its applicable time and version. |
| C05 | Delivery and selection guards retain citation, subject, quantity, restriction and answer binding checks for their applicable paths. |
| D01 | The host can nominate a title. Backend uniqueness, literal span and residual scope checks still decide eligibility. |
| D02 | Trinity is asked to interpret equivalence among admitted choices. Original evidence and exact server-rendered text determine what can be delivered. |
| D03 | Remove the redundant free-form coverage pass on the exact selection render. Full evidence and presentation binding remain mandatory. |
| D04 | Keep free-form assessment only outside the verified selection path. A failed presentation match cannot fall back to prose comparison. |
| D05 | Remove unreachable lexical rescoring after required coverage has already returned. |
| D06 | An independently identified direct goal can admit unfamiliar actions without adding an individual synonym. |
| D07 | The parser first preserves a directly stated objective. A proposed focus can be bound only if the original clause allows it. |
| D08 | Partial source screening reuses the completion requirement and attribution vocabulary. Exact objective support is still checked against the complete procedure. |
| D09 | A quoted sibling objective can share the preceding completion verb. It must independently pass the title parser without a frontend suggestion. |

### Request and dispatch

| ID | File and original source lines | Regex + other, before → after | Disposition | Rule family and justification |
|---|---|---:|---|---|
| R001 | `gamingAgents.ts` 87–94 | 8 + 0 → 8 + 0 | `RETAIN` | Guide intent scoring catches troubleshooting and objective words for legacy requests without explicit routing. |
| R002 | 98–106 | 9 + 0 → 9 + 0 | `RETAIN` | Build and loadout cues preserve existing mode scoring when no explicit mode is supplied. |
| R003 | 110–117 | 8 + 0 → 8 + 0 | `RETAIN` | Meta, patch and balance cues distinguish time-sensitive requests from stable guides. |
| R004 | 121–126 | 6 + 0 → 6 + 0 | `RETAIN` | Legacy off-topic screening prevents an unsupported request from reaching gameplay dispatch. |
| R005 | 152–153, 155 | 3 + 0 → 3 + 0 | `RETAIN` | Control and credential prompts are disallowed irrespective of frontend interpretation. |
| R006 | 351, 363, 372, 374 | 4 + 0 → 4 + 0 | `RETAIN` | Platform and version phrases qualify the prompt when explicit fields are absent. |
| R007 | 385, 390, 400, 406, 409, 421, 432–437 | 10 + 2 → 10 + 2 | `RETAIN` | Class, damage and healing aliases, difficulty and constraints support underspecified build requests. |
| R008 | 508–510 | 3 + 0 → 3 + 0 | `RETAIN` | Existing section headings keep the legacy composer from wrapping a structured reply twice. |
| R009 | `gamingPublicDispatcher.ts` 66–67, 72, 74–75, 80, 82, 84–89, 103 | 9 + 5 → 9 + 5 | `RETAIN` | Literal diagnostic and service-control questions stay outside gameplay execution. |
| R010 | `gamingModes.ts` 288 | 1 + 0 → 1 + 0 | `RETAIN` | Recognize a bounded player version label without treating it as a verified release. |
| R011 | `gamingHybridKnowledge.ts` 134–135 | 2 + 0 → 2 + 0 | `RETAIN` | Specific-source wording preserves a required guide even with conflicting advisory hints. |
| R012 | 140–144 | 5 + 0 → 5 + 0 | `RETAIN` | Source and search requests require grounding even when the frontend suggests conversation. |
| R013 | 398, 525–527, 542 | 6 + 0 → 6 + 0 | `RETAIN` | Clarification slots distinguish topic, binary choice and alternative replies before reusing a workflow. |
| R014 | 622, 628, 632–633 | 3 + 1 → 3 + 1 | `RETAIN` | Edition, expansion and recommendation cues choose a bounded follow-up and preserve applicability. |
| R015 | 1015–1016, 1024–1025, 1030, 1032, 1035–1038, 1045 | 11 + 0 → 11 + 0 | `RETAIN` | Affirmation, uncertainty, preference and player-state filters keep tentative replies from establishing progress. |
| R016 | 1066, 1068, 1198 | 3 + 0 → 3 + 0 | `RETAIN` | Follow-up and negative research instructions constrain conversation and source acquisition. |
| R017 | `gamingAnswerPolicy.ts` 16, 18, 20, 22, 24 | 5 + 0 → 5 + 0 | `RETAIN` | Task-specific prompt guidance distinguishes troubleshooting, tactics, lookup, next steps and walkthrough depth. |
| R018 | `gamingPlayerContext.ts` 48, 85, 88, 97, 100–101, 111–112, 114, 116, 130, 133–134, 137–139, 168, 190 | 14 + 4 → 14 + 4 | `RETAIN` | Platform and region aliases, hypothetical clauses and player-state grammar preserve scope and uncertainty. |
| R019 | 159–160, 162–163, 215–217 | 7 + 0 → 7 + 0 | `RETAIN` | Spoiler and answer-depth precedence cannot be relaxed by a conflicting hint. |
| R020 | `gamingProgressionPolicy.ts` 9–12, 23, 25–26, 34–39, 42, 54 | 12 + 4 → 12 + 4 | `RETAIN` | Progression advice requires an affirmative player-reported checkpoint after filtering negative, tentative and preference-only language. |
| R021 | `gamingVersion.ts` 13, 39, 62, 71, 76, 84, 92, 106–108, 114 | 10 + 1 → 10 + 1 | `RETAIN` | Release adjacency, units, lists and negation distinguish versions from quantities and unsupported patch assertions. |
| R022 | `gamingGameDetection.ts` 25, 32, 39, 47, 57, 59, 64, 69, 91 | 1 + 8 → 1 + 8 | `RETAIN` | Non-game entities, host terms, trailing words and topic vocabulary stop class or equipment names being promoted to games. |
| R023 | 74, 79, 93–94, 115–117, 124, 131, 135, 146, 149, 160–165, 172, 179–185, 226, 233, 249 | 23 + 9 → 23 + 9 | `RETAIN` | Request lead-ins, aliases, title extraction, URL hints and sequel suffixes propose identity without granting authority. |
| R024 | `gamingQuestionFreshnessPolicy.ts` 11–12, 14, 16–17 | 5 + 0 → 5 + 0 | `RETAIN` | Patch-change and balance intent requires a supported current release. |
| R025 | 29–38, 118–119 | 12 + 0 → 12 + 0 | `RETAIN` | Server, maintenance and active-event questions need live status evidence. |
| R026 | 44–46, 50–55, 58–61, 66–68, 71–72, 77–80 | 22 + 0 → 22 + 0 | `RETAIN` | Separate search verbs, build optimization, historical questions and current patch comparisons before evidence selection. |
| R027 | 85–87, 89–92, 94–105 | 20 + 0 → 20 + 0 | `RETAIN` | Distinguish the current player area from a current release or unstable recommendation. |
| R028 | `gamingHybridPolicyCore.ts` 203 | 1 + 0 → 1 + 0 | `RETAIN` | Public search hints use the reviewed vocabulary to exclude arbitrary private context. |
| R029 | `gamingPreferenceData.ts` 11 | 0 + 1 → 0 + 1 | `RETAIN` | Restricting the public hint builder to reviewed topics prevents private context being copied into its output. |
| R030 | `gamingClearPolicy.ts` 110–111 | 3 + 0 → 3 + 0 | `RETAIN` | Question profile sets CLEAR requirements for builds, patch detail and explanation. |
| R031 | `gamingGuideApplicability.ts` 33–34 | 2 + 0 → 2 + 0 | `RETAIN` | Platform controls and region-specific questions require corresponding metadata. |
| R032 | `gamingPromptCore.ts` 130–138 | 9 + 0 → 9 + 0 | `RETAIN` | Simulation and hypothetical prohibitions preserve the requested mode of guidance. |

### Search, acquisition and evidence extraction

| ID | File and original source lines | Regex + other, before → after | Disposition | Rule family and justification |
|---|---|---:|---|---|
| R033 | `gamingSourceDiscovery.ts` 142, 175–177 | 4 + 0 → 4 + 0 | `RETAIN` | Instruction injection and private-player phrases are removed before external search. |
| R034 | 143, 195, 232, 256, 282 | 2 + 3 → 2 + 3 | `RETAIN` | Stop words, query suffixes and topic overlap focus discovery without establishing a gameplay fact. |
| R035 | 309–311, 316, 318, 331–332, 351, 353, 378 | 9 + 1 → 9 + 1 | `RETAIN` | Category, sequel numeral and tool-specific vocabulary rank or exclude search results. |
| R036 | `gamingSourceCatalogData.ts` 66, 74, 82, 90, 98, 111, 119, 127, 140, 148, 161, 174, 187, 200, 208, 218–219, 222 | 0 + 18 → 0 + 18 | `RETAIN` | Curated topics and two request-only phrase patterns affect ranking and confer no acquired identity. |
| R037 | `gamingWebContext.ts` 210–211, 982, 1014, 1037, 1042, 1046 | 4 + 3 → 4 + 3 | `RETAIN` | Request phrases, game overlap and page-type signals rank candidate documents. |
| R038 | 1096, 1113–1114, 1133–1134, 1142, 1145, 1179, 1218, 1227, 1275, 1327, 1348, 1352–1353, 1467 | 10 + 6 → 10 + 6 | `RETAIN` | Title grammar, stop words and version labels separate document ownership from a weak URL or player hint. |
| R039 | 2102–2105, 2107–2109, 2111, 2116, 2177, 2255, 2258–2259, 2306 | 7 + 7 → 7 + 7 | `RETAIN` | Navigation, title style and mode keywords prevent boilerplate from contributing to relevance. |
| R040 | 2477, 2480, 2482–2483, 2783 | 5 + 0 → 5 + 0 | `RETAIN` | Patch, update, gameplay and explicit lookup cues affect retrieval scope and ranking. |
| R041 | `gamingDocumentChunks.ts` 41 | 0 + 1 → 0 + 1 | `RETAIN` | Document stop words prevent generic question fillers dominating lexical passage ranking. |
| R042 | `gamingStoredEvidenceCore.ts` 24, 164, 270–271, 359, 446 | 2 + 4 → 2 + 4 | `RETAIN` | Stored-query stop words, label matching and redundancy or coverage selection preserve relevant records. |
| R043 | `gamingDocumentExtraction.ts` 114, 117, 121, 126, 135–136, 180, 193–194 | 9 + 0 → 9 + 0 | `RETAIN` | Prompt overrides, role labels, shell-like directives and in-game command context are untrusted data filters. |
| R044 | 252, 266 | 2 + 0 → 2 + 0 | `RETAIN` | Guidance verbs and document labels separate useful instructions from navigation or catalog metadata. |
| R045 | `gamingDocumentResolution.ts` 445 | 1 + 0 → 1 + 0 | `RETAIN` | Comparison language prevents an adjacent subject from becoming acquired scope. |
| R046 | `gamingDocumentIngestionCore.ts` 47, 54–55, 58, 64–65, 69–70, 79–80, 84, 106, 109, 114, 118, 125, 161 | 17 + 0 → 17 + 0 | `RETAIN` | Lead-ins, topic titles and overview predicates stop descriptions alone becoming stored gameplay evidence. |
| R047 | `gamingDocumentTextNormalization.ts` 32–34, 38–42, 44, 51, 69, 77, 80, 208, 286 | 11 + 4 → 11 + 4 | `RETAIN` | Article introduction, sharing controls, publication and platform labels preserve usable boundaries before extraction. |
| R048 | `gamingHtmlEvidence.ts` 26, 53–54, 57, 61–63, 70, 73, 80, 338, 341, 383–384, 386–387, 1081 | 18 + 0 → 18 + 0 | `RETAIN` | Restrictions, contrast, declarations and structured scope belong to the acquired document and must survive HTML projection. |
| R049 | 542–543, 547–549, 595–597, 599–601, 603, 621, 624, 993, 1002 | 15 + 1 → 15 + 1 | `RETAIN` | Record labels, game claims, gameplay cues and access challenges distinguish article facts from unusable or qualified material. |
| R050 | `gamingJsonEvidence.ts` 25–26, 29, 32–33, 36–41, 221, 314 | 4 + 28 → 4 + 28 | `RETAIN` | Qualified or contrasting JSON labels and field aliases preserve same-record meaning and applicability. |
| R051 | `gamingBuildResources.ts` 56, 62, 433–440, 448, 462, 467, 875–876, 932, 1366, 2008 | 15 + 3 → 15 + 3 | `RETAIN` | Headings, build types and equipment vocabulary exclude menu fragments and bind a build to its subject. |
| R052 | 978, 1001, 1004–1006, 1008–1010, 1052, 1054, 1057–1058, 1099, 1145–1151, 1153–1156, 1169–1171, 1178, 1181–1192, 1234–1235, 1238, 1240–1242, 1255–1260 | 0 + 78 → 0 + 78 | `RETAIN` | Build field aliases map loadouts, skills, stats and constraints only within independently parsed records. |
| R053 | `gamingHybridCandidates.ts` 343, 396 | 2 + 0 → 2 + 0 | `RETAIN` | Source-use restrictions and authentication challenges can invalidate otherwise readable candidates. |
| R054 | `gamingSourceIngestion.ts` 1156, 1218 | 2 + 0 → 2 + 0 | `RETAIN` | Durable admission independently rejects login prompts and restricted source text. |
| R055 | `gamingArchiveResourceCore.ts` 130 | 1 + 0 → 1 + 0 | `RETAIN` | Archive filename labels distinguish eligible guide text from readmes and unrelated file listings. |

### Identity, version and applicability

| ID | File and original source lines | Regex + other, before → after | Disposition | Rule family and justification |
|---|---|---:|---|---|
| R056 | `gamingAcquiredIdentity.ts` 13, 29, 34, 42–43, 48, 53, 55, 58–59, 63–64, 66, 77–78, 83, 89, 100, 104, 120, 123–125, 137–143, 153 | 30 + 2 → 30 + 2 | `RETAIN` | Subject, possessive, comparison and actor grammar distinguish an acquired game from a topic or a quoted mention. |
| R057 | `gamingGameDeclaration.ts` 7, 19 | 2 + 0 → 2 + 0 | `RETAIN` | Only bounded field declarations establish a game label. |
| R058 | `gamingGameIdentity.ts` 14, 18, 34, 41, 46, 51–52, 55, 57–59, 66, 70, 72–74, 76, 89, 92, 100, 102–103, 106–108, 116–117, 121, 123, 125, 128, 151, 160, 163, 168, 189, 194 | 27 + 11 → 27 + 11 | `RETAIN` | Edition and expansion scope preserves requests, negation, dependencies, related titles and legacy edition handling. |
| R059 | `gamingGameRegistry.ts` 13, 124, 138, 150, 153, 178, 185, 197, 229–231, 241, 243, 253, 266, 279–280, 287–288, 308–310, 314, 322, 324–332, 348, 359–360, 386, 392, 397–398, 401, 409, 413, 416, 437–439, 445, 458 | 33 + 17 → 33 + 17 | `RETAIN` | Alias, sequel, DLC, contrast and eligibility rules prevent related or negated identities from inheriting scope. |
| R060 | `gamingGameRegistryData.ts` 14, 18–19, 25–26, 32–33, 36, 41–42, 46, 49–50, 62–63, 68 | 0 + 18 → 0 + 18 | `RETAIN` | Existing title, edition, capitalization and topic aliases identify candidates but cannot grant source authority. |
| R061 | 21–22, 51–52, 54–55, 57–58, 69–71, 75–76 | 0 + 16 → 0 + 16 | `RETAIN` | Existing registered topic actors, verbs and objects corroborate acquired ownership. They remain title-specific technical debt. |
| R062 | `gamingPlatformIdentity.ts` 2, 14, 18 | 1 + 2 → 1 + 2 | `RETAIN` | Platform aliases and scoped labels prevent advice leaking across incompatible versions. |
| R063 | `gamingClearSource.ts` 25–27, 29, 41, 87, 89–90, 92, 108, 119, 129, 140–141, 144–146, 148, 153, 160–164, 167 | 24 + 2 → 24 + 2 | `RETAIN` | Document bylines, body assertions, quotations and comparisons bind the actual game subject. |
| R064 | 204 | 1 + 0 → 1 + 0 | `RETAIN` | Historical verification needs a supplied version and an applicable source. |
| R065 | 218–219, 221–222, 224, 226, 240, 248 | 4 + 4 → 4 + 4 | `RETAIN` | Registered actors must perform the matching action on the supported object in the same acquired clause. |
| R066 | 281, 302, 309, 347–348, 350–351, 378, 389, 394, 418, 422, 449, 459, 462, 485, 524, 554, 557, 575, 581, 584, 597, 604–605, 619, 621, 641, 700, 708, 714, 734–735 | 34 + 0 → 34 + 0 | `RETAIN` | Structured and prose ownership, aliases and edition vetoes prevent mixed sources establishing a false match. |
| R067 | 850, 865, 869 | 3 + 0 → 3 + 0 | `RETAIN` | Scoped article text must not inherit a question, abbreviation or unrelated game label. |
| R068 | `gamingStructuralEvidence.ts` 30, 41, 60, 70, 82, 91, 98, 111, 113–114, 120, 122–123, 126, 184, 206, 208, 212, 217, 227, 229, 241–242, 244, 291, 303, 320 | 25 + 3 → 25 + 3 | `RETAIN` | Local labels, expanded-edition conditions and negated or comparison clauses protect row ownership. |
| R069 | `gamingCurrentnessDocument.ts` 52 | 1 + 0 → 1 + 0 | `RETAIN` | An acquired release title must match the configured publisher grammar. |
| R070 | `gamingCurrentnessSourceData.ts` 21, 28, 31–33 | 0 + 6 → 0 + 6 | `RETAIN` | Existing official release labels, platform aliases and availability phrases bind an article to its reviewed adapter. |
| R071 | `gamingCurrentnessAdapters.ts` 104, 175–176, 205–206, 245, 248–249, 272–273, 276 | 11 + 0 → 11 + 0 | `RETAIN` | Reviewed release labels and publication or active-version grammar separate official indexes from release content. |
| R072 | `gamingFreshnessCore.ts` 193, 195, 203, 205, 217, 230, 235, 250, 263, 271, 290–291, 310, 358–359, 362, 405, 465, 483, 493, 510 | 23 + 1 → 23 + 1 | `RETAIN` | Acquired version, baseline, mechanic value or units, platform and date context determine freshness and conflicts. |
| R073 | `gamingFreshnessDisposition.ts` 15–24 | 10 + 0 → 10 + 0 | `RETAIN` | Claims of current verification require stronger evidence than advisory or historical guidance. |

### Objective and claim matching

| ID | File and original source lines | Regex + other, before → after | Disposition | Rule family and justification |
|---|---|---:|---|---|
| R074 | `gamingClearEvidence.ts` 264, 336 | 1 + 1 → 1 + 1 | `RETAIN` | Generic build cues cannot fill a missing topic. Any combined mechanic and value assertion needs a linked predicate within a supported row. |
| R075 | `gamingStructuralEvidence.ts` 375, 377, 384–389, 403, 410, 415–417, 419–422, 425, 428, 430, 438, 459, 486, 578 | 13 + 13 → 13 + 13 | `RETAIN` | Objective and claim-shape vocabulary, named subjects and conflicting values protect intact linked records. |
| R076 | `gamingRetrievalPolicy.ts` 10–13, 16, 26 | 2 + 4 → 2 + 4 | `RETAIN` | Stop words, gameplay actions, grammatical heads and productive finite verbs distinguish claims from noun lists. |
| R077 | 17–23, 25, 27 | 8 + 1 → 8 + 1 | `RETAIN` | Requested counts, scope exceptions and ordered handoff templates preserve prerequisites and starting steps. |
| R078 | 28–40, 42–45, 63–65, 70, 79, 81–82 | 16 + 8 → 16 + 8 | `RETAIN` | Upgrade synonyms require a concrete method, compatible object and no future or negative qualification. |
| R079 | 48–57, 93, 103–104, 109–110, 114, 123, 129, 131, 135–136, 138, 150 | 18 + 7 → 18 + 7 | `RETAIN` | Checkpoint and narrated handoff grammar still limits arrival advice to an acquired action with the right actor. |
| R080 | 165, 171, 181, 183, 185, 187 | 6 + 0 → 6 + 0 | `RETAIN` | Quoted acquisition titles and compound request expansion preserve literal objectives and quantities. |
| R081 | 209, 213–214, 216, 220, 229–230, 233, 236–238 | 11 + 0 → 11 + 0 | `RETAIN` | Preference, contrast and choice cues keep undecided alternatives from silently selecting a branch. |
| R082 | 269–271, 282, 285, 295, 308, 316, 320, 323–324, 330, 335–341, 343–345, 347, 350–354, 357 | 29 + 0 → 29 + 0 | `RETAIN` | Research, citation, presentation and progress wording must not create or suppress a gameplay requirement. |
| R083 | 261, 371–372, 381, 396, 399–400, 403, 411, 413 | 8 + 2 → 8 + 2 | `RETAIN` | Applicability fillers, scope denials and recommendation words separate lexical ranking from factual coverage. |
| R084 | 435–448, 451, 457–458, 464, 486, 497–498, 511, 515, 531, 534–535, 538–539, 541, 544–545, 549, 554–555, 559, 561–562, 566, 568, 580 | 38 + 3 → 38 + 3 | `RETAIN` | Subject, finite predicate, metadata, scope and negative language prevent source-descriptive passages from becoming gameplay facts. |
| R085 | 590, 645–646, 650–654 | 7 + 1 → 7 + 1 | `RETAIN` | Adjacent requirements and conditions must stay attached to selected paragraphs. |
| R086 | 691–693, 704, 706 | 4 + 1 → 4 + 1 | `RETAIN` | Procedural and operation-setting requests distinguish explicit modes, prerequisites and actions. |
| R087 | 715, 718–719, 721–722, 729, 736–737, 740, 748, 750 | 11 + 1 → 11 + 1 | `RETAIN` | Imperative and gerund recognition, inflection and object matching enforce who does what to which target. |
| R088 | 769–774, 777, 783, 803, 839, 849, 865, 919 | 13 + 0 → 13 + 0 | `RETAIN` | Starting actions, selection continuity and registration prerequisites must be affirmative and complete. |
| R089 | 929, 935–936, 945–947, 950–951, 953, 967, 969–971, 975, 981–983, 987, 989, 1005, 1007, 1020, 1025, 1027 | 25 + 0 → 25 + 0 | `RETAIN` | Material counts, acquisition verbs and operation settings must match the exact requested task. |
| R090 | 1035–1037, 1043–1044, 1049, 1053, 1057, 1065–1066, 1077, 1080–1081, 1093, 1097, 1102, 1112–1113, 1121, 1130–1131, 1139, 1142, 1148, 1154, 1162–1163, 1169–1171 | 27 + 3 → 27 + 3 | `RETAIN` | Mechanic subjects, health and percentage aliases, predicates and conditions guard against unsupported effects, locations and tactics. |
| R091 | 1182–1185, 1191, 1202–1204, 1212, 1221–1222, 1225–1226, 1230, 1240, 1245, 1250, 1252–1255, 1261–1262, 1270–1271, 1274–1276, 1283–1284, 1290, 1294–1295, 1309 | 33 + 2 → 33 + 2 | `RETAIN` | Patch stat, absence, passive fix, irregular participle, direction and trigger checks distinguish changed effects from contradicted claims. |
| R092 | 1318, 1320 | 2 + 0 → 2 + 0 | `RETAIN` | Completion-title extraction binds the requested objective before any provider output is available. |
| R093 | 1325–1326, 1328–1332, 1334, 1351, 1353–1354, 1362, 1368–1371, 1375 | 13 + 4 → 13 + 4 | `RETAIN` | Completion vocabulary, owner, conflict, polarity, restriction and ending checks prevent detached or qualified instructions from qualifying. |
| R094 | 1379–1382 | 4 + 0 → 4 + 0 | `RETAIN` | Four substitutions still normalize entry, speech, return and following a route. Source eligibility and free-form comparison share those command keys. Removing one side could lose a supported action. |
| R095 | 1385–1390, 1392, 1400, 1403, 1414–1415, 1418, 1421–1422, 1428, 1430, 1441, 1451–1452 | 17 + 3 → 17 + 3 | `RETAIN` | Scene, reward, aside, collection, handoff and continuation rules keep the complete command sequence and destination. |
| R096 | 1464–1465, 1467, 1474–1476, 1496–1498, 1504, 1510, 1518–1519, 1523–1524, 1530, 1540–1541, 1551 | 19 + 0 → 19 + 0 | `RETAIN` | Narration, boundaries, outcome labels and qualified rows must belong to the correct objective. |
| R097 | 1567–1572, 1595, 1664, 1667, 1673 | 7 + 3 → 7 + 3 | `RETAIN` | Procedure extraction binds an intact route to a name and a supported endpoint before a fact is offered. |
| R098 | 1696–1702, 1724, 1743, 1748, 1751, 1757, 1763–1764 | 14 + 1 → 14 + 1 | `RETAIN` | Free-form answer grammar ties commands, negation, targets and explanatory wording to a supported procedure. |
| R099 | 1791–1793, 1808, 1821 | 4 + 1 → 4 + 1 | `RETAIN` | Free-form replies and independent replays still compare route wording with the supported action and destination. Exact selected replies skip this comparison. |
| R100 | 1845–1846, 1849–1850 | 4 + 0 → 4 + 0 | `RETAIN` | Generic requirement matching keeps affirmative prerequisite clauses distinct from incidental term overlap. |
| R101 | 1870–1872, 1877–1878, 1882, 1884–1885, 1891–1894, 1898–1899, 1905, 1907, 1910–1911, 1916–1917, 1920, 1924, 1926, 1933, 1935–1936 | 23 + 4 → 23 + 4 | `RETAIN` | Request coordination, literal target, confidentiality and restriction boundaries preserve independent objectives. |
| R102 | 1953–1954, 1964–1965, 1977, 1980, 1982, 1986–1989, 1994–1995, 2001, 2008–2009, 2013, 2016–2017, 2024–2030, 2037 | 13 + 14 → 13 + 14 | `RETAIN` | Scope, intent and relation clauses map original objectives, including build and team subrequests, to independently checked requirements. |

### Generation and delivery

| ID | File and original source lines | Regex + other, before → after | Disposition | Rule family and justification |
|---|---|---:|---|---|
| R103 | `gamingAnswerIntegrity.ts` 26–30, 98–99 | 7 + 0 → 7 + 0 | `RETAIN` | A request for citations and current claims cannot be silently ignored or inferred from an unrelated source title. |
| R104 | 106, 110, 113, 120, 122, 124, 129–130 | 7 + 1 → 7 + 1 | `RETAIN` | A direct affirmative action must not contradict an explicit restriction on the same verb and object. |
| R105 | 143–144, 168, 174 | 4 + 0 → 4 + 0 | `RETAIN` | Source-attribution claims and version abbreviations preserve sentence and citation scope. |
| R106 | 181, 191, 193, 196, 205, 209, 214, 217, 226, 231–233, 253, 269–271, 276, 288, 297, 305, 335, 345, 373, 395 | 24 + 0 → 24 + 0 | `RETAIN` | Patch labels, platform, limits, change type and release framing constrain each publisher claim independently. |
| R107 | 462, 485, 496–497, 502 | 4 + 1 → 4 + 1 | `RETAIN` | Question and heading grammar, source denials and required subjects prevent unrelated statements substituting for an objective. |
| R108 | 571, 576–580, 585, 588, 593–594, 609, 613 | 12 + 0 → 12 + 0 | `RETAIN` | Pronouns, subject inflections, mechanics and polarity tests check free-form answers against the supported source relationship. |
| R109 | `gamingGameplaySelection.ts` 35 | 0 + 1 → 0 + 1 | `RETAIN` | Catalog eligibility is determined from server-derived objective relations, never from a proposed evidence ID. |
| R110 | `gamingGuidePresentation.ts` 6–10, 12–14, 17, 20–22, 24, 27, 49, 93, 97, 105, 110–111, 113 | 18 + 3 → 18 + 3 | `RETAIN` | Sequence, sentence-start, abbreviation, caveat and list rules constrain optional reformatting so claims and conditions stay attached. |
| R111 | `gamingClearAnswerAudit.ts` 72–74 | 3 + 0 → 3 + 0 | `RETAIN` | Grounding and current-state language limits affirmative claims even when other metrics pass. |
| R112 | `gamingPipeline.ts` 301, 304, 307, 310–311 | 5 + 0 → 5 + 0 | `RETAIN` | Refusal and capability-only boilerplate must not become a completed guide. |

### Shared Trinity boundaries

| ID | File and original source lines | Regex + other, before → after | Disposition | Rule family and justification |
|---|---|---:|---|---|
| R113 | `trinity.ts` 171, 240, 809, 969 | 3 + 1 → 3 + 1 | `RETAIN` | Instruction markers, system labels and continuation shortcuts remain shared control and honesty checks. |
| R114 | `trinityStages.ts` 359, 363, 369–370, 376, 382 | 6 + 0 → 6 + 0 | `RETAIN` | Live verification, execution and storage phrasing cannot establish actual permissions. |
| R115 | `trinityHonesty.ts` 41, 132, 134, 136, 138, 140, 142, 144, 148, 150, 152, 156, 158, 161–163, 165–167, 170–175, 181, 183–184, 188, 190, 192 | 22 + 9 → 22 + 9 | `RETAIN` | Verification, system claims, game-owned saves, negation and limitation wording protect capability provenance. |
| R116 | 194, 196–198, 201–205, 210, 212, 214, 216, 229, 231, 233, 235, 243, 249, 256, 261, 269–270, 273, 275–276, 283 | 24 + 3 → 24 + 3 | `RETAIN` | Shared disclaimer, requested-artifact, style and current-fact controls prevent unsupported scope or execution implications. |
| R117 | 474, 476, 494, 617, 705–706, 710–712, 714–715, 717–718, 725, 728, 730–731, 760 | 14 + 4 → 14 + 4 | `RETAIN` | Publisher limitations, clause boundaries, scope tokens and local denials distinguish allowed excerpts from independent assertions. |
| R118 | 811, 814, 817, 820, 855, 858, 860–861, 865–866, 880, 884, 889, 894, 897, 911–915, 921, 923–924, 937, 939, 941–942 | 26 + 1 → 26 + 1 | `RETAIN` | Execution claims, artifact examples and explicit denials are checked against actual tool evidence. |
| R119 | 1474, 1485, 1516, 1520–1521, 1529–1530, 1532, 1542, 1547, 1550–1552, 1555, 1558–1559, 1572, 1593–1597, 1599, 1602, 1604, 1606, 1611, 1614, 1676, 1693, 1698, 1717, 1740 | 31 + 2 → 31 + 2 | `RETAIN` | First-person persistence and state assertions require independent execution or verification authority. |
| R120 | 1767, 1776, 1780, 1784, 1789, 1791–1792, 1825–1830, 1854, 1857, 1867, 1870, 1873, 1876 | 39 + 1 → 39 + 1 | `RETAIN` | Maximum word counts and output preferences belong to the shared answer controls. |
| R121 | 1962, 1982, 2109, 2125, 2214, 2219–2220, 2222–2223, 2225, 2229, 2231, 2247, 2321, 2328, 2335, 2351, 2499, 2586, 3062–3063, 3067–3069, 3278, 3284, 3580 | 27 + 1 → 27 + 1 | `RETAIN` | Capability notices, unsupported claims, duplicate caveats and abrupt endings remain subject to final honesty review. |

### Changed language rules

| ID | File and original source lines | Regex + other, before → after | Disposition | Rule family and justification |
|---|---|---:|---|---|
| R122 | `gamingRetrievalPolicy.ts` 563 | 1 + 0 → 1 + 0 | `SIMPLIFY` | Reuse the existing generic imperative test for attributed commands. Its move to a shared constant does not remove a regex. |
| R123 | 1120 | 1 + 0 → 1 + 0 | `SIMPLIFY` | The same effect predicate now handles the passive construction in both acquired text and an answer. Subject and condition checks remain. |
| R124 | 1129 | 1 + 0 → — | `REMOVE` | The shared predicate replaces the delivery-only passive acceptance branch. |
| R125 | 1050 | 1 + 0 → 1 + 0 | `RETAIN` | Explicit negative or non-action subjects prevent a passive statement from licensing an unsupported effect. |
| R126 | new at 1374 | — → 1 + 0 | `RETAIN` | Veto dependent continuations to avoid dropping a subsequent condition that refers back to the effect. |
| R127 | 1340 | 1 + 0 → 1 + 0 | `RETAIN` | The veto for a detached warning also covers prerequisites and required inputs. |
| R128 | new at 1336, 1339, 1352, 1355–1357 | — → 4 + 2 | `RETAIN` | Verify a unique proposed name, including quote boundaries. A short framing vocabulary and residual completion cues remain decisive. An advisory title alone does not establish intent. |
| R129 | 1566 | 1 + 0 → 1 + 0 | `RETAIN` | Capture the named player-result prefix separately so an unfamiliar first verb stays bound to the same objective and a concrete object. |
| R130 | new at 2040 | — → 1 + 0 | `RETAIN` | Require a location claim when the player asks where to find a subject. Materials retain their separate acquisition checks. |
| R131 | 1324 | 0 + 1 → 0 + 1 | `SIMPLIFY` | The completion verb vocabulary remains in conservative paths. Strong attributed directives can now name an unfamiliar action without growing the list. |
| R132 | `gamingAnswerIntegrity.ts` 492 | 1 + 0 → 1 + 0 | `SIMPLIFY` | Apply the same denial-of-coverage veto to source spans during selection and to unbound prose in the legacy path. |
| R133 | `gamingDocumentExtraction.ts` 261, 275 | 2 + 0 → 1 + 0 | `SIMPLIFY` | Actionability and catalog detection now reuse one action grammar. The eligibility test is unchanged. |
| R134 | `gamingQuestionFreshnessPolicy.ts` 70, 113 | 2 + 0 → 1 + 0 | `SIMPLIFY` | Recent-change wording is shared between classification and freshness disposition. |
| R135 | 114 | 1 + 0 → 1 + 0 | `SIMPLIFY` | One historical-scope predicate also serves the hybrid workflow. |
| R136 | `gamingHybridKnowledge.ts` 722, 1133 | 2 + 0 → — | `REMOVE` | Two duplicate historical-scope patterns now call the shared freshness predicate. |
| R137 | `gamingQuestionFreshnessPolicy.ts` 120–123 | 4 + 0 → — | `REMOVE` | The earlier live-status decision already covers these four event and maintenance alternatives. |
| R138 | `gamingRetrievalPolicy.ts` 508, 516 | 2 + 0 → 1 + 0 | `SIMPLIFY` | One continuation rule serves both passes over adjoining claims. |
| R139 | 807, 821 | 2 + 0 → 1 + 0 | `SIMPLIFY` | The same veto for negatives and exceptions applies before and after selection. |
| R140 | 713–714, 837–838 | 4 + 0 → 2 + 0 | `SIMPLIFY` | Both instruction paths share player and sequence prefix stripping. |

### Delegation and removal by call path

The following entries describe control flow. The table above counts the underlying syntax once, even where a rule still serves a different path.

| Original site | Disposition | Replaced use and remaining authority |
|---|---|
| `gamingHybridKnowledge.ts` 1225–1229, `gamingRetrievalPolicy.ts` 1315–1321 | `DELEGATE_FRONTEND` | On semantic v2 the host can nominate the objective instead of requiring a fixed position in the question. The backend still binds the literal name and tests residual intent and scope. The frontend cannot invent a goal. |
| `gamingGameplaySelection.ts` 117–139 | `DELEGATE_TRINITY` | Trinity is asked to interpret competing procedures and wording among admitted facts. The backend checks complete facts, quantity conflicts, duplicate blocks, requirement membership and exact source text. This does not delegate the initial source-eligibility grammar. |
| `gamingGameplaySelection.ts` 134 | `REMOVE` | Exact rendering replaces the second interpretation of the chosen facts as free prose. |
| `gamingHybridKnowledge.ts` 987 | `SIMPLIFY` | At delivery, require the exact bound presentation on the selected path. General coverage still applies elsewhere. A mismatched delivery binding fails directly. |
| `gamingClearSource.ts` 904, 919 | `SIMPLIFY` | Partial source screening now shares the scoped procedure vocabulary with passage checks. Source identity and complete procedure support remain independent. |
| `gamingRetrievalPolicy.ts` 1969 | `RETAIN` | A new application of the same title parser binds an explicitly quoted sibling to the preceding completion request. Frontend focus does not propagate to the sibling. |
| `gamingStoredEvidenceCore.ts` 421, 429–431 | `REMOVE` | After the early return for required coverage, the legacy scorer could never have a nonempty requirements list. Removing this dead path eliminates three call sites and saves no provider work. |

### Scanned files without a counted semantic site

These files supply types, infrastructure, transit, configuration, validation, citations, capability checks or prompt text. Syntax-only checks and forwarding calls are not new language rules. Names omit `.ts`.

- `src/chatgpt/` — `gaming`, `gamingAuth`.
- `src/core/db/repositories/` — `gamingSourceRepository`.
- `src/core/logic/` — `trinityGenerationFacade`.
- `src/modules/` — `arcanos-gaming`.
- `src/routes/` — `chatgptGamingMcp`.
- `src/services/` — `arcanos-gaming`, `gaming`, `gamingArchiveResources`, `gamingBuildResourceSchema`, `gamingConfig`, `gamingDocumentEvidence`, `gamingDurableDocumentChunks`, `gamingEvidenceSelection`, `gamingPatchSelection`, `gamingPromptBuilder`, `gamingSourceAccessAuth`, `gamingSourceBodyParser`, `gamingSourceHttpBoundary`, `gamingSourceHttpRoutes`, `gamingStoredKnowledge`.
- `src/shared/chatgpt/` — `gamingMcpContract`.
- `src/shared/gaming/` — `gamingClaimCorroboration`, `gamingClearAnswerBinding`, `gamingCurrentnessRegistry`, `gamingCurrentnessRegistryTypes`, `gamingDocumentProjectionCore`, `gamingEvidenceUnits`, `gamingExecutionBudgetCore`, `gamingGameRegistryTypes`, `gamingGenerationBudgetCore`, `gamingGrounding`, `gamingGuideIntakeCore`, `gamingGuideResponseCore`, `gamingHybridContract`, `gamingPresentedAnswerBinding`, `gamingPublisherExtractionProfileData`, `gamingRecoveryResponse`, `gamingSourceAcquisitionCore`, `gamingSourceAuthority`, `gamingSourceEvaluation`, `gamingSourceFamilyData`, `gamingSourceTransportData`.
- `src/shared/http/` — `publicGamingPath`.
- `src/transport/http/` — `gamingIngressAudit`.
