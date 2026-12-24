# Proposed live acceptance for the semantic evidence review

Lifecycle: a proposal, written 22 December 2026 (UTC) and revised on 23
December. Stage 1 ran three times on earlier commits under approvals that are
used up, and failed each time. See the
[retest comparison](../../2026-12-23/semantic-reviewer-retest-comparison.md) and
the [architecture audit](../../2026-12-23/validation-architecture-remediation.md).
**For the present contract it is not approved and was not run.** The tooling
is in the pull request, and its provider-free rehearsal issues the digest that
an approval has to name.

| Stage | What | Requests, at most | Ceiling |
| --- | --- | ---: | ---: |
| 1. Reviewer | 174 labelled answers through the three checks. No writer runs | 522 | USD 2.00 |
| 2. Workflow | 7 requests end to end, with the failed SWTOR Expert Venture request | 49 | USD 3.36 |
| 3. Comparison | The same 7 on `main`, from the page bytes of stage 2 | 28 | USD 2.10 |
| Total | | 599 | **USD 7.46** |

A ceiling is reserved spend, not an estimate. A reservation is never returned.
There is no retry.

The first proposal had USD 2.24 for stage 2 and USD 6.34 in total. A reading is
now offered up to 16,000 characters of the pages instead of 5,000, so the
largest requests of a workflow grew and would have been refused by the earlier
limits. One workflow may now reserve USD 0.48.

The review of an answer may now use 2,560 output tokens instead of 4,096. Its
reply holds identifiers and one finding in a row, and the largest reply in the
simulation has about 240 tokens. The counter-review writes down what it reads,
so its request grew. Without the lower limit the worst case of stage 1 would
have needed more than its ceiling. No ceiling was raised.

Stages 2 and 3 run only when stage 1 finds the reviewer usable: at most 5
false approvals, 80% usable replies and 40% of the supported answers approved,
and at most 5 statements that the labels refuse in partial deliveries.

The pull request can leave draft only when all of these hold: no false
approval, 95% usable replies (166 of 174) and 80% of the supported answers
approved (61 of 76) in stage 1, and no statement that the labels refuse in a
partial delivery; and in stage 2 at least 5 of 7 answers delivered, the SWTOR
request among them, 90% of their parts answered, and no unsupported statement,
wrong citation or lost qualification, as judged by a person.

An approval is an answer that was accepted as it was written. An answer that is
delivered in part is reported apart, and counts in no share and not as one of
the five delivered answers.

Stage 3 reports supported delivery, false refusals, unsupported delivery,
completeness, citations, qualifications, latency, requests and metered
spending for both builds.

The steps, the approval and the receipts are described in
[Live validation](../../../../LIVE_VALIDATION.md#semantic-evidence-review-in-three-stages).
