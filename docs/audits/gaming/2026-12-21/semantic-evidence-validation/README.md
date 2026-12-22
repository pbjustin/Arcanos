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
| Candidate that the evaluation, the checks and the database runs bind | `a08f087195d2e2f23e60fa9b286d4b1aea1ee56f` (the inventory and the first review describe earlier states) |
| Closed predecessor, pull request #1634 | `5c284b1e14bf18fdc5a77cefe4edea38789da584` |
| Earlier judge branch, `claude/moved-session-87fcmm` | `58b871501d25787d49c70ae501ac2f0a407fe3fa` |

The commits after the candidate change only files under `docs/`.

## Artifacts

| Artifact | Lifecycle | Purpose | Capture boundary | Validation status |
| --- | --- | --- | --- | --- |
| [pr-1634-preservation.md](pr-1634-preservation.md) | Historical | Final state of the closed pull request, its root causes, results and limitations, and what this change keeps of it. | Read from GitHub when the pull request was closed, 2026-12-21T21:25:10Z. | Its regression figures are quoted from the pull request and were not run again. One replay of its end-to-end suite was made for the record. |
| [judge-branch-review.md](judge-branch-review.md) | Historical | What the earlier judge branch holds, and what this change takes from it. | The branch at its tip, the base revision and the candidate's working tree, read only. Nothing was merged, rebased or run. | Written by one reader and corrected by a second. The file does not record that check. |
| [validator-inventory/](validator-inventory/), [validator-inventory.csv](validator-inventory.csv), [inventory-summary.json](inventory-summary.json) | Historical | Every check of the Gaming validation pipeline: what it is responsible for, how it decides, whether it reads wording or meaning, whether it can refuse supported evidence, what to do with it, and the control that must remain. One JSON file for each stage. The CSV is the short form. | 995 rows for checks in 101 files at the base revision, and 81 rows for checks of the shared Trinity pipeline in `src/core/logic` that decide Gaming output. The candidate adds 3 of those 81. Two of the 3 were corrected after the inventory and carry `postInventoryChange`. The inventory describes `main` and those 3 checks only: the checks that this change adds to Gaming and the shared contract have no row and are described in the canonical guide under "Deterministic checks" and "Known limitations". One Trinity check, `trinity/direct-request-current-state-limitation`, has two rows: its call site and its word test. | A script compared every row with the source: the base revision, or the candidate's working tree for the 3 added rows. 957 of the 995 Gaming rows and all 81 Trinity rows matched their file, line range and symbol. In 37 the symbol stands in the file outside the stated range, and in one it is a descriptive label. Of the 419 Gaming rows that read wording, 385 were read again by a second reader, as were 79 of the 81 Trinity rows. |
| [reason-code-catalog.json](reason-code-catalog.json) | Historical | Reason codes that the Gaming code returns, in 121 entries, each with the source lines that emit it, its meaning and its stage. | The base revision. | Written by the reader that checked the inventory for completeness. No check of it is recorded, and it was not reconciled with the inventory: by exact name, 80 of the 516 reason codes that the Gaming rows name and 45 of the 56 that the Trinity rows name are not in it. Some of the unmatched values are message texts and not codes. |
| [migration-ledger.json](migration-ledger.json), [migration-ledger.csv](migration-ledger.csv) | Historical | Version 3. Each of the 475 rows that read wording, with its responsibility and state. `hybridV2` says for 316 rows what they did on hybrid v2 at `fc64b248b` and what they do now: 71 do not act there, 220 no longer refuse a supported answer, 12 are deliberate controls, 4 wait for the operator and 9 remain. | The candidate named above. Line numbers are those of the first revision. | The 316 rows were checked by running an example of each. The examples were run again on the candidate. The other fields were written by five AI readers and not read a second time. |
| [adversarial-review.md](adversarial-review.md), [adversarial-review.json](adversarial-review.json) | Historical | The 32 findings of the adversarial review of the candidate, what was changed for each, and what remains. | The candidate before its first commit, and the four fix rounds that followed. | Each finding was checked by a second reader. Fixes in rounds two to four were checked by an independent verifier, whose last reading rated one package, the evidence shown to the writer and the reviewer, unsound. The five corrections made after it were checked by tests and probes only. |
| [adversarial-review-2.md](adversarial-review-2.md) | Historical | The findings of four reviewers about the relaxed wording rules, and the fix for each. | The commits that the file names. | Every finding was reproduced, and every fix has a test. The answer review was run again after an interruption. Its fixes were checked with its own experiments. |
| [evaluation/](evaluation/README.md) | Historical | `main`, the previous head, the candidate and the rollback mode on two corpora, the sealed holdout, the wording pairs and the frozen corpora, and the runs with careless models. | The candidate named above. | Written by the harness and compared by script. All models are simulated. |
| [checks.json](checks.json) | Historical | The local checks that were run on the final runtime, with their results. | One Windows machine, at the revision the file names. | Generated from the logs of the runs. The logs are not stored. |
| [postgresql.json](postgresql.json) | Historical | The guarded database suites, one by one. | The candidate, on PostgreSQL 18.6 servers that were created for each suite and removed. | Generated from the logs of the runs. |
| [live-validation-plan.md](live-validation-plan.md) | Proposal | The proposed bounded live acceptance and its spending cap. | Nothing was run. | Not approved and not executed. An independent reader checked its figures against the budget code. |

