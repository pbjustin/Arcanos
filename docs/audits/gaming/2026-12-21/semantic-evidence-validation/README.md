# Gaming semantic evidence validation: evidence set

Recorded 21 and 22 December 2026 (UTC). This set is the evidence for the
change that replaces the opt-in Gaming evidence judge of `main` with a
semantic evidence review that is on by default. The canonical guide is
[Gaming semantic evidence validation](../../../../GAMING_SEMANTIC_EVIDENCE_VALIDATION.md).
Every file here is a dated record and is not maintained. All are historical
except [live-validation-plan.md](live-validation-plan.md), which is an open
proposal. Where the guide and a file here disagree about current behavior, the
guide and the code are right.

Only local provider-free checks were performed. No paid provider call and no
live reviewer request was made. Nothing was merged or deployed, and no Railway
setting, production setting or installed plugin was changed.

The inventory, the ledger, both reviews and the evaluation were written and
checked by AI agents that read and ran the code. No person has reviewed them.

## Revisions

| | Revision |
| --- | --- |
| `main`, the base of the change | `10f9aa6779dd43e1c163f9f5d5d90e5888dd50b2` |
| Candidate runtime that the receipts bind | `7d7e0eab9` (the inventory and both reviews describe earlier states) |
| Closed predecessor, pull request #1634 | `5c284b1e14bf18fdc5a77cefe4edea38789da584` |
| Earlier judge branch, `claude/moved-session-87fcmm` | `58b871501d25787d49c70ae501ac2f0a407fe3fa` |

The commits after the candidate runtime change only files under `docs/`.

## Artifacts

| Artifact | Lifecycle | Purpose | Capture boundary | Validation status |
| --- | --- | --- | --- | --- |
| [pr-1634-preservation.md](pr-1634-preservation.md) | Historical | Final state of the closed pull request, its root causes, results and limitations, and what this change keeps of it. | Read from GitHub when the pull request was closed, 2026-12-21T21:25:10Z. | Its regression figures are quoted from the pull request and were not run again. One replay of its end-to-end suite was made for the record. |
| [judge-branch-review.md](judge-branch-review.md) | Historical | What the earlier judge branch holds, and what this change takes from it. | The branch at its tip, the base revision and the candidate's working tree, read only. Nothing was merged, rebased or run. | Written by one reader and corrected by a second. The file does not record that check. |
| [validator-inventory/](validator-inventory/), [validator-inventory.csv](validator-inventory.csv), [inventory-summary.json](inventory-summary.json) | Historical | Every check of the Gaming validation pipeline: what it is responsible for, how it decides, whether it reads wording or meaning, whether it can refuse supported evidence, what to do with it, and the control that must remain. One JSON file for each stage. The CSV is the short form. | 995 rows for checks in 101 files at the base revision, and 81 rows for checks of the shared Trinity pipeline in `src/core/logic` that decide Gaming output. The candidate adds 3 of those 81. Two of the 3 were corrected after the inventory and carry `postInventoryChange`. The inventory describes `main` and those 3 checks only: the checks that this change adds to Gaming and the shared contract have no row and are described in the canonical guide under "Deterministic checks" and "Known limitations". One Trinity check, `trinity/direct-request-current-state-limitation`, has two rows: its call site and its word test. | A script compared every row with the source: the base revision, or the candidate's working tree for the 3 added rows. 957 of the 995 Gaming rows and all 81 Trinity rows matched their file, line range and symbol. In 37 the symbol stands in the file outside the stated range, and in one it is a descriptive label. Of the 419 Gaming rows that read wording, 385 were read again by a second reader, as were 79 of the 81 Trinity rows. |
| [reason-code-catalog.json](reason-code-catalog.json) | Historical | Reason codes that the Gaming code returns, in 121 entries, each with the source lines that emit it, its meaning and its stage. | The base revision. | Written by the reader that checked the inventory for completeness. No check of it is recorded, and it was not reconciled with the inventory: by exact name, 80 of the 516 reason codes that the Gaming rows name and 45 of the 56 that the Trinity rows name are not in it. Some of the unmatched values are message texts and not codes. |
| [migration-ledger.json](migration-ledger.json), [migration-ledger.csv](migration-ledger.csv) | Historical | Version 2. Each of the 475 rows that read wording, with one of seven responsibilities, its state in the default mode, whether it can still refuse a supported answer, a concrete example of such a refusal, and when it can be removed. | The candidate at `46e578f72`. 48 rows carry a correction for later changes. Line numbers are those of the first revision. | Five AI readers, one for each fifth. Not read a second time. |
| [adversarial-review.md](adversarial-review.md), [adversarial-review.json](adversarial-review.json) | Historical | The 32 findings of the adversarial review of the candidate, what was changed for each, and what remains. | The candidate before its first commit, and the four fix rounds that followed. | Each finding was checked by a second reader. Fixes in rounds two to four were checked by an independent verifier, whose last reading rated one package, the evidence shown to the writer and the reviewer, unsound. The five corrections made after it were checked by tests and probes only. |
| [evaluation/](evaluation/README.md) | Historical | `main` and the candidate on the corpus, the holdout and the frozen corpora, and the runs with careless models. | The revisions above. | Written by the harness and compared by script. All models are simulated. |
| [checks.json](checks.json) | Historical | The local checks that were run on the final runtime, with their results. | One Windows machine, at the revision the file names. | Generated from the logs of the runs. The logs are not stored. |
| [live-validation-plan.md](live-validation-plan.md) | Proposal | The proposed bounded live acceptance and its spending cap. | Nothing was run. | Not approved and not executed. An independent reader checked its figures against the budget code. |

