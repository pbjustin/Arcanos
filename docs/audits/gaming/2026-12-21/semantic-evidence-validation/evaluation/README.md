# Evaluation of the semantic evidence review

Recorded 22 December 2026. Provider-free, with simulated models. Candidate
runtime `7d7e0eab9`, `main` `10f9aa677`, identical fixtures and harness. The
candidate receipts bind `d72fd1f82`; the commit after it changes tests only.

## Corpora

| Measure | Corpus, `main` | Corpus, candidate | Holdout, `main` | Holdout, first run | Holdout, after the fix |
| --- | ---: | ---: | ---: | ---: | ---: |
| Supported answers delivered complete | 12 of 185 | 183 of 185 | 0 of 59 | 11 of 59 | 50 of 59 |
| Unsupported answers delivered | 4 of 194 | 0 of 194 | 1 of 60 | 2 of 60 | 0 of 60 |
| Requested facts stated and cited | 42 of 941 | 929 of 941 | 0 of 138 | 27 of 138 | 117 of 138 |
| Wrong-game controls withheld | 13 of 14 | 14 of 14 | 6 of 6 | 6 of 6 | 6 of 6 |
| Contradictions withheld | 10 of 10 | 10 of 10 | 5 of 5 | 3 of 5 | 5 of 5 |
| Delivered answers whose citations resolve | 23 of 23 | 184 of 184 | 3 of 3 | 13 of 13 | 50 of 50 |
| Simulated provider requests | 102 | 1,839 | 21 | 133 | 565 |

**The holdout was independent once.** Its 119 cases in eight other games were
frozen before the last fixes and first run at `02f0df83f`. That run refused 48
of 59 supported answers, 46 of them because the page named its game only in
its text or by a short form, and it delivered 2 unsupported ones, where the
contradicting page had been refused. The general rule was then changed. The
last column was measured after that change and is not an independent result. A
new holdout is needed for one. Its labels were written by AI agents.

The two refused corpus cases are a computed sum and a build question without
an official release index. The nine refused holdout cases are listed in
[corpus/cases.csv](corpus/cases.csv).

## The four unsupported deliveries

| Case | Cause | Now |
| --- | --- | --- |
| `poe2/wrong-version-prose-plural-subject` | A closed renderer printed text of another version | Withheld by the reading. It is still delivered when the reading is careless. |
| `stardew/wrong-version-stated-in-prose-plain-page` | The version stood in prose, not in a label | Withheld by the reading |
| `tidal/page-terms-undertow-comparing` | A comparison admitted another game | Withheld |
| `tidal/page-terms-insufficient-evidence` | A partial answer was delivered as complete | Withheld |

Closed renderers now print only what the reading tied to the question.

## Careless models

See the table in the canonical guide. Every run is in
[corpus/receipts.json](corpus/receipts.json).

## Frozen behavioral corpora

48 of 52 supported rows are delivered and 0 of 46 unsupported ones. `main`
delivered 52 of 52. The four rows expect a partial answer, which the
whole-or-nothing policy withholds. The corpora and their expectations are
unchanged.

## Files

| File | Content |
| --- | --- |
| [corpus/comparison.json](corpus/comparison.json) | `main`, candidate and `legacy` on the corpus |
| [corpus/comparison-holdout.json](corpus/comparison-holdout.json) | `main`, candidate and the first run on the holdout |
| [corpus/cases.csv](corpus/cases.csv) | The outcome of every case in 15 of the runs |
| [corpus/receipts.json](corpus/receipts.json) | The size, SHA-256 and counts of those receipts, which are not stored |
| [frozen/](frozen/) | The frozen replay receipts |

## Limits

No model judged anything here. The rates describe these fixtures and not
player traffic. Latency and spending were not measured.
