# ARCANOS_CLAUDE_REMAINING_LIMITATIONS_CLOSEOUT

Captured 20 December 2026. This report closes the assignment to resolve the
remaining limitations of draft PRs
[#1629](https://github.com/pbjustin/Arcanos/pull/1629),
[#1630](https://github.com/pbjustin/Arcanos/pull/1630) and
[#1631](https://github.com/pbjustin/Arcanos/pull/1631) that the
[implementation and acceptance report](../../2026-12-19/review-implementation/arcanos-claude-implementation-and-acceptance-report.md)
listed (its sections G and H). It is a historical, provider-free record; the
[Gaming guide](../../../../GAMING_GUIDE_ASSISTANCE.md) governs current behavior.

## How this work was done

- An earlier session did part of this work on a desktop checkout. Its commits
  were never pushed. The desktop folder cannot be attached to a cloud session
  (the app classifies it as a system folder), so that work was rebuilt here
  from its written description. The rebuilt changes are new code, not copies,
  and they were measured again. The move also brought a stale work-in-progress
  snapshot from 18 December; every file in it matched an earlier commit already
  in the PR history, so it was kept as a local reference only and not used.
- On the user's decision, the reproduced wording failures were fixed with the
  smallest rule changes, every safety rule was kept, and a judge interface with
  recorded verdicts was added so rules can later be removed against a model the
  user approves. No model was used to judge anything: the user's local model is
  not ready, and paid provider calls were not authorized.
- A later message from the user, sent from another chat at 23:49 UTC and
  delivered after this work, asked to stop adding hand-written wording rules
  and to build the evidence judge instead. The identity rules (`35f2042`,
  23:43) came before it; the v6 rules (`1c1cac6`, 23:54) came after it was sent
  but before it arrived. No wording rule was added after it arrived, and the
  judge was then built to that specification (section A).
- Everything ran in a cloud container on Node 24.18.1 and npm 11.16.0. The
  lockfile fetches seven packages as GitHub tarballs that this network refuses;
  they were installed from the npm registry at the same versions through a
  temporary lockfile copy, and `package.json` and `package-lock.json` were
  restored unchanged.
- Nothing was merged or deployed, no PR was opened, edited or retargeted, the
  three PR branches were not pushed, and no production, Railway, database,
  installed-plugin or provider operation was performed. The integrated line is
  pushed only to the session branch `claude/moved-session-87fcmm`, which has no
  PR and triggers no workflow.

## A. Findings resolution

| Item | Status | Where | Evidence |
| --- | --- | --- | --- |
| R11. Ordinary guide introductions fail the game check | Fixed for the reproduced forms. "Welcome to our Clockwork Harbor starter guide." under a title naming the game is the body signal; "This guide covers the basics of fishing." and "is about the first week." are topics, not another game. Two forms still conflict: a bare lowercase topic list and an audience ("for new players"). | `35f2042` (#1629 line) | `tests/gaming-clear-source.test.ts`: 8 new positives fail on the old code; every paired negative (another game, a longer, numbered, edition or mod title, a continuing sentence, a missing or foreign title, sentence-shaped titles such as "it takes two") passes on both |
| Two withheld v6 holdouts | Fixed. "actually" and "really" are not request terms; "close" joins "open"; a sentence-initial gerund other than an "-ing" preposition may act on the subject; a lowercase number word completes an imperative ("bring two fuel drums"), matched case-sensitively so "Portal 2 offers ..." never counts. | `1c1cac6` | `tests/gaming-ordinary-wording-support.test.ts`; six-corpus replay (section B) |
| Negative-control stage coverage (#1630) | Done. Four coverage-stopped frozen negatives are driven to the final selection check through their paired controls' requests and withheld there, while each control's own selection is delivered. Each negative row now reports where it stopped, the stage its oracle names and whether that stage was exercised. The incomplete ferry selection reaches the final check after the v6 fix. | `7340d97`, `4d11f6f` | `tests/gaming-negative-control-stage-coverage.test.ts`; `scripts/evaluation/behavioral.test.mjs` (47 of 47) |
| R13 / H.7. Nothing enforces the CLEAR v11 rollout | Done. A promotion gate in the existing `rollout-policy` job compares the build's `GAMING_CLEAR_POLICY_VERSION` with a repository-owned approved marker (`gaming-clear-policy/v10`, what `main` runs). A differing build cannot promote automatically; a manual dispatch passes only with a drain record bound to both versions, the exact commit, ordered recent timestamps and a same-repository issue comment. Missing or malformed values fail closed. | `5cda3d8`, `c4879dd` | `tests/railway-gaming-clear-rollout-guard.test.js`; the workflow's triggers are unchanged (`workflow_run` on `main`, `workflow_dispatch`) |
| Evidence judge (user direction) | Built, not active. One narrow check, "does this passage support an answer to this question?", returns strict yes, no or partial plus the passage sentence it relied on; a paraphrase, a malformed reply, a failure or a timeout is a "no", and only an accepted "yes" may reach the answer step. The transport takes an injected completion only: no model is bound and the local GPT-OSS runtime is not used. Tests replay recorded verdicts; a 129-item eval set from the frozen corpora (35 yes, 94 no) scores a real judge later by the unsupported passages it admits. No delivery path calls it yet. | `dc7e860` and the judge commit | `tests/gaming-evidence-judge-core.test.ts`, `tests/gaming-evidence-judge-transport.test.ts`, `tests/gaming-evidence-judge.test.ts` (28 tests) |
| H.4. AGENTS.md wording | Done. The rule names the delivered answer: a server-printed passage selection for ordinary guide questions, model prose only where no selection contract applies and every statement passes the checks. | `c2a1e72` | `docs:check` |
| H.8. Frontend and plugin instructions | Proposed text recorded in the [Gaming integration inventory](../../../../../integrations/arcanos-gaming/README.md#pending-instruction-revision-withheld-and-partial-answers): tell a withheld answer (`INVALID_GENERATED_ANSWER`) from an outage and present a partial answer (`ACCEPTED_PARTIAL_EVIDENCE`) with the backend's notice. The released workflow file, its pinned size and hash, and the installed plugin are unchanged. | `c2a1e72` | `tests/gaming-skill-composition.test.ts` still pins the released bytes |
| R8 / H.2. Headings glued to the next sentence | Done on the #1629 line, not merged into #1631 (section A.1). | `d92cc12` on `rebuild/1629-extraction` | `tests/gaming-document-block-boundaries.test.ts` (41 tests) |
| 3.6. Direct-route delivery exceptions | Investigated, not changed (section A.2). Needs a decision. | — | — |
| H.1 / H.6. Evidence-bound build and meta delivery | Not done (section A.2). | — | — |
| N4 / H.3. Semantic trace judges a catalog delivery by its wording | Not changed. Still latent: no checked-in profile reaches it. The change: in `src/liveValidationGamingSemantic.ts`, pass the trace's `claimsBound` into `checks()`, take `original` from the binding when it is set, and attribute the proof record when the delivered answer prints its passage with its own citation; keep the control and negative replays as checks of the prose checker. | — | — |
| R15 / H.5. Simplify the special cases | Not done. No rule group was removed (section C). | — | — |
| Fresh questions from the user or another reviewer | Not met. No question written or seen by the implementer is presented as an independent holdout. | — | — |

### A.1 Extraction (R8 / H.2)

`d92cc12` keeps each acquired heading, paragraph and list item on its own line
through instruction filtering, projection, durable chunks and storage. One
shared normalization collapses horizontal whitespace and keeps one line break
per block boundary. The instruction filter still decides on the flat view at
the same offsets, so a directive split across a line break or across a
heading and its paragraph is removed as before; text without a line break
filters byte for byte as before (a literal corpus and 342 randomized inputs).
Source identity, the CLEAR source assessment and stored passage selection read
prose blocks as one run of text, so their decisions do not change. Resolver
`gaming-document-v17` and chunk policy `gaming-document-chunks-v2` keep block
text apart from earlier flat resolutions and revisions. On the #1629 line every
Gaming suite passes (9,984 tests, 194 guarded PostgreSQL tests skipped); one
synthetic expectation became stricter (an unverified identity is now a game
mismatch). The same page with and without `<h2>` markup gives the same
evidence sentences.

Merging it into the integrated line was tried and undone, because the #1631
passage catalog was not adapted to block text (the second part of the work,
not done). On the merged tree the six-corpus replay showed:

- `holdout-gta-paraphrase` (v2 and v3), a supported row, withheld with
  `INVALID_GENERATED_ANSWER`;
- 30 delivered rows printing source lines beyond the selected claims, which
  the oracles' `unsupportedExcluded` check rejects; two of them also lose
  their citation check and one follow-up loses its continuity check;
- the Elite printed passage printing its page and section headings on their
  own lines instead of glued to the first sentence;
- one new stage test no longer reaching the final selection.

No unsupported row was delivered. Before merging, the #1631 catalog must offer
and print sentence passages without heading lines and bind the printed
selection to the sentence rather than the block; then the two R8 pins flip and
the six corpora are replayed again. `rebuild/1629-extraction` is pushed as
its own branch with no PR; the user asked for it to be prepared for
integration into #1629 and the combined #1631 after isolated validation.

Preparation (local branches, not pushed):

- `prep/1629-heading-extraction` (`c262063`) applies the extraction commit
  directly to #1629's head `b7285fc`, without the identity commit, with the
  preview pins recomputed. Isolated validation: every Gaming suite passes
  (9,964 tests, 194 guarded PostgreSQL tests skipped), `npm run build` passes
  and lint has 0 errors.
- `prep/1631-heading-extraction` (`df441eb`) merges that onto #1631's head
  `0a047a9`. An uncommitted catalog change makes each paragraph or list item
  that ends a sentence its own passage, never offers a heading or title line,
  and stops reading a heading line as a condition. With it the six-corpus
  replay matches #1631 row for row (no outcome, stop stage, reason or check
  differs; 50 of 52 supported rows and 0 of 46 unsupported rows, as on
  #1631) and no delivered answer prints a heading. Twenty-three tests still
  fail: 15 in the signed suite's GTA IV opening-mission scenario, whose one
  printed passage must span two blocks on either side of a heading (it passed
  only because the heading was fused into the passage); 7 for the Ventures
  overview, which now gets a catalog instead of the prose route the tests
  expect, and the answer is withheld; and 1 anaphora case not yet examined.
  The Elite pin needs flipping. Either these are accepted as limits, or the
  signed suite is updated, which changes the replay adapter's digest and
  needs fresh baseline receipts.

### A.2 Direct-route build and meta answers

The direct route (`src/services/gaming.ts`, which runs the pipeline without
prepared evidence) checks build and meta answers for citations and integrity
only. The factual check in `src/services/gamingPipeline.ts` runs inside a
`mode === 'guide'` block, and on that route a typed guide request also passes
with its citations alone. `tests/gaming.direct-answer.test.ts` pins an example:
the evidence says a guide "explains tuning, talents, rotation, and encounter
tradeoffs", and "Frost Mage is viable when current tuning supports its control
and cleave profile." is delivered. The hybrid workflow re-checks every
delivered answer and is not affected.

Running the existing strict check there in every mode was tried and reverted.
It fails closed: build and meta prose is "not assessed" whenever request
coverage is unsatisfied ("Make me a bleed build" reads "make" as a required
term), so even a verbatim copy of the evidence with its citation is withheld,
and a verbatim typed location answer is withheld because the route never
resolves its "[Source N]" markers. Switching it on would withhold nearly every
direct-route build and meta answer. The structural fix is H.1, a passage
catalog for build and meta, with citation resolution on the direct route; the
catalog is guide-only in `gamingAnswerIntegrity.ts`, `gamingPipeline.ts` and
`gamingPromptCore.ts`. AGENTS.md now states the stricter rule, so this route
is a reported disagreement between policy and implementation.

## B. Behavioral comparison

The six frozen corpora were replayed provider-free through the signed local
route on the integrated head `c2a1e72` and compared row by row with the recorded
results for `main` (`de37526a`) and the integrated runtime `456a992` in
[comparison.csv](../../2026-12-19/review-implementation/comparison.csv). The
merged evaluation reporter changes the adapter digest, so these receipts are
not byte-comparable with the recorded ones; outcomes and stop stages are.

| | `main` (recorded) | `456a992` (recorded) | `c2a1e72` (now) |
| --- | ---: | ---: | ---: |
| Supported rows delivered as the oracle expects | 13 / 52 | 50 / 52 | 52 / 52 |
| Unsupported rows accepted | 9 / 46 | 0 / 46 | 0 / 46 |
| Negatives that reached the final check their oracle names | | | 25 / 32 |

The current figures are the reporter's own metrics (`supportedDelivery`,
`unsupportedAcceptance`, `finalCandidateExpectation`) over the six receipts;
the recorded ones come from the earlier report.

Three rows changed against `456a992`, all in v6: `holdout-ferry-both-steps` and
`holdout-storm-flag-effect` are now delivered, and `holdout-ferry-gauge-left-out`
is still withheld but now at the final check its oracle names instead of at
coverage. The other 97 rows are unchanged. Every row is implementer-written or
was seen by the implementer; none is an independent holdout.

The review's recovered probe groups (21 wordings, 18 unanswerable questions,
14 conditions, 26 incomplete selections, the long guide page) were lost with
the desktop session and could not be replayed. The identity probe used here is
the implementer's own long guide page and its variants.

## C. Architecture simplification

No rule group was removed. The fixes added or widened these wording rules:

- one welcome-line form and one coverage-topic reading in source identity;
- two filler words, one verb in two lists, a generalised gerund subject and a
  counted-imperative helper in request reading.

Each is the smallest change that fixed a reproduced failure, and each is
paired with negatives. The v6 ones were added after the user's request to stop
adding such rules was sent but before it arrived. A second message from the
user (sent 23:50 UTC) asks that the evidence-judging wording rules be removed,
not left in place, once the judge takes over that job, with safety rules kept
in code; these rules stay until then and go with the rest. The user then
decided that the wrong-game identity checks, including their phrase readers,
stay as independent safeguards that no judge overrides, and that identity
must not depend only on exact introductory phrases when other independently
verified evidence establishes the game. The Gaming guide's design note
records both, the rule groups to delete and the safety rules that stay. The evidence judge
is the path to removing rules: once a model is approved, score it on the eval
set and the recorded items, place it before the passage catalog, and remove a
rule group only when the judge admits no "no" passage and the rule comparison
shows what changes. Two candidates already appear: a reading instruction
inside a step counts as support for the rules ("To refuel the ferry, read two
guides about the pier pump."), and the closed verb lists reject steps such as
"wheel ... crank".

## D. Release readiness

| | #1629 | #1630 | #1631 |
| --- | --- | --- | --- |
| PR head on GitHub | `b7285fc` | `7a80545` | `0a047a97` |
| Rebuild line | `rebuild/1629` at `c4879dd`, 3 commits, a fast-forward | `rebuild/1630` at `4d11f6f`, 1 commit, a fast-forward | `claude/moved-session-87fcmm` at the closing commit, a fast-forward that merges both other lines |
| Merge on its own | No (R2, unchanged) | Changes no answer | The single unit to merge |
| Blocking now | Merge only with #1631 | Its timed-out Windows job still needs a rerun | Hosted CI on the new heads; the direct-route decision (A.2); fresh-question score |

The user decided on 20 December to keep #1631 as it is, since it passes CI,
and to merge it first. None of this work goes onto #1631 or the branches it
contains; it goes into a separate follow-up PR opened after #1631. The
fast-forward columns above therefore describe the history only, not a plan.
Any deployment must follow the CLEAR v11 procedure, which the new gate
enforces for workflow-driven promotion only once it reaches `main`;
Railway-native or manual deployments bypass it.

## E. Validation

| Check | Result |
| --- | --- |
| `npm run build` on `c2a1e72` (includes preview import checks) | Pass |
| `npm run lint` on `c2a1e72` | 0 errors, 76 warnings (unchanged) |
| Every suite matching `tests/*gaming*`, `tests/integration/*gaming*`, `tests/live-validation-gaming*` plus both rollout guards, on `c2a1e72` | 258 of 264 suites run; 10,250 tests pass, 194 skipped (guarded PostgreSQL), 1 failure: `tests/chatgpt-gaming-contract.test.ts` "reproduces the historical Rust regex failure" with `spawnSync rg EPIPE` under parallel load; it passes 3 of 3 runs alone |
| The same Gaming selection on the #1629 rebuild line (`35f2042`) | 250 suites, 9,943 tests pass, 194 skipped, none fails |
| `node --test scripts/evaluation/*.test.mjs` on `c2a1e72` | 47 of 47 |
| Six frozen corpora, provider-free | Section B |
| `npm run docs:check` (includes `reindex:check`), local documentation links | Pass |
| `npm run guard:commit` before each commit | Pass |

Not run, with the reason: hosted CI (no PR branch was pushed); the full root
Jest suite (only the Gaming selection and the touched rollout tests); guarded
PostgreSQL suites (no authorized disposable database; no SQL changed); Python,
`arcanos-ai-runtime` and iOS checks (unchanged); any live provider, installed
plugin or deployment check (not authorized).

## F. Live acceptance proposal

The checked-in proposals
([paired](../../../../../examples/evaluation/behavioral/gaming-live-proposal-v1.json),
[coordinated](../../../../../examples/live-validation/gaming-coordinated-1631.proposal.json))
remain unexecuted and are bound to `456a992` and `a1422b23`. Before any live
run they must be rebound to the final executable head of #1631 with a fresh
plan digest, after a provider-free rehearsal on that head and with operator
approval of the exact plan. Their limits and stop conditions are unchanged.

## G. Handoff

- Branch map: `rebuild/1629` (identity, CLEAR gate), `rebuild/1630` (reporter),
  `rebuild/1631-eval` (stage tests), all merged into
  `claude/moved-session-87fcmm`; `rebuild/1629-extraction` (R8, section A.1)
  is pushed as its own branch, with no PR, for preservation and isolated
  validation, and is not merged. Per the user, the PR branches are not
  updated with this work. After #1631 merges, open the follow-up PR from
  `claude/moved-session-87fcmm` against `main`; if #1631 is squash-merged,
  first merge the new `main` into that branch (no force-push), then rerun the
  Gaming suites and the six replays, and rebind any live plan to the new head.
- To reproduce: install as described above, `npm run build`, then the Gaming
  selection and the replay in the [acceptance page](../../../../BEHAVIORAL_ACCEPTANCE.md);
  an uncommitted candidate needs `ARCANOS_BEHAVIORAL_RUNTIME_SHA` and
  `ARCANOS_BEHAVIORAL_WORKTREE_DIGEST`.
- Open decisions: the direct route (A.2), whether to build H.1, the plugin
  wording (A, H.8), which model may serve as the judge, and fresh questions for
  the first-score holdout.

## H. Frozen integrated candidate (20 December 2026)

With the user's approval the heading fix was integrated into the draft PRs as
fast-forwards: #1629 `b7285fc` -> `c262063` (the extraction commit alone) and
#1631 `0a047a9` -> `6e8262f` (that commit plus a block-text passage catalog,
`c81a476`, the documented expectation change and new receipts). #1630 is
unchanged at `7a80545`. The frozen candidate is #1631 at `6e8262f`; its
executable files are those of `c81a476`.

- Hosted CI: all 20 checks pass on both heads; 3 label-gated Railway preview
  jobs are skipped. All three PRs report a clean merge state.
- Locally on `6e8262f`: the signed suite passes 461 of 461; every Gaming suite
  passes (10,192 tests, 194 guarded PostgreSQL tests skipped and run in CI);
  the six frozen corpora are identical to #1631's previous head on all 100
  rows (50 of 52 supported rows delivered as expected, 0 of 46 unsupported
  rows accepted).
- New receipts with one adapter (digest `6ca8336c...`) are recorded in the
  candidate's `docs/audits/gaming/2026-12-20/remaining-limitations/receipts/`:
  `main` 13 of 52 and 9 of 46, the previous head 50 of 52 and 0 of 46, the
  candidate 50 of 52 and 0 of 46. Only the Elite pin changed; the signed
  suite and its helpers are unchanged.

The deploy gate, the evidence judge and the identity and wording changes stay
on `claude/moved-session-87fcmm` for a follow-up PR after #1631; the candidate's
copy of this directory's README differs from this branch's and both lists
should be kept when they meet.