The set is about 5.5 MB. The validator inventory with its CSV is 2.7 MB
of it, the migration ledger 1.6 MB and the evaluation 1.0 MB.

## Rollout phases

| Phase | Status | Where |
| --- | --- | --- |
| 1. Architecture inventory and baseline measurement | Done, provider-free. | The validator inventory, and the measurements of `main` in [evaluation/](evaluation/README.md): its frozen receipts and the corpus comparison. The corpus receipts themselves are not stored. |
| 2. Written design contract and threat model | Done. | The canonical guide. |
| 3. Provider-free implementation and fixture validation | Done. | The change itself and its tests. |
| 4. Cross-game semantic invariance testing | Done with a simulated reviewer. | [evaluation/](evaluation/README.md). |
| 5. Shadow comparison against the existing mechanism | Done offline on identical fixtures: the candidate against `main`, and the candidate in `legacy` mode against `main`. No production traffic was shadowed. | [evaluation/](evaluation/README.md). |
| 6. Candidate evaluation against the frozen behavioral corpora | Done. | [evaluation/](evaluation/README.md). |
| 7. Removal of superseded wording-dependent rejection mechanisms | Partial. No rule is deleted, because `legacy` still needs them. By the ledger of 475 rows, 29 act only in `legacy`, 8 are transferred, 55 leave their doubt to the reading, 20 only rank, 61 are kept as controls, 291 are kept wording rules and 11 have no effect. 316 can still refuse a supported answer somewhere, 87 possibly can and 72 cannot. 34 rows can go with `legacy`, 28 with the v1 contract and 8 now. 308 need a design decision. | The migration ledger. |
| 8. Bounded live acceptance | Tooling and rehearsal are ready. The paid run is not approved. | [live-validation-plan.md](live-validation-plan.md). |

## Checks

One Windows machine, Node 24.18.1. [checks.json](checks.json) holds the counts.

| Check | Result |
| --- | --- |
| `npx tsc --noEmit`, lint, `npm run build` | Passed, no lint error |
| Full Jest suite, coverage off | 31,971 tests passed, 461 skipped, 36 failed. The 36 are in suites that this change does not touch, and they fail on `main` on this machine as well |
| Live plan tests | 39 of 39 passed |
| `npm run docs:check`, `npm run docs:links -- --local-only` | Passed |

Not run: the guarded PostgreSQL suites, coverage thresholds, and any other
operating system.

## What was and was not done

Executed under the task's authorization:

- Pull request #1634 was closed without merging, with a
  [preservation comment](https://github.com/pbjustin/Arcanos/pull/1634#issuecomment-7927080908).
  Its branch and commits stay on the remote.
- The branch `feat/gaming-semantic-evidence-validation` was created from
  `main` for a draft pull request.
- Local tests, builds and replays. The corpus runs, the frozen replays and the
  Jest run in [checks.json](checks.json) set the provider address to a closed
  local port.

Not done:

- No paid provider call. No reviewer has judged a real answer. The proposed
  live acceptance was not run.
- No merge, deployment, Railway change, production configuration change or
  plugin update.
- The guarded PostgreSQL suites were not run.
- No previously merged pull request was reverted.

## Limits of this evidence

- The reviewer in every corpus run is a simulation that turns readings written
  by the fixture's author into verdicts. It tests the request, the checks and
  the delivery binding. It does not measure how a model judges.
- The corpus was written with the code it tests. The holdout was independent
  for its first run only.
- With two or three careless models at once, unsupported answers are delivered.
  Nothing here shows that they are prevented in production.
