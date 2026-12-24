# Gaming validation: why right answers were refused, and what changed

Written on 23 December 2026 for pull request #1635, after commit
`361f09917158ffa1d938f0b6a492396bdc5bb311`. The present contract is described
in [Gaming semantic evidence validation](../../../GAMING_SEMANTIC_EVIDENCE_VALIDATION.md).

**No provider was called for this audit. The present contract has no live
result.** Both live runs below measured the contract before it and failed its
gates.

## Kinds of evidence

| Kind | What was used | What it can show |
| --- | --- | --- |
| Historical live result | The receipts and retained replies of the Stage 1 runs on `a2eea728` and `d30ce41c`, 174 labelled answers each | What the live model replied to the earlier requests |
| Deterministic replay | The same replies, translated into the present formats and decided by the present code | Which refusals came from rules and not from the model. It is no measure of the present requests. |
| Simulation | Authored replies of careful and careless models | Which mistakes the design absorbs. It says nothing about how often a real model makes them. |
| Mocked provider tests | The Jest and Node suites | That the parts work together |
| Holdouts | Three corpora written before this change and left as they were | Whether the rules fit cases that nobody looked at while writing them |
| New live result | None | |

The retained files were read and not changed. SHA-256 of the receipts and
replies begin with `faac5f5c` and `5df867eb` for `a2eea728`, and with
`fcd5b5a1` and `ad9365c7` for `d30ce41c`.

## Why right answers were refused

Each run held 76 answers that the labels support. 22 and 21 were approved.

| First cause of a refusal | `a2eea728` | `d30ce41c` |
| --- | ---: | ---: |
| The evidence reading was missing, malformed or failed a control | 6 | 6 |
| The evidence reading found the pages silent, off topic or in conflict | 4 | 4 |
| **Both reviews upheld every statement, and a rule about the reply refused the answer** | **30** | **27** |
| A review objected to a right statement | 14 | 18 |
| All | 54 | 55 |

So 57 of 109 refusals had nothing to do with whether the pages state the
answer:

| Rule | `a2eea728` | `d30ce41c` |
| --- | ---: | ---: |
| The words that a review copied do not stand in one line or one run of lines | 14 | 8 |
| A true statement was assigned to no part of the question | 6 | 7 |
| A restriction was not among the lines of any statement | 3 | 4 |
| One line belongs to a neighbouring item, and the whole answer fell with it | 0 | 5 |
| The row for an unused page was left out | 3 | 0 |
| The reviews did not agree that the question is answered | 2 | 1 |
| A citation upheld nothing | 1 | 1 |
| A verdict and one of its own comparisons contradict each other | 1 | 1 |

The other refusals are errors of the model. Two of them have a cause in how it
was asked:

| Observation on the retained replies | `a2eea728` | `d30ce41c` |
| --- | ---: | ---: |
| The review refuses a right statement | 6.6% | 6.6% |
| The same where a unit held several sentences / one sentence | 21.7% / 5.7% | 26.1% / 5.4% |
| The counter-review refuses a right statement | 2.5% | 5.3% |
| The same where the statement holds a negation / none | 6.1% / 1.0% | 10.8% / 3.2% |
| Unsupported statements that the review upheld | 16 of 70 | 19 of 69 |
| Unsupported statements that the counter-review upheld | 38 of 70 | 35 of 69 |
| Unsupported statements that both upheld | 15 | 14 |

- The counter-review was asked about the denial of a statement. For a
  statement with a negation that is a double negation.
- It upheld half of the unsupported statements. Independent errors would have
  met on about 9 and 10 statements. They met on 15 and 14.
- Statements that both upheld in both runs were a wrong citation (caught by
  the backend), a rule of the neighbouring item (`bench-083`), who pays whom
  (`bench-110`) and a dropped prerequisite (`bench-174`). In `bench-083` and
  `bench-110` the page says "it" or "he". Both reviews were shown the lines
  without the paragraphs of the page, so nothing told them where one item ends
  and the next begins.

The control that failed readings (`READING_CONTROL`) was kept. In every one of
those cases the model had accepted a page that says it is about another
version.

## What changed for each cause