The validator inventory with its CSV, the migration ledger and the evaluation
are most of the set.

## Rollout phases

| Phase | Status | Where |
| --- | --- | --- |
| 1. Architecture inventory and baseline measurement | Done, provider-free. | The validator inventory, and the measurements of `main` in [evaluation/](evaluation/README.md): its frozen receipts and the corpus comparison. The corpus receipts themselves are not stored. |
| 2. Written design contract and threat model | Done. | The canonical guide. |
| 3. Provider-free implementation and fixture validation | Done. | The change itself and its tests. |
| 4. Cross-game semantic invariance testing | Done with a simulated reviewer, and with a holdout that was sealed before its first run. | [evaluation/](evaluation/README.md). |
| 5. Shadow comparison against the existing mechanism | Done offline on identical fixtures: the candidate against `main`, and the candidate in `legacy` mode against `main`. No production traffic was shadowed. | [evaluation/](evaluation/README.md). |
| 6. Candidate evaluation against the frozen behavioral corpora | Done. | [evaluation/](evaluation/README.md). |
| 7. Removal of superseded wording-dependent rejection mechanisms | Done for hybrid v2, except for the 9 rules that remain. The earlier answer audit is deleted. `legacy`, v1 and the direct route keep their rules, so most code stays. | The migration ledger, and [Where wording still decides](../../../../GAMING_SEMANTIC_EVIDENCE_VALIDATION.md#where-wording-still-decides). |
| 8. Bounded live acceptance | Tooling and rehearsal are ready. The paid run is not approved. | [live-validation-plan.md](live-validation-plan.md). |

## Checks

One Windows machine, Node 24.18.1. [checks.json](checks.json) holds the counts.

| Check | Result |
| --- | --- |
| Type check, lint, build, commit guard, sync, Railway, backend CLI and Tutor package checks | Passed |
| Full Jest suite, coverage off | 32,607 tests passed, 463 skipped, 36 failed. The 36 fail on `main` on this machine as well. 0 are new |
| PostgreSQL 18.6, 27 suites | 507 passed, 4 failed, 1 skipped. The 4 type into a Windows terminal and fail on `main` on this machine as well |
| Live plan, evaluation and preview tests | 41 of 41, 83 of 83, 20 of 20, 67 of 67, 18 of 18 passed |
| Live validation controller, stacked preview, Gaming preview | 523 passed and 120 failed, 122 passed and 18 failed, 66 passed and 1 failed. These fail in the same way on `main` on this machine: they need a Linux checkout. |
| `npm run docs:check`, `npm run docs:links -- --local-only`, `npm run reindex:check` | Passed |

Not run: coverage thresholds, and any other operating system.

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
- No previously merged pull request was reverted.

## Limits of this evidence

- The reviewer in every corpus run is a simulation that turns readings written
  by the fixture's author into verdicts. It tests the request, the checks and
  the delivery binding. It does not measure how a model judges.
- Two of the corpora were visible to the people and models that wrote the code.
  The sealed holdout was not. Its half b delivered 31 of 36 supported and
  0 of 36 unsupported answers on its first run. Its authors were language models.
- With two or three careless models at once, unsupported answers are delivered.
  Nothing here shows that they are prevented in production.
