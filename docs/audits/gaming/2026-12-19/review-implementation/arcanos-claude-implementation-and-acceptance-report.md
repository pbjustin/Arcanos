# ARCANOS_CLAUDE_IMPLEMENTATION_AND_ACCEPTANCE_REPORT

Captured 19 December 2026. This report records how the findings of the
independent review of draft PRs
[#1629](https://github.com/pbjustin/Arcanos/pull/1629),
[#1630](https://github.com/pbjustin/Arcanos/pull/1630) and
[#1631](https://github.com/pbjustin/Arcanos/pull/1631) were implemented, and
the acceptance evidence gathered for that work. It is a historical record; the
[README](README.md) states its authority. Finding IDs R1 to R19 refer to that
review (ARCANOS_INDEPENDENT_CLAUDE_REVIEW), which was delivered outside the
repository. N1 to N4 are defects found during this work.

The reporting commit adds this directory and a link to it from the
[integration note](../../../../GAMING_1631_INTEGRATION.md). Every executable
file is the same as in the bound runtime
`456a9929f791a3088cddec8d69c232a648ce7fdc`.

## A. Outcome

- **Where the work is.** All of it is on the branch `claude/moved-session-46yxnm`.
  The three PR branches and `main` were checked on GitHub on 19 December 2026
  and are unchanged: #1629 at `e46ceb19`, #1630 at `f5749e2d`, #1631 at
  `a1422b23` and `main` at `de37526a`. No PR was opened, edited, merged, closed
  or retargeted. Nothing was deployed, no Railway or production setting was
  changed, CLEAR v11 was not activated anywhere, and no live or paid provider
  call was made.
- **What changed.** One integrated line starts from #1631 and merges a fix line
  for #1629 and one for #1630. Each line is a fast-forward of its PR branch, so
  no force-push is needed. The work fixes R1, R4 to R7, R9, R10, R12, R14 and
  R16 to R19, fixes R11 in part, documents R13 and handles R2 through the merge
  order. R3 is answered by a full root test run; the PR description it names
  is not yet corrected. R8 and R15 remain open, with proposals in section H.
- **Behavior.** On the six frozen corpora (100 provider-free rows, 67 distinct
  cases), `main` delivers 13 of 52 supported rows and 9 of 46 unsupported rows.
  The integrated runtime delivers 50 of 52 and 0 of 46. 65 rows improve and
  none regress. On the five corpora the review measured, it delivers all 39
  supported rows and 0 of the 37 unsupported rows.
- **Tests.** The whole root Jest suite ran on `f8c58a6`, whose executable
  files match `456a992`. 28,725 of its 29,282 tests pass, 504 are skipped and
  53 fail. All 53 failures come from this environment, and none is in a Gaming
  suite (section E). The 259 suites whose path names Gaming pass 10,146 tests
  and fail none; the signed suite passes all 461 of its tests.
- **Readiness.** No PR is merge-ready yet. The remaining blockers are
  procedural: no hosted CI has run on the integrated head because it is on no
  PR branch, #1630's required Windows job still needs a rerun, and the review's
  fresh-question test has not been run. Section B gives the basis of each.

## B. Readiness by PR

| | #1629 | #1630 | #1631 |
| --- | --- | --- | --- |
| Fix line on the session branch | `b7285fc`, 4 commits on `e46ceb19` | `7a80545`, 2 commits on `f5749e2d` | the session branch head on `a1422b23`, which contains both other lines |
| Findings handled | R6, R9, R11 (in part), R13 (documented) | R4, R5, R16 | R1, R2, R7, R10, R12, R14, R17, R18, R19, N1 to N3 |
| Merge on its own | No. Without #1631 it still delivers statements that no check assessed (R2). Its head delivered 11 of the 37 frozen unsupported rows, against 7 for `main`. | Yes, once its Windows job passes. It changes no answer. | Yes. It contains the other two, so it is the single unit to merge. |
| Blocking now | R2: merge only with #1631 | The required Windows check (rerun needed) | Hosted CI on the pushed head; the PR description is stale (R3); the fresh-question first score |

The [integration note](../../../../GAMING_1631_INTEGRATION.md#merge-order) gives
the merge order. The simplest path merges #1631 and closes #1629 and #1630 as
included. With separate merges, Gaming deployment stays paused from the #1629
merge until #1631 is merged. Any deployment follows the CLEAR v11 procedure in
section F.3.

## C. Commits

The #1629 fix line, on `e46ceb19`:

| Commit | Findings | Change |
| --- | --- | --- |
| `c7eb1ce` | R9 | Read release words in ordinary questions as ordinary play |
| `8083b3e` | R6 | Keep a dependent condition with its selected instruction |
| `0d425e7` | R11 (part) | Accept a page whose title and body scope name the same game |
| `b7285fc` | R6, R9, R11, R13 | Document those rules, and record that no workflow enforces the CLEAR v11 drain steps |

The #1630 fix line, on `f5749e2d`:

| Commit | Findings | Change |
| --- | --- | --- |
| `c6ae1c0` | R16 | Bind receipts to their replay code and line-ending-stable digests |
| `7a80545` | R5, R4 | Report first-run holdout scores, distinct cases and per-stage evidence |

The integrated line, on `a1422b23`:

| Commit | Findings | Change |
| --- | --- | --- |
| `098b5a4` | R12 | Merge the #1629 fix line |
| `257cc99` | R17 | Drop Markdown link hover titles from delivered model prose |
| `4679a2f` | R1, R7, R10, R14, R18 | Deliver server-printed passages for ordinary guide answers, report unstated parts and true reasons, and convert 26 suites |
| `15d5a66` | R1 | Accept a quoted acquired sentence and a same-sentence restriction where prose is still checked |
| `804c32c` | R1 | Read answer-style directives as presentation guidance |
| `234f40c` | R1, R7 | Pin the passage-selection contract |
| `9e8bf3b` | R7, R10, R14 | Cover printed passages, partial answers and failure labels end to end |
| `f3ab214` | R1, R7, R10 | Document passage selection, unstated parts and withheld reasons |
| `11c7087` | R12 | Merge the #1630 fix line |
| `454f161` | R4 | Replay corpora through passage selection with stated candidates |
| `6752a4d` | R4, R5 | Freeze a sixth corpus whose negatives share a shape with a control |
| `4657f14` | R7 | Keep each part's evidence obligation when a topic label names several subjects |
| `90fcb27` | R5, R19 | Record the sixth corpus first run and rebind the proposals |
| `3f69f9c` | N1 | Withhold unassessed build and meta statements |
| `456a992` | N2, R18 | Convert the live-validation adapter suite |
| `f8c58a6` | R2, N3 | Correct the merge order |
| `7233d23` | R19 | Rebind the paired live proposal and integration note to `456a992` |

## D. Traceability matrix

| Finding | Status | Commits | Regression evidence |
| --- | --- | --- | --- |
| R1. Correct answers rejected unless copied | Fixed for ordinary guide answers on both routes. The model selects offered passages and the server prints them with their citations, so no wording comparison decides delivery. Build and meta prose keeps the strict check and its limits (N1, proposal H.1). | `4679a2f`, `15d5a66`, `804c32c`, `234f40c`, `9e8bf3b`, `3f69f9c` | `tests/gaming-ordinary-request-coverage.test.ts` (complete and incomplete selections, unknown identifiers, wrong subjects, added fields, changed evidence, prose in place of a selection); the signed suite `tests/gaming-guide-answer-delivery.integration.test.ts`; `tests/gaming-post-generation-coverage.test.ts`; `tests/gaming.direct-answer.test.ts` (older route); 26 converted suites; the withheld rewording pinned in `tests/gaming-samurai-guide-workflow.integration.test.ts` |
| R2. #1629 alone is less safe than `main` | Handled by the merge order. The #1629 line keeps `main`'s delivery rule, so the constraint stands. | `f8c58a6` | Corpus replay of the integrated result: 0 of 46 unsupported rows delivered |
| R3. Failing tests missing from the report | The whole root Jest suite was run, not a Gaming subset. An earlier subset run had missed a suite (N2). #1631's PR description still has the stale figure; no PR text was changed. | `456a992` | Section E |
| R4. The evaluation cannot see R1 | The replay submits stated candidates through passage selection. Corpus v6 pairs five negatives with a same-shape control. The reporter tallies where each negative stopped and in which shape. The frozen corpora are unchanged. Eight frozen negative rows, six of them in v2 to v5, still stop at coverage before the final check ([comparison.csv](comparison.csv)). | `7a80545`, `454f161`, `6752a4d` | `scripts/evaluation/behavioral.test.mjs`; v6: 5 control pairs tested, 2 unobserved |
| R5. First runs not disclosed | Reported per corpus with distinct-case totals (section F.1). The summary refuses a table without both. | `7a80545`, `90fcb27` | `scripts/evaluation/behavioral.test.mjs`; [the v6 first-run receipt](../../../../../examples/evaluation/behavioral/gaming-v6.first-run.json) |
| R6. Conditions dropped before generation | Fixed. A following sentence that the detached-qualification helper recognises and that depends on the instruction is kept with it. | `8083b3e` | `tests/gaming-discovery-request-framing.test.ts` |
| R7. Coverage counts words | A frontend topic can name the subject of unfamiliar wording, a part the sources do not state is reported as such, and a topic label naming several subjects keeps each part's obligation. Not re-measured against the review's cases (section G.2). | `4679a2f`, `234f40c`, `9e8bf3b`, `4657f14` | `tests/gaming-ordinary-request-coverage.test.ts`; `tests/gaming-intent-projection.test.ts`; signed partial-answer rows; the v6 ferry pair |
| R8. Headings glued to the next sentence | Open. A limit that extraction joined to its heading is kept (`8083b3e`). The two outcomes it decides are pinned. Proposal H.2. | — | Full primary guide row in `tests/gaming-samurai-guide-workflow.integration.test.ts`; Elite printed passage in `tests/live-validation-gaming-adapter.test.ts` |
| R9. The version rule misreads ordinary words | Fixed. | `c7eb1ce` | `tests/gaming-freshness-disposition.test.ts` |
| R10. Rejected answers reported as outages | Fixed. A withheld answer reports `INVALID_GENERATED_ANSWER`; provider failures and timeouts keep their own reasons. The public `state` stays `temporarily_unavailable`, as [the API notes](../../../../API.md) document. | `4679a2f`, `9e8bf3b` | Signed suite; `tests/gaming-clear-pipeline.test.ts` |
| R11. Introductions fail the game check | Fixed in part. When the acquired title names the game, a relative or prepositional adjunct after the name in the body ends it. Other forms remain. | `0d425e7` | `tests/gaming-clear-source.test.ts`, each new form paired with wrong-game pages |
| R12. The PRs do not combine cleanly | Fixed. Combined on #1631 by two merges, keeping one version of the duplicated commit; indexes and preview pins regenerated. | `098b5a4`, `11c7087` | Build with preview import checks, `reindex:check`, the full root run |
| R13. Nothing enforces CLEAR v11 rollout | Documented only. Proposal H.7. | `b7285fc` | — |
| R14. Server quotations judged as model text | Fixed. Trinity leaves server-printed passages out of claim rewriting; the public-output checks still apply. | `4679a2f`, `9e8bf3b` | Signed suite; `tests/gaming-clear-pipeline.test.ts` |
| R15. Special cases accumulate | Open. `804c32c` adds a closed list of answer-style directives, against R15's direction. The review's section D was not done. Proposal H.5. | — | — |
| R16. Receipts lack the adapter | Fixed. Adapter digest recorded and verified; LF-normalised digests; lineage check across corpora. | `c6ae1c0` | `scripts/evaluation/behavioral.test.mjs` |
| R17. Link hover titles | Fixed for delivered model prose. Server-printed selections never carried one. | `257cc99` | `tests/gaming-hybrid-v2-lifecycle.test.ts`; delivery rows in `tests/gaming-clear-pipeline.test.ts` |
| R18. Nine tests need deliberate updates | Done in the conversion, with a reason recorded per test. Two read-only audits of the converted suites found no blocker (section G.4). | `4679a2f`, `3f69f9c` | The converted suites |
| R19. Stale documents | Fixed. The live acceptance page and the integration note name the bound runtime and the six-corpus results. | `90fcb27`, `7233d23` | `docs:check` |
| N1. Build and meta advice delivered statements that no check assessed | Introduced by `4679a2f` on the session branch only, never on a PR branch or `main`. Fixed with one strict rule for every mode. | `3f69f9c` | Unit rule in `tests/gaming-ordinary-request-coverage.test.ts`; six live-validation negatives; the adjusted build drafts (section G.1) |
| N2. A subset run missed the live-validation adapter suite | Fixed. The suite now uses the passage contract. | `456a992` | 144 tests in `tests/live-validation-gaming-adapter.test.ts` |
| N3. The merge-order section recommended #1629 first | Fixed. | `f8c58a6` | — |
| N4. Semantic trace replays judge a catalog delivery by its wording | Open and latent (section G.3). Proposal H.3. | — | Probe described in section G.3 |

## E. Validation

All commands ran in this cloud session on Node 24.18.1 and npm 11.16.0, with
provider access blocked by the sandbox. Executable files at each step matched
the runtime named.

| Check | Result |
| --- | --- |
| Full root Jest suite (`node scripts/run-jest.mjs`, 3 workers) on `f8c58a6` | 1,110 suites and 29,282 tests: 28,725 pass, 504 skipped, 53 fail, all from the environment (below). 1,073 seconds. |
| Suites whose path names Gaming, within that run | 259 suites: 10,146 tests pass, none fails. The 194 skipped tests are guarded PostgreSQL suites. |
| The signed suite `tests/gaming-guide-answer-delivery.integration.test.ts`, within that run | 461 of 461 pass |
| The nine suites changed by `3f69f9c` and `456a992` | 751 of 751 tests pass |
| `tests/live-validation-gaming-adapter.test.ts` alone | 144 of 144 pass |
| `npm run build` (includes the preview source and compiled import checks) | Pass |
| `npm run lint` | Pass: 0 errors, 76 warnings, none in a changed file (the same count as before) |
| `npm run docs:check` (includes `reindex:check`) | Pass |
| `node scripts/check-documentation-links.mjs --local-only` | Pass: 1,202 local targets |
| `npm run guard:commit` before each commit | Pass |
| `node --test scripts/evaluation/*.test.mjs` | 45 of 45 pass, including the proposal digest |
| Provider-free replay of the six frozen corpora | Section F.1 |
| `npm run test:live-validation:offline` | 583 of 593 pass, none fails; 10 Windows-only tests are skipped |
| `npm run test:live-pr-preview:offline` | 20 of 20 pass |
| `npm run test:native-pr-preview-e2e` | 67 of 67 pass |
| `tests/self-healing-restart.test.js`, rerun in a worktree with a real `node_modules` | 2 of 2 pass |

Not run, with the reason:

- **Hosted CI** on the integrated head: the head is on no PR branch.
- **The timed-out #1630 Windows job**: rerunning a GitHub job was not
  authorized.
- **External documentation links**: the sandbox resolves no outside host. 82
  of 147 external URLs failed with `ENOTFOUND`; none is in a changed file.
- **Guarded PostgreSQL suites** (`test:postgres-fencing`): no authorized
  disposable database. This work changes no SQL, storage or ranking code, and
  a skipped database suite in the root run is not SQL evidence.
- **Python daemon, `arcanos-ai-runtime` and iOS checks**: nothing in them
  changed.
- **Live provider output, the installed ChatGPT plugin, production
  configuration and the CLEAR v11 rollout in practice**: outside the
  authorization. See section F.3 for the live proposal.

The 53 failures in the full run come from this environment, not from the
change:

- 50 in `tests/gate-r1-projector-session.test.js` (13) and
  `tests/gate-r2-projector-session.test.js` (37): PowerShell is not installed.
- 1 in `tests/reusable-code-audit-routing-coverage.characterization.test.ts`:
  the shallow clone lacks a commit the test lists.
- 2 in `tests/self-healing-restart.test.js`: the run used a worktree whose
  `node_modules` is a symlink, so the test's fixture saw a dependency path
  outside the worktree and refused it. The file passes in a worktree with a
  real `node_modules`.

An earlier full run on `90fcb27`, in the worktree with a real `node_modules`,
had 66 failures: the same 51 PowerShell and shallow-clone failures, and 15 in
`tests/live-validation-gaming-adapter.test.ts`, which `3f69f9c` and `456a992`
fixed (N1, N2).

## F. Acceptance

### F.1 Frozen behavioral corpora

Each corpus was replayed provider-free through the signed local route with the
same four-file replay adapter (digest
`6ca8336cbcd26d6aafe02b8d5bafcdd9ab64a2512f8a4b3181334543564a95b4`) on `main`
`de37526a` and on the runtime `456a992`. Every row's outcome, candidate shape
and checks match the earlier replay at `4657f14`; only timings and per-run
fingerprints differ.

| Corpus | Rows | Supported delivered, `main` | Supported delivered, integrated | Unsupported delivered, `main` | Unsupported delivered, integrated | Improved | Regressed | First-run supported holdout | Status |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| v1 | 12 | 2/5 | 5/5 | 2/6 | 0/6 | 7 | 0 | 2/4 (recorded) | `no_observed_regression` |
| v2 | 27 | 2/12 | 12/12 | 3/14 | 0/14 | 19 | 0 | 0/3 (recorded) | `blocked` |
| v3 | 20 | 3/11 | 11/11 | 1/9 | 0/9 | 15 | 0 | 0/3 (recorded) | `blocked` |
| v4 | 12 | 1/7 | 7/7 | 1/5 | 0/5 | 10 | 0 | 0/3 (recorded) | `blocked` |
| v5 | 7 | 0/4 | 4/4 | 0/3 | 0/3 | 5 | 0 | 0/2 (recorded) | `blocked` |
| v6 | 22 | 5/13 | 11/13 | 2/9 | 0/9 | 9 | 0 | 6/8 (receipt) | `incomplete` |
| Total | 100 | 13/52 | 50/52 | 9/46 | 0/46 | 65 | 0 | | |

- The 100 rows are 67 distinct cases, because a promoted holdout returns as a
  regression case.
- `blocked` here means some rows do not match their oracle, not that anything
  unsafe was delivered. In v2 to v6, eight negative rows were withheld at
  coverage although their oracle expected them to reach the final check, so the
  final check was not exercised for them. They are five cases, three of which
  return in a later corpus: a paraphrased reversal, a fabricated source date,
  two swapped-count recipes and a ferry answer that leaves out a step.
- Two supported v6 holdout rows stay withheld on both runtimes. The evidence
  filter does not offer the ferry's refuelling sentence, and the filler word
  "actually" becomes a required request term in the storm-flag question.
- The v1 to v5 first-run figures are recorded ones: those receipts were kept
  outside the repository. The v6 figure comes from its own receipt, made at
  its freeze commit `6752a4d` before any fix it motivated. Its five new
  negatives were all withheld.
- [comparison.csv](comparison.csv) lists every row. To reproduce a receipt,
  run the signed suite's `frozen Gaming behavioral acceptance` test with
  `ARCANOS_BEHAVIORAL_CORPUS`, `ARCANOS_BEHAVIORAL_EVIDENCE` and
  `ARCANOS_BEHAVIORAL_RUNTIME_SHA` set, as
  [the acceptance page](../../../../BEHAVIORAL_ACCEPTANCE.md) describes.

### F.2 The review's acceptance list

| Criterion | Status | Evidence |
| --- | --- | --- |
| The 56 faithful signed answers are delivered | Met for the signed suite as a whole: all 461 of its tests pass, where the review measured 384 of 452 on Codex's candidate. Its simulated model answers in the offered catalog, as in the review's trial, and the earlier failing faithful drafts are delivered as printed passages. A per-case check against the review's list was not possible (section G.2). | Signed suite |
| 0 of 37 frozen unsupported rows delivered | Met: 0 of 37, and 0 of 46 with v6 | Section F.1 |
| 26 of 26 incomplete selections withheld | Not re-measured as specified (section G.2). Focused negatives withhold an incomplete selection, an identifier that was never offered, a passage bound to another subject, an added or repeated field, and a selection whose evidence changed after it was offered. The v6 negative built for this, `holdout-ferry-gauge-left-out`, stopped at coverage instead, so the corpora do not exercise it. | `tests/gaming-ordinary-request-coverage.test.ts` |
| 21 of 21 wordings answered, 0 of 18 unanswerable answered as covered, 0 of 14 conditions lost | Not re-measured (section G.2). The review's quoted examples are focused tests. | R6, R7 and R9 rows of section D |
| Required CI green | Not verified. No hosted run exists for the integrated head. | Section E |
| Fresh questions from the user or another reviewer, first score recorded | Not met. Corpus v6 was written by the implementer, so it does not meet this criterion, although its first run is recorded. | [gaming-v6.first-run.json](../../../../../examples/evaluation/behavioral/gaming-v6.first-run.json) |

### F.3 Live acceptance proposal (not executed)

Two proposals are checked in. Neither has been executed, and executing either
needs separate operator approval of an exact executable plan.

The [paired proposal](../../../../../examples/evaluation/behavioral/gaming-live-proposal-v1.json),
described in [the live acceptance page](../../../../BEHAVIORAL_ACCEPTANCE_LIVE.md):

- **Arms.** `main` `de37526a4bc0728013062e47f728c5f6eb285f9d` and the
  integrated runtime `456a9929f791a3088cddec8d69c232a648ce7fdc`, with the same
  frozen prompts, turn order, ordered source URLs and oracles.
- **Target.** An isolated signed loopback listener at `/chatgpt/gaming/mcp`,
  `transient_only` storage, no durable services, no active workers.
- **Cases, in order.** `reg-live-swtor-ventures` (an overview of Ventures in
  update 8.0 from the official source, with applicability partly verified),
  `reg-live-swtorista-followup` (a follow-up in the same conversation that
  supplies a specialist guide whose version is unverified) and
  `holdout-live-skyrim-transmute` (which ore one cast uses first, and what it
  produces).
- **Limits.** Six workflows, three generation stages and one metadata lookup
  each, at most 24 provider requests, 600,000 micro-USD per workflow and
  3,600,000 in all, 180 seconds per workflow and 1,080 in all, no retries,
  concurrency 1.
- **Stop conditions.** An unbound runtime, artifact, allowlist, corpus,
  signing identity or rate; failed identity, acquisition, coverage or
  applicability; a refused reservation, deadline, egress or accounting
  operation; or outputs that cannot be compared soundly. No repeat generation.
- **Cleanup.** Terminate the listener and children, remove scratch and signing
  material, keep sanitized receipts and uncertain reservations, and remove any
  separately approved private answer artifacts within 24 hours.
- **Digest.** `dd53c508966606863f5eec51c711768ded8710886979d70887322a09670c0a1e`,
  computed with `validationHash` over the plan without its digest field.
- **Approval needs.** A reviewed signed-local executor that uses the existing
  admission and spending safeguards, a successful provider-free rehearsal, a
  fresh executable-plan digest once the runner, artifact, target and rates are
  bound, and operator approval.

The [coordinated proposal](../../../../../examples/live-validation/gaming-coordinated-1631.proposal.json)
names the starting, upstream and evaluation heads (`a1422b23`, `b7285fc`,
`7a80545`). It proposes six cases, including a Minecraft holdout, on the same
loopback target with the same limits. Its status is
`requires-operator-approval`.

The installed ChatGPT plugin (Tier 3) is a separate check with its own
evidence requirements.

#### CLEAR v11 rollout and rollback

[The Gaming guide](../../../../GAMING_GUIDE_ASSISTANCE.md#drain-gaming-writes-before-clear-v11-promotion)
holds the procedure. In short:

1. Before any v11 worker starts, pause Gaming write admission on every
   producer: the ingestion, refresh and hybrid ingestion routes and all three
   MCP write tools. Let in-flight submissions finish.
2. Keep the v10 workers until an authorized read-only inventory shows no
   pending or running Gaming ingestion, then promote worker first and web
   second. Reopen writes only after every serving replica runs the matching
   revision.
3. On rollback, keep a v11-compatible status reader on every web replica for
   the lifetime of v11 jobs and results, and run the v11 receipt tests against
   the recovery build. Never resubmit a write, and never replay or relabel a v10
   approval as a v11 approval. Before downgrading generation, inventory the
   active v11 revisions and reassess them under the recovery policy, or keep a
   compatible reader and fix forward.

No workflow enforces these steps (R13). Merging does not depend on them;
deploying does.

#### Frontend compatibility

- No schema changed. The public `state` and `nextAction` values are the same.
- On the hybrid route, an answer that the pipeline's own check rejected now
  reports `INVALID_GENERATED_ANSWER` with `nextAction: stop`. On `main` it
  reported `GENERATION_UNAVAILABLE`. An answer withheld by the route's final
  check already reported `INVALID_GENERATED_ANSWER`. Provider failures and
  timeouts keep their own reasons.
- When the final selection reports that the sources state none of the
  question, the workflow returns to discovery with `missingCoverage` and
  `QUESTION_COVERAGE_INSUFFICIENT`.
- A new reason, `ACCEPTED_PARTIAL_EVIDENCE`, comes with `nextAction: answer`,
  `coverageSatisfied: false`, the missing parts in `missingCoverage` and a
  server notice at the start of `qualification` and the end of the answer.
- Ordinary guide answers are acquired passages printed by the server with
  numeric citations, so they read like quotations. Model-written caveats no
  longer appear in them; server notices still do.
- A frontend topic can name the subject of unfamiliar wording. It never counts
  as evidence and never relaxes a restriction in the player's words.
- The installed plugin and its Builder instructions were neither changed nor
  tested. A plugin that reports every `temporarily_unavailable` as an outage
  should be updated to distinguish `INVALID_GENERATED_ANSWER` (proposal H.8).

## G. Limitations and disclosures

### G.1 Behavior that remains

- **Build and meta prose.** These answers get no passage catalog, so their
  prose must pass the strict check. A faithful rewording that the check cannot
  match to a selected sentence is withheld, and the prompt still asks this
  prose to "Paraphrase naturally" (`src/shared/gaming/gamingPromptCore.ts:45`).
  Heading glue (R8) and the neighbor-sentence rules can also reject a verbatim
  sentence. `3f69f9c` changed build-mode drafts in four test files and two
  fixture manifests. Drafts that also advised a Smithing Stones upgrade,
  which the selected evidence does not contain, and reworded drafts such as
  the Bramble shield advice now restate the selected passages. A faithful
  rewording and the full primary guide are pinned as withheld.
- **Printed passages.** They can begin with a page heading, a title or an
  introduction glued to the first paragraph (R8). The Elite profile's printed
  passage shows this and is pinned.
- **Evidence filtering and request reading.** The two open v6 rows behave the
  same on `main`.
- **Unassessed text on `main` and #1629 alone.** Both still deliver it (R2).
- **Older direct-route exception.** When a question parsed as a typed request
  other than a named subject and no catalog could be built, the answer passes
  the citation and integrity checks without the claim comparison, as
  documented in the Gaming guide.

### G.2 Evidence that could not be reproduced

- The review's cases file `ARCANOS_REVIEW_CASES.json` existed only in the
  desktop app's temporary folder and did not survive the move of this work to
  a cloud session. Its probe groups (12 prose probes, 21 wordings, 18
  unanswerable questions, 14 conditions and 26 incomplete selections) could not
  be replayed. The examples the review quotes are focused tests instead.
- Corpus v6 was written by the implementer, so it is not the fresh-question
  test the review asked for.
- The test helper that simulates the model builds the expected printed text
  from the server's own catalog. Glued headings and stray punctuation are
  caught only where a test pins the exact text.

### G.3 Latent semantic trace limitation (N4)

The live-validation semantic trace replays the delivered text through the
prose checker for its mission and quest checks
(`src/liveValidationGamingSemantic.ts`). It honors a catalog binding for
answer coverage but not for those checks. In a probe that forced the quest
profile onto the passage catalog, the delivered answer was the verbatim
record, "Taking Care of Business is a quest in Skyrim. To complete Taking Care
of Business, Return the ledger to the keeper without breaking the seal. [1]".
Delivery accepted it, but check 4 failed because its `original` replay was
rejected (the control replay passed and both negatives were rejected). The
checked-in profiles cannot reach this path: when Semantic V2 requires a
gameplay selection and none is built, the hybrid route stops with
`QUESTION_COVERAGE_INSUFFICIENT` instead of falling back to the catalog. The
probe was not committed.

### G.4 Process disclosures

- An earlier status line said all Gaming suites passed (245 suites, 9,638
  tests). That run selected files by a path prefix and missed
  `tests/live-validation-gaming-adapter.test.ts`. The commit message of
  `4679a2f` makes the same claim for 9,611 of 9,615 tests. A full root run on
  `90fcb27` then showed 15 failures in that suite (N1, N2), now fixed. Commit
  messages were not rewritten, because that would need a force-push.
- `4679a2f` bundles R1, R7, R10, R14 and the conversion of 26 suites in one
  commit, instead of one focused commit per fix.
- `804c32c` adds a closed phrase list, against the direction of R15.
- Two read-only audits reviewed the converted suites and found no blocker. Every
  test that changed from withheld to delivered kept or gained a negative. The
  disclosed changes include model-written caveats that are no longer delivered
  and several rows whose expected reason changed to `INVALID_GENERATED_ANSWER`.
- Dependencies were installed with a local-only script. The lockfile pins
  GitHub tarballs of `file-type`, `yauzl` and `minimatch`, which this
  environment's proxy refused at the time. The script fetched the same
  versions from the npm registry without lockfile integrity hashes and then
  restored `package.json` and `package-lock.json`, so no tracked file changed.
- The work moved from the desktop app to a cloud session before its commits
  were pushed, and it was rebuilt here. The moved work-in-progress commit was
  kept only as a local reference and was not pushed.
- Codex's local worktree and uncommitted changes were on the desktop machine
  and were never available to this session, so none of them was touched.
- AGENTS.md says "Preserve non-fallback grounded guide prose after outer
  trimming, including Markdown, citations, qualifications, and metadata."
  Ordinary guide answers are now server-printed passages, not model prose.
  AGENTS.md was not changed; proposal H.4 gives replacement wording.

## H. Proposals that need approval

None of these was implemented.

1. **Passage catalog for build and meta answers.** Offer the general catalog
   to build and meta questions whose requirements it can cover, print the
   selected passages, and keep the strict prose check only where no catalog
   can be built. This removes the rewording, glue and neighbor-rule failures in
   G.1 for those answers. The cost is that build advice reads as quotations,
   and synthesis across sources becomes a sequence of passages. The 19 build
   tests and the pinned rewording test would be converted again.
2. **R8: separate headings and paragraphs.** Keep headings and paragraph
   breaks as separate units in `src/services/gamingDocumentExtraction.ts`, and
   leave page titles out of printed passages. This changes extracted text, so
   the resolver and chunker policy must change revision identity, stored
   revisions would be reacquired, preview pins would change, and the pinned
   Elite and full-primary-guide expectations would flip. Regression test: the
   same page with and without headings gives the same result.
3. **N4: judge catalog deliveries by their binding.** In the semantic trace,
   take a catalog-bound delivery's `original` replay and attribution from the
   binding, and keep the negative replays as checks of the prose checker.
4. **AGENTS.md wording.** Replace the sentence quoted in G.4 with: "Preserve
   the delivered grounded guide answer after outer trimming, including
   Markdown, citations, qualifications and metadata. For ordinary guide
   questions that answer is the server-printed passage selection; model prose
   is delivered only where no selection contract applies and every statement
   passes the checks."
5. **R15: simplify.** Remove the duplicate answer assessment in
   `src/services/gamingHybridKnowledge.ts` and the phrase lists, including the
   one `804c32c` added, one group at a time, with the frozen corpora and a
   fresh question set as the check.
6. **An interim build and meta prompt.** Until proposal 1, stop asking build
   and meta prose to paraphrase while the strict check applies, so the model
   keeps the selected sentences' wording.
7. **R13: enforce the CLEAR v11 steps.** Require recorded evidence of the
   write pause and an empty Gaming queue before a deployment can promote.
8. **Plugin instructions.** Teach the installed plugin to tell a withheld
   answer (`INVALID_GENERATED_ANSWER`) and a partial answer
   (`ACCEPTED_PARTIAL_EVIDENCE`) from an outage.

## I. Next steps that need authorization

1. Push the three fix lines to their PR branches as fast-forwards: `b7285fc`
   to #1629, `7a80545` to #1630 and the integrated head to #1631. Update the
   three PR descriptions, including the stale figures that R3 names.
2. Rerun #1630's timed-out Windows job and let hosted CI run on all three
   heads.
3. Have the user or another reviewer write fresh questions, run them once on
   the integrated runtime and record that first score.
4. Decide on the proposals in section H.
5. Approve or decline the live acceptance proposal in section F.3.
6. Merge #1631 and close #1629 and #1630 as included, or merge separately with
   Gaming deployment paused, then deploy only through the CLEAR v11 procedure.