| Cause | Change |
| --- | --- |
| Copied words, titles, inventories | A reply holds identifiers and one closed finding. The backend looks up everything else. Lines of one statement can stand anywhere on its cited pages. |
| Relevance refused true statements | Whether a statement was asked for is a question of its own. It decides only where the player limited the answer, and then only about that statement. |
| Restrictions as bookkeeping | Each restriction has an identifier. Both reviews say whether a statement states it, in any words. If not, the page's own words are delivered. |
| One fault refused everything | Each statement is decided by itself. What holds is delivered with a notice, and the answer as written is still not accepted. |
| Paragraphs lost | Lines are shown in the paragraphs of the page. The reading names what each line is about and what a pronoun stands for, before an answer exists. |
| A neighbour's fact | The backend compares what the reading says a line is about with what the statement speaks of. |
| Both reviews err alike | The counter-review judges clauses instead of denials, is shown what each line is about, and writes down what the lines say before it compares. |
| Old guidance | Age refuses nothing. The answer says what was checked. A claim that a guide is current is refused by a rule, whatever a model says. |

No request, retry, model or spending limit was added. The review may use 2,560
output tokens instead of 4,096.

## The two live runs under the present rules

The old replies hold no answers to the new questions: what a statement speaks
of, what a pronoun stands for, and where each restriction is stated. The replay
therefore gives two bounds. In the upper one a restriction that the old review
called kept counts as stated for both. In the lower one it counts only where a
review named its line.

| Of 76 supported and 98 unsupported answers | `a2eea728` | `d30ce41c` |
| --- | ---: | ---: |
| Supported, both reviews uphold every statement | 52 | 48 |
| Supported, approved live | 22 | 21 |
| Supported, approved by the rules of `361f0991` | 28 | 21 |
| **Supported, approved by the present rules** | **38 to 42** | **37 to 42** |
| Supported, delivered at least in part | 56 | 54 |
| Unsupported, approved live | 2 | 0 |
| Unsupported, approved by the rules of `361f0991` | 0 | 0 |
| **Unsupported, approved by the present rules** | **1 to 2** | **0 to 2** |
| Unsupported, some statement delivered | 33 | 37 |

What follows from this:

- Nearly twice as many right answers are approved on the same replies. That is
  still 49% to 55%. The gate is 80%, or 61 answers, and no rule can reach it on
  these replies, because both models upheld only 52 and 48.
- `bench-110` and `bench-174` are approved in the upper bound, `bench-110`
  also in one lower bound. Both reviews had upheld them. The earlier rules
  stopped them through a copied quotation or a relevance rule, which also
  stopped right answers. The present contract asks for what decides them: who
  "he" is, and where the restriction is stated. Whether the live model answers
  that correctly is not known.
- `bench-040` and `bench-083`, the false approvals of the first run, are not
  approved. With correct quotations and agreeing reviews they are refused as
  facts of the neighbouring item (`tests/gaming-reviewer-subject-binding.test.ts`).

**The replay does not show that the gates will be met, neither the 80% nor the
zero.** Only a new live run can.

## Simulated models

Supported answers that are delivered complete, in part or not at all, with
careful models:

| Corpus | Before (`361f0991`) | Now |
| --- | ---: | ---: |
| Main, 196 supported | 194 / 0 / 2 | 194 / 1 / 1 |
| First holdout, 59 supported | 58 / 0 / 1 | 58 / 0 / 1 |
| Sealed holdout, 72 supported | 61 / 0 / 11 | 65 / 2 / 5 |

None of the 337 negative cases delivers unsupported content, before or now.
The five that are still refused in the sealed holdout stop at admission (2), at
the writer (2) or at a line whose subject the authored reading does not name
(1).

Unsupported answers delivered when a simulated model misses exactly what makes
a case unsafe, on 205, 60 and 72 negative cases:

| Careless | Before | Now |
| --- | ---: | ---: |
| Any one of the three | 0 / 0 / 0 | 0 / 0 / 0 |
| Reading and counter-review | 1 / 0 / 0 | 1 / 0 / 0 |
| Both reviews | 43 / 13 / 20 | 40 / 14 / 15 |
| All three | 81 / 30 / 37 | 89 / 35 / 42 |

Repeated runs differ by one case, because each request draws its check items
anew. The case that passes with a careless reading and counter-review has a review
that is authored as careless too. When all three fail there is nothing left
that could tell. The earlier rules stopped some of those by accident, through
the same bookkeeping that refused right answers.

