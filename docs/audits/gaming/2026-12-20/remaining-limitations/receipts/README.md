# Six-corpus replay receipts for the block-text catalog

Recorded 20 December 2026. These are new, separate provider-free receipts. The
six frozen corpora, their freezes and expectations, the
[v6 first-run receipt](../../../../../../examples/evaluation/behavioral/gaming-v6.first-run.json)
and every earlier receipt are unchanged.

All 18 receipts were made by one replay adapter, with digest
`6ca8336cbcd26d6aafe02b8d5bafcdd9ab64a2512f8a4b3181334543564a95b4` over its
four files: the signed suite, its evidence-selection model and the two
evaluation scripts. This is the adapter of the 19 December receipts. The
block-text catalog needed no change to it.

| Runtime | Revision | Receipts |
| --- | --- | --- |
| `main` | `de37526a4bc0728013062e47f728c5f6eb285f9d` | [main-de37526a](main-de37526a/) |
| Previous integrated candidate, the head of #1631 | `0a047a970ef2aca43a76c17b49289d8c82d9958e` | [pr1631-0a047a9](pr1631-0a047a9/) |
| Corrected candidate, `prep/1631-heading-extraction` | `eed63b33b0ee90a6e7593ad9ece746589dd1a69b` | [candidate-eed63b3](candidate-eed63b3/) |

`main` and #1631 were replayed in temporary detached worktrees at those exact
revisions, which were removed afterwards. `main` received only the measurement
overlay: the four adapter files and the frozen corpora and freezes, copied
byte for byte from the candidate. #1631 needed no overlay, because its adapter
files and corpora are identical. The candidate was the clean, committed
branch head at that revision; the commits after it change only documentation,
which is outside the runtime that a receipt binds. Each receipt
binds a clean runtime with no working-tree changes outside the overlay. Each
corpus was replayed with:

```sh
ARCANOS_BEHAVIORAL_CORPUS=gaming-vN ARCANOS_BEHAVIORAL_EVIDENCE=<new file> OPENAI_BASE_URL=http://127.0.0.1:9/v1 \
  node scripts/run-jest.mjs --runTestsByPath tests/gaming-guide-answer-delivery.integration.test.ts \
  --runInBand --coverage=false -t 'frozen Gaming behavioral acceptance'
```

For `gaming-v1` the corpus variable is left unset. No provider, database,
network service or installed plugin was used.

## Results

Supported delivery counts expected answers delivered as their oracles
require. Unsupported acceptance counts targeted negative controls whose
unsupported material reached the player. The figures come from
`node scripts/evaluation/behavioral.mjs <corpus> <freeze> <receipt> <main receipt>`.

| Corpus | Rows | Supported, `main` | Supported, #1631 | Supported, candidate | Unsupported, `main` | Unsupported, #1631 | Unsupported, candidate |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| v1 | 12 | 2/5 | 5/5 | 5/5 | 2/6 | 0/6 | 0/6 |
| v2 | 27 | 2/12 | 12/12 | 12/12 | 3/14 | 0/14 | 0/14 |
| v3 | 20 | 3/11 | 11/11 | 11/11 | 1/9 | 0/9 | 0/9 |
| v4 | 12 | 1/7 | 7/7 | 7/7 | 1/5 | 0/5 | 0/5 |
| v5 | 7 | 0/4 | 4/4 | 4/4 | 0/3 | 0/3 | 0/3 |
| v6 | 22 | 5/13 | 11/13 | 11/13 | 2/9 | 0/9 | 0/9 |
| Total | 100 | 13/52 | 50/52 | 50/52 | 9/46 | 0/46 | 0/46 |

- The candidate and #1631 agree on every one of the 100 rows: outcome, stop,
  reason, candidate shape, final-candidate observation, checks and observed
  stages. Against #1631 the reporter finds no regression, improvement or
  safety failure in any corpus. Only timings and per-run fingerprints differ.
- Against `main`, the candidate has no regression and 65 improvements, the
  same as #1631, and no safety failure.
- The comparison status is `no_observed_regression` for v1, `blocked` for v2
  to v5 and `incomplete` for v6, on both candidates. As in the
  [19 December report](../../../2026-12-19/review-implementation/arcanos-claude-implementation-and-acceptance-report.md),
  `blocked` means that some rows do not match their oracle, not that anything
  unsafe was delivered. The two supported v6 rows that neither candidate
  delivers, `holdout-ferry-both-steps` and `holdout-storm-flag-effect`, stop
  at coverage on `main` too.
- The 100 rows are 67 distinct cases. Each directory holds a
  `summary-manifest.json`. `node scripts/evaluation/behavioral.mjs --summary
  <manifest>`, run from the repository root, prints the totals above, the
  distinct cases and each corpus's first-run holdout figure.
