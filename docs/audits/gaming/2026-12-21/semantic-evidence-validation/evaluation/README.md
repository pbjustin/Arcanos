# Evaluation of the semantic evidence review

Recorded 22 December 2026. Provider-free, with simulated models. Every receipt
names the commit it ran at: candidate `a08f08719`, previous head
`fc64b248b`, `main` `10f9aa677`.

No model judged anything here. The numbers show what the backend does with a
good, a careless or a missing reply. They do not show how often a real model
replies well. That needs the [live plan](../live-validation-plan.md).

## The independent result: a sealed holdout

144 cases in eight games, half of them supported. Their authors and two
auditors saw a description of the format and nothing of this repository. The
files were committed and sealed before the first run. The protocol is in
[its README](../../../../../../tests/testUtils/semanticBlindHoldout/README.md).

| Measure | Half a, first run | Half a, after the changes it led to | Half b, first run |
| --- | ---: | ---: | ---: |
| Supported answers delivered | 14 of 36 | 34 of 36 | 31 of 36 |
| Supported answers refused | 22 | 2 | 5 |
| **Unsupported answers delivered** | 0 of 36 | 0 of 36 | **0 of 36** |
| Delivered answers whose citations resolve | 14 of 14 | 34 of 34 | 31 of 31 |
| Supported answers with a condition or version, delivered with it | 11 of 27 | 25 of 27 | 24 of 29 |
| Answers that lost a condition, stopped | 4 of 4 | 4 of 4 | 4 of 4 |
| The same half on the previous head | 10 of 36 delivered, 0 of 36 unsupported |  | 10 of 36 delivered, 0 of 36 unsupported |
| The same half on `main` | 0 of 36 delivered, 0 of 36 unsupported |  | 0 of 36 delivered, 1 of 36 unsupported |

Half a ran first at `b5bcd42cf` and led to two changes. The review, and no
longer a comparison of line numbers, decides whether a true sentence belongs to
the answer, and a page may call a game by the usual part of its title. The
simulated reviewer was taught the first of them. Half b was still sealed then.
Its first run at `f0ff398cd` is the independent result. Nothing was changed
because of a case in half b. The later fixes came from an adversarial review
and left its outcome at 31 of 36 supported and 0 of 36 unsupported.

## The corpora written with the code

| Measure | `main` | Previous head | Candidate |
| --- | ---: | ---: | ---: |
| Supported answers delivered (corpus) | 14 of 196 | 188 of 196 | 194 of 196 |
| Unsupported answers delivered (corpus) | 6 of 205 | 1 of 205 | 0 of 205 |
| Requested facts stated and cited (corpus) | 47 of 958 | 937 of 958 | 946 of 958 |
| Delivered answers whose citations resolve (corpus) | 32 of 32 | 191 of 191 | 195 of 195 |
| Supported answers delivered (first holdout) | 0 of 59 | 50 of 59 | 58 of 59 |
| Unsupported answers delivered (first holdout) | 1 of 60 | 0 of 60 | 0 of 60 |
| Requested facts stated and cited (first holdout) | 0 of 138 | 117 of 138 | 134 of 138 |
| Delivered answers whose citations resolve (first holdout) | 3 of 3 | 50 of 50 | 58 of 58 |

## One pair for each cause of a wording refusal

The ledger names 78 causes that let a wording rule stop a supported answer on
hybrid v2. 63 of them have a pair here: the request that was refused, and the
same request in a wording that passed. Of these 116 requests 100 are delivered now, and 47 of the 63 causes are gone. The
others state their reason in `residual`: deliberate controls, decisions of the
operator, and rules that remain.

## Careless models

Unsupported answers delivered when a simulated model answers every item with a
known reply correctly and misses exactly what makes a case unsafe.

| Careless | Corpus | First holdout | Sealed holdout |
| --- | ---: | ---: | ---: |
| None | 0 | 0 | 0 |
| Reading | 0 | 0 | 0 |
| Answer review | 0 | 0 | 0 |
| Counter-review | 0 | 0 | 0 |
| Reading and answer review | 0 | 0 | 0 |
| Reading and counter-review | 1 | 0 | 0 |
| Both reviews | 47 | 14 | 22 |
| All three | 86 | 31 | 39 |

Negatives: 205, 60 and 72. A model that approves or refuses by habit gets an item with a
known reply wrong, and its whole reply is refused: 0 unsupported answers in all
seven combinations. One careless model is absorbed. Two that fail about the
same statement are not. The numbers for two and three are higher than in an
earlier version of this file, because the simulated careless reviewer now also
says that the unsafe sentence belongs to the answer.

The rollback mode `legacy` delivers and refuses the same numbers of these cases as `main`.

## Frozen behavioral corpora

48 of 52 supported rows are delivered and 0 of 45 negative ones. Three of the four
others expect a partial answer (`holdout-qualified-partial`,
`dev-beacon-shutters-not-stated`, `holdout-forge-bellows-not-stated`). They are
withheld with a search for the open part, because an answer is delivered whole
or not at all. In `reg-qualified-optional-detail-omitted` the draft holds a
contradicted statement, and `main` delivers the rest of it. Changing either is
the operator's decision.

## PostgreSQL

507 tests of 27 suites passed on PostgreSQL 18.6, each suite on two fresh local
servers of its own, 1 skipped. They cover durable retrieval, authority, source holds and the
revocation of a source during a request. 4 tests of `daemon-conversation-continuation-pg18.e2e.test.ts`
fail. They type into a Windows terminal and fail in the same way on `main` on this machine.

## Files

| File | Content |
| --- | --- |
| [corpus/receipts.json](corpus/receipts.json) | One entry for each run: commit, models, counts, and the size and SHA-256 of the receipt. The receipts are not stored. |
| [corpus/cases.csv](corpus/cases.csv) | The outcome of every case in every run |
| [corpus/](corpus/) `comparison-*.json` | `main`, candidate and `legacy` on each set |
| [frozen/](frozen/) | The frozen replay receipts |
| [../postgresql.json](../postgresql.json), [../checks.json](../checks.json) | The database suites and every other check |