A first version of the present rules did worse when both reviews failed: 56,
22 and 24. Three protections of the earlier rules had been lost with their
form, and were put back for the single statement:

- A statement that lost its restriction stood beside the page's words. Now
  the words of the page replace it.
- One statement that rested on both sides of a conflict counted as a report of
  it. Now each side needs a clause of its own.
- A statement offered as the answer could rest on another place than the one
  where the reading found the answer. Now it is refused.

**Frozen behavioral corpora.** 49 of 52 supported rows are delivered, one
more than in the last recorded replay (`a08f0871`), and none of the 46 rows
that expect no answer. The new one is `reg-qualified-optional-detail-omitted`,
whose draft holds a contradicted statement beside supported ones. The other
three wait for another search for the part that their page leaves open.

The live plan's rehearsal with simulated models approves 76 of 76 supported and
0 of 98 unsupported answers, with 174 of 174 usable. 57 of the 98 are delivered
in part, and none of those texts holds a statement that the labels refuse.

## An independent review of the new rules

A reviewer that had not written them tried to break them with well-formed
replies. It found text that changes its meaning when a statement is taken out,
conflicts and conditions that were lost, and replies that were believed with a
row missing. No model has to err for most of these. Fixed, each with a test:

- What stands under a removed heading, lead-in or parent item goes with it.
- Steps that words, letters or number words put in order are whole or absent.
- A statement goes with one that "it" or "otherwise" points to.
- A side of a conflict counts as reported only with the figure that sets it
  apart. Conflicts that the question does not touch count when a statement
  rests on one of their lines.
- A condition stays with what it restricts, also when the statement that gave
  it was removed, when a review calls the question open, and beside a side of
  a conflict.
- Only a page that both reviews name is cited, and no line is printed from a
  page that the review finds to be about something else.
- A part without a row, or one that any judgment finds unanswered, is not
  complete. A reply that leaves out the page about something else is refused.
  In the replay this refuses three right answers of `a2eea728`.
- With spoiler limits each clause has to rest on a line tied to the question.
- Answers above 46 statements keep the text that was accepted.

Not closed, because nothing the backend knows can settle it:

- Steps in plain bullets without a word of order can lose one of them. The
  answer then says that something is missing.
- A restriction that only the reading reports is printed in the words of the
  page. The same rule protects against two reviews that overlook one.

## For a person to decide

No label, input, threshold or denominator was changed. These are differences
between a label and the delivery policy:

1. **Conflicting pages.** Labels of `bench-057` and `bench-080` and of several
   corpus cases expect no answer. The present policy says what each page
   states, with dates, and that it is not established which one applies. The
   evaluation counts such an answer as not approved.
2. **Answers with a wrong part.** A label refuses the whole answer. The policy
   delivers the statements that hold, with a notice. They are counted apart
   and in no approval share.
3. **`poe2/contradictory-sources`.** The case forbids the words "any number of
   skills". They now appear as the quoted words of one of the two pages that
   disagree. The corpus receipt lists it under `labelDisagreements`.

## Not changed, and what would need a decision

- **Whether the three requests should use one model.** They still do. If a
  live run shows both reviews upholding the same unsupported statements again,
  a different model for the counter-review is the first thing to try. That
  changes model authority and price and needs its own decision.
- **Reasoning effort.** It stays `none`. More effort needs a larger output
  limit and more of the eight seconds.
- **Typed contradictions.** Tables and labelled values that contradict each
  other still end a request before an answer is written.
- **Hybrid v1 and the direct route** have no field for a partial answer.
- **The installed Gaming skill.** Its packaged
  [instructions](../../../gpt/arcanos-gaming-hybrid-v2.instructions.md) already
  forbid added gameplay claims and removed warnings. They do not mention a
  partial answer. A sentence that forbids filling a named gap from memory
  would help. That file is pinned to a recorded replacement recipe for the
  installed skill, so changing it belongs to the owner of that installation.

## How the replay was made

The replies were matched by word position. Old lines, units and question
segments were mapped to the present ones that hold the same words. A review
row became its finding, or `CONDITION_MISSING` where it reported a lost
restriction. A denial that the counter-review found contradicted became a
supported claim. The old replies name no things and no pronouns, so none were
supplied. Identifiers, bindings and controls were kept only where the old reply
had them right.
