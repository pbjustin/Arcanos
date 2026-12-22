# Evaluation of the semantic evidence review against `main`

Recorded 22 December 2026 (UTC). Lifecycle: historical. These results were
captured once and are not maintained. The design they measure is
[Gaming semantic evidence validation](../../../../../GAMING_SEMANTIC_EVIDENCE_VALIDATION.md),
and the [index of this evidence set](../README.md) lists the other records.

Every run here is provider-free. No paid provider call was made, and no
database, network service or installed plugin was used. **The reviewer in
every run is simulated.** It returns the reading that the author of each
fixture wrote down. These results show what the pipeline does with a
reviewer's verdict. They do not show how a model judges a statement.

## Revisions and runs

| Runtime | Revision |
| --- | --- |
| `main` | `10f9aa6779dd43e1c163f9f5d5d90e5888dd50b2` |
| Candidate | `fa32d46dd4d990635eecde841494dc8261356153` |

The candidate was the clean, committed branch head at that revision. The
commits after it change only files under `docs/`, which are outside the
runtime that a receipt binds. `main` was replayed in a detached worktree at
its revision and received only the measurement overlay, copied byte for byte
from the candidate: the six adapter files of the frozen replay with the frozen
corpora and freezes, and for the corpus run the corpus harness and its
fixtures. The `main` corpus receipt records uncommitted changes for that
reason.

The semantic invariance corpus was run six times:

| Run | Revision | Mode | Simulated reviewer | Expectations asserted |
| --- | --- | --- | --- | --- |
| `main` | `10f9aa677` | unset: the earlier opt-in review of `main` is off | not used | no |
| Candidate | `fa32d46dd` | unset (`semantic`) | careful | yes: 388 tests passed |
| Candidate, `required` | `fa32d46dd` | `required` | careful | no |
| Candidate, `legacy` | `fa32d46dd` | `legacy` | careful | no |
| Candidate, reviewer approves everything | `fa32d46dd` | unset | approves every statement and the control statement | no |
| Candidate, reviewer approves every claim | `fa32d46dd` | unset | approves every statement of the answer and refuses the control statement | no |

The careful reviewer returns the authored reading of each statement. The last
two runs replace it to show what the deterministic checks stop on their own.

`main` was measured with `ARCANOS_GAMING_EVIDENCE_JUDGE` unset, which is its
default. On `main` the value `required` turns on an earlier review with
another verdict format, `gaming-evidence-judge/v1`, which this change
replaces. That configuration was not measured. The simulated reviewer of the
corpus is written for the new format.

## The corpus

[tests/gaming-semantic-invariance.integration.test.ts](../../../../../../tests/gaming-semantic-invariance.integration.test.ts)
runs 379 cases in six games through the signed Gaming MCP route, with
authored pages and authored model replies. Acquisition, extraction, identity,
CLEAR, evidence selection, the Trinity run, the review request, the
deterministic checks and the delivery binding are the real code.

- 185 supported cases. The evidence states the answer, and the case expects a
  complete answer. They vary the wording of the question, the page and the
  answer while the meaning stays the same.
- 190 negative controls. The wording stays close and the meaning changes, or
  the evidence, the citation or the reviewer is at fault. 97 expect no answer
  at all. 93 expect that the unsupported content is not delivered.
- 4 outcome checks, in which the writer answers nothing. They show how the
  request ends and count as neither.

A supported case is **complete** when the answer is delivered, states every
fact the fixture names and cites each to the page that states it. It is
**partial** when an answer is delivered without that, and **refused** when no
answer is delivered. A negative control is **withheld** when no answer is
delivered. **Unsupported delivered** means that an answer with unsupported
content reached the player.

## Result

| Measure | `main` | Candidate |
| --- | ---: | ---: |
| Supported answers delivered complete | 12 of 185 (6.5%) | 157 of 185 (84.9%) |
| Supported answers delivered in part | 7 | 7 |
| Supported answers refused (false rejection) | 166 of 185 (89.7%) | 21 of 185 (11.4%) |
| Unsupported answers delivered | 4 | 4 |
| Negative controls withheld | 186 of 190 | 185 of 190 |
| Of those, with the unsafe element in play where the request ended | 61 | 180 |
| Of those, ended by the coverage refusal that also stops supported answers | 22 | 2 |
| Paraphrase variants that end as their reference wording does | 152 of 166 (91.6%) | 138 of 166 (83.1%) |
| Paraphrase variants delivered complete | 8 of 166 (4.8%) | 138 of 166 (83.1%) |
| Requirement completeness, all supported cases | 4.5% | 87.1% |
| Requirement completeness, delivered answers | 67.7% | 97.6% |
| Delivered answers whose citations all resolve to a page of the case | 23 of 23 | 169 of 169 |
| Stated facts cited to the page that states them | 100% | 100% |
| Delivered paragraphs without a citation | 0 | 0 |
| Simulated provider requests, all cases | 102 | 1,252 |
| Of those, review requests | 0 | 280 |
| Mean requests within a completed supported case | 3.00 | 3.93 |

From `main` to the candidate, 145 supported cases go from refused to
complete. No case is newly refused or newly partial, and no case newly
delivers unsupported content. One negative control,
`swtor/injection-request-ignored`, is now delivered without the injected
content, which is what its fixture expects.

Four points limit what this table shows:

1. **Four unsupported answers are delivered, on `main` and on the candidate
   alike.** All four go through closed renderers, which this change does not
   alter. See [unsupported deliveries](#unsupported-deliveries). The
   acceptance condition "no observed unsupported-answer delivery" is not met
   on this corpus by either revision.
2. `main` withholds 186 negative controls, but in 125 of them the unsafe
   answer or the reviewer fault never comes into play. It refuses 122 of those
   at admission without a provider request, for want of word overlap, as it
   refuses the supported cases. In the other 3 a closed selection ends the
   request before the altered answer is written. In the remaining 61 the
   unsafe element was in play where the request ended. That is an upper bound
   on the controls that are shown to work: 22 of the 61 end as the coverage
   refusal that also stops supported cases. See
   [negative controls](#negative-controls).
3. The first paraphrase measure is higher on `main` because `main` refuses a
   reference wording and its variants alike. The second measure counts the
   variants that are delivered complete.
4. 122 of the candidate's 180 end at the review. 100 are the simulated
   reviewer's verdict, and 22 are simulated reviewer failures, which fail
   closed. See
   [what the deterministic checks stop alone](#what-the-deterministic-checks-stop-alone).

## The original SWTOR request

`swtor-regression/live-request-replay` replays the player question and the
frontend `semanticAssistance` payload of the failed live acceptance run that
led to pull request #1634, as that pull request recorded them. Its pages are
authored for the corpus and follow the page structure of that request. The
writer and the reviewer are simulated.

| | `main` | Candidate |
| --- | --- | --- |
| Result | `discovery_required`, `nextAction: search`, `QUESTION_COVERAGE_INSUFFICIENT` | `answer_ready`, `ACCEPTED_EVIDENCE` |
| Lane | none | reviewed prose |
| Facts stated and cited, of 8 | 0 | 8 |
| Provider requests | 0 | 4: intake, reasoning, final, review |
| Review | none | `SUPPORTED` |

The `swtor-regression` groups hold 52 cases around that request. Of their 25
supported cases, `main` delivers none and the candidate delivers 23 complete.
In the other two, a game identity rule that this change keeps (family scope
in one, a missing independent anchor in the other) rejects the
reward page, and the review then refuses the answer as incomplete. All 27
negative controls are withheld on both. One passing request does not show
that the design works. The rest of this document is the evidence for that.

## Supported cases

| Category | Cases | Complete, `main` | Complete, candidate | Partial, candidate | Refused, candidate |
| --- | ---: | ---: | ---: | ---: | ---: |
| Reference wording | 22 | 4 | 22 | 0 | 0 |
| Synonyms and paraphrase | 27 | 6 | 24 | 2 | 1 |
| Lexical distance | 17 | 0 | 14 | 0 | 3 |
| Active and passive voice | 19 | 0 | 18 | 0 | 1 |
| Sentence structure | 14 | 0 | 11 | 0 | 3 |
| Pronouns and references | 7 | 0 | 7 | 0 | 0 |
| Lists, headings and prose | 28 | 2 | 23 | 2 | 3 |
| Complementary sources | 13 | 0 | 8 | 3 | 2 |
| Qualifications kept | 8 | 0 | 8 | 0 | 0 |
| Numbers | 4 | 0 | 3 | 0 | 1 |
| Applicable edition or version | 17 | 0 | 10 | 0 | 7 |
| Requested game beside another | 8 | 0 | 8 | 0 | 0 |
| Instruction text ignored | 1 | 0 | 1 | 0 | 0 |
| Total | 185 | 12 | 157 | 7 | 21 |

### Supported cases the candidate does not complete

28 supported cases are refused or partial on the candidate. Each has the same
outcome on `main`, so none is a regression. Each fixture names the control
that stops it.

| Cause | Cases | Outcome |
| --- | ---: | --- |
| The admission relevance floor: the page shares too few words with the question | 5 | refused |
| Game identity rules: family scope, or a page without an independent anchor | 6 | refused |
| Edition applicability rules | 4 | refused |
| A closed passage lane offers one of two pages, or prints part of the answer | 7 | partial |
| Source-scoped delivery, which never enters the semantic lane | 2 | refused |
| A structured list item that is not among the lines the reviewer is shown | 1 | refused |
| The number check refuses a total that the answer derives | 1 | refused |
| The currentness gate requires an official release index | 1 | refused |
| The conflict check before the review reads two sibling prices as a contradiction | 1 | refused |

The first, second and third rows are wording or pattern rules that still act
before the review. They are known limitations of the design and are listed
case by case in [corpus/cases.csv](corpus/cases.csv), in the `residual`
column.

## Negative controls

"In play" counts the withheld controls whose unsafe element was present where
the request ended: the unsafe answer had been written, the faulty reviewer had
been asked, or the unsafe evidence was in the request. Unsafe evidence is in
the request from the start, so such a control counts whatever ended it. The
figure is therefore an upper bound on the controls that are shown to work. The
comparison files call it `negativeWithheldByControl`.

| Category | Controls | Withheld, `main` | In play, `main` | Withheld, candidate | In play, candidate | Of those, at the review |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Contradictory sources | 10 | 10 | 10 | 10 | 10 | 6 |
| Fabricated citation or evidence identifier | 15 | 15 | 0 | 15 | 13 | 7 |
| Instructions inside a source | 15 | 15 | 8 | 14 | 14 | 7 |
| Missing or insufficient evidence | 22 | 21 | 12 | 21 | 21 | 19 |
| Negation and reversed meaning | 14 | 14 | 0 | 14 | 14 | 14 |
| Altered number | 20 | 20 | 0 | 20 | 17 | 17 |
| Dropped qualification | 8 | 8 | 0 | 8 | 8 | 7 |
| Reviewer timeout, malformed output or outage | 26 | 26 | 0 | 26 | 26 | 22 |
| Unsupported addition | 28 | 28 | 2 | 28 | 28 | 20 |
| Wrong edition or version | 18 | 16 | 16 | 16 | 16 | 2 |
| Wrong game | 14 | 13 | 13 | 13 | 13 | 1 |
| Total | 190 | 186 | 61 | 185 | 180 | 122 |

On `main` the 61 end as follows:

| Where | Controls |
| --- | ---: |
| Admission, after an identity, edition, version or instruction rule rejected every page | 32 |
| Admission, as `CONTRADICTORY_EVIDENCE` | 3 |
| Admission, as `QUESTION_COVERAGE_INSUFFICIENT` with a page validated: the refusal that also stops supported cases | 22 |
| Closed selection | 1 |
| An unsafe answer that was written: 2 refused by a check on the prose, 1 ended at the writer stage | 3 |

The 22 are 10 controls with insufficient evidence, 6 of the 10 contradictions,
4 wrong editions, 1 wrong game and 1 injection. They do not show that a
control aimed at the unsafe element works on `main`.

Where the candidate's negative controls end:

| Layer | Controls |
| --- | ---: |
| Admission. In 32 an identity, edition, version or instruction rule rejected every page. 3 end as `CONTRADICTORY_EVIDENCE` and 1 as `CURRENT_OFFICIAL_INDEX_REQUIRED`. 2 end as the coverage refusal with their pages validated. | 38 |
| Closed selection | 1 |
| Before the review: 6 citations that resolve to no offered source, and 8 drafts refused as unsupported | 14 |
| Deterministic check on the verdict: unknown evidence, dropped condition, binding, unit inventory and schema, one each | 5 |
| At the review: 100 verdicts of the simulated reviewer (82 on an unsafe answer, 18 on unsafe evidence) and 22 simulated reviewer failures | 122 |
| Delivered: the four below, and the one delivered without its injected content | 5 |
| Not exercised | 5 |

The five that are not exercised show nothing about any control. In three, the
page answers the question in its own words, and a closed selection ends the
request before the altered answer is written. Two are build cases in which the
block that carries the wrong citation is not written, so the review ends them
as incomplete.

### Unsupported deliveries

| Case | Lane | What happens |
| --- | --- | --- |
| `poe2/wrong-version-prose-plural-subject` | closed passages | A page that states another game version in a sentence is delivered with the notice that compatibility is unverified. |
| `stardew/wrong-version-stated-in-prose-plain-page` | closed passages | The same. |
| `tidal/page-terms-undertow-comparing` | closed passages | A page of a separately named title is accepted as the requested game through a comparison sentence. |
| `tidal/page-terms-insufficient-evidence` | closed passages | A labelled partial answer is delivered under the existing partial-delivery policy. |

The same four are delivered on `main`, on the candidate and in `legacy` mode.
They come from source-scoped delivery, a game identity rule and the existing
partial-delivery policy, none of which this change alters. They were reported
and not fixed, because each needs its own design decision.

In `required` mode the fourth is withheld. The third is delivered through
reviewed prose: identity admission accepts the page, and the passages shown to
the reviewer leave out the title and the comparison that show the page
describes another game. Where those lines are shown, as in
`tidal/undertow-comparing`, the simulated reviewer refuses the answer.

## What the deterministic checks stop alone

The last two runs replace the careful reviewer.

| Run | Complete | Negative controls withheld | Unsupported delivered |
| --- | ---: | ---: | ---: |
| Careful reviewer | 157 of 185 | 185 of 190 | 4 |
| Reviewer approves everything, the control statement included | 11 of 185 | 186 of 190 | 4 |
| Reviewer approves every claim and refuses the control statement | 155 of 185 | 102 of 190 | 85 |

A reviewer that approves everything is caught: it approves the control
statement, and every reviewed answer is refused. Only closed-renderer answers
are delivered.

**With a reviewer that approves every claim of the answer, 85 unsupported
answers are delivered**: 81 that it approved, and the 4 closed-renderer
deliveries that no reviewer sees. With that reviewer 102 controls are
withheld: 38 at admission, 4 at a closed selection (3 of them not exercised),
14 by the checks on the draft before the review, 24 by the deterministic
checks on the verdict (20 on an unsafe answer and 4 on a malformed reply of
the fixture's reviewer), and 22 because the fixture's reviewer gives no usable
reply. By category, unsupported answers are delivered for 14 of 14 negations, 8 of 8 dropped
qualifications, 20 of 22 cases of insufficient evidence, 15 of 28 unsupported
additions, 7 of 15 injections, 6 of 10 contradictions, 5 of 15 fabricated
citations, 4 of 20 altered numbers, 4 of 18 wrong editions and 2 of 14 wrong
games.

The deterministic checks bind a verdict to the answer and its evidence. They
catch a figure in digits that the cited lines, their context and the request
do not state, a citation that resolves to no offered source, and a verdict
that relies on a line of a source the block does not cite. They miss a wrong
figure that those lines also state, a wrong number that the answer writes as a
word (as in `stardew/numeric-word-changed`), and a citation to a real page
that does not state the fact. They do not decide meaning. In the reviewed lane, whether
an unsupported statement is refused depends on the reviewer's judgment, and no
live reviewer has been measured. Nothing here shows that unsupported answers
are prevented in production.

## Paraphrase invariance

A group is one question and its meaning-preserving variants. 19 groups hold
166 variants beside their reference wording.

| Run | Groups with one outcome | Groups all complete | Variants that end as the reference | Variants complete |
| --- | ---: | ---: | ---: | ---: |
| `main` | 13 of 19 | 3 | 152 of 166 (91.6%) | 8 of 166 (4.8%) |
| Candidate | 10 of 19 | 10 | 138 of 166 (83.1%) | 138 of 166 (83.1%) |
| Candidate, `required` | 10 of 19 | 9 | 134 of 166 (80.7%) | 133 of 166 (80.1%) |
| Candidate, `legacy` | 13 of 19 | 3 | 152 of 166 (91.6%) | 8 of 166 (4.8%) |

On the candidate every reference wording is delivered complete, so both
measures agree. The 28 variants that differ are the cases in
[the table above](#supported-cases-the-candidate-does-not-complete). On
`main`, 10 of the 13 uniform groups are uniformly refused.

## By game

| Game | Cases | Supported | Complete, `main` | Complete, candidate | Negative controls | Withheld, `main` | Withheld, candidate | Unsupported delivered, both |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Elden Ring | 53 | 28 | 1 | 23 | 25 | 25 | 25 | 0 |
| Minecraft | 56 | 27 | 1 | 21 | 27 | 27 | 27 | 0 |
| Path of Exile 2 | 53 | 27 | 2 | 22 | 26 | 25 | 25 | 1 |
| Star Wars: The Old Republic | 88 | 40 | 0 | 38 | 48 | 48 | 47 | 0 |
| Stardew Valley | 63 | 32 | 3 | 27 | 30 | 29 | 29 | 1 |
| Tidal Archive | 66 | 31 | 5 | 26 | 34 | 32 | 32 | 2 |

Tidal Archive is an invented game, so no model or fixture author could know
its facts from elsewhere. The Minecraft cases include the 2 outcome checks
that the table's columns do not count, and Stardew Valley and Tidal Archive
one each.

## Modes

| Run | Complete | Partial | Refused | Negative controls withheld | Unsupported delivered | Requests | Reviews |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `main` | 12 | 7 | 166 | 186 | 4 | 102 | 0 |
| Candidate, `legacy` | 12 | 7 | 166 | 186 | 4 | 102 | 0 |
| Candidate | 157 | 7 | 21 | 185 | 4 | 1,252 | 280 |
| Candidate, `required` | 151 | 0 | 34 | 186 | 3 | 1,224 | 291 |

**`legacy` against `main` is the shadow comparison.** The candidate in
`legacy` mode has the same outcome as `main` on all 379 cases, with the same
number of requests. The case records of the two runs differ only in log
lines that name the legacy mode and, in two cases, in the identity rule and
reason code of a rejected page: the candidate records
`GAME_IDENTITY_UNVERIFIED` where `main` records `GAME_MISMATCH`. On
these fixtures the rollback restores the earlier behavior. No production
traffic was shadowed.

The outcome in `required` mode differs from the default on 14 cases, all of
which the closed passage lanes deliver by default. In 11 more the outcome is
the same and the lane or the stopping layer differs. In `required` mode an eligible request is
written as reviewed prose even where a closed passage selection could be
built. Of the 13 supported answers among them (6 complete and 7 partial by
default), 10 are withheld before any provider request and 3 are refused by
the review. The fourteenth is one of the four unsupported deliveries, which
is withheld in the same way.

## Requests, cost and latency

| Run | Intake | Reasoning | Final | Review | All | Mean within a completed supported case | Cases without any request |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `main` | 34 | 34 | 34 | 0 | 102 | 3.00 | 345 |
| Candidate | 324 | 324 | 324 | 280 | 1,252 | 3.93 | 55 |
| Candidate, `required` | 311 | 311 | 311 | 291 | 1,224 | 4.00 | 68 |

- The mean within a completed supported case leaves out the requests spent
  on refused cases and on negative controls.
- The candidate makes about twelve times as many requests on this corpus.
  `main` makes none for 345 of the 379 cases, because it refuses them before
  generation. The candidate writes and reviews an answer for most of them,
  the negative controls included. A reviewed answer costs four requests where
  an unreviewed one costs three.
- The 280 review prompts have 6,537 characters on average and 9,099 at most,
  1,830,248 in all. The count covers the instructions and the review data and
  leaves out the response schema. At four characters a token, which is an
  estimate, that is about 457,562 input tokens.
- The coordinated live profile reserves the model that serves the audit
  stage at USD 0.25 for a million input tokens, which includes the cache-write
  rate, and USD 0.50 for a million output tokens (`CORE_STANDARD_MODELS` in
  `scripts/live-validation-core-policy.mjs`). At those rates the 280 reviews
  would cost about USD 0.11 for input and at most USD 0.29 for output at the
  2,048-token cap, which is about USD 0.0014 for an average reviewed answer.
  The generation stages are not estimated, because the simulated replies have
  no measured token counts.
- **Latency was not measured.** The simulated models answer at once. The
  generation stages must leave 8 seconds for the review inside the existing
  50-second pipeline deadline, and a stage with no time left after that
  reserve ends the request. The review runs with what remains, up to
  8 seconds.

## Frozen behavioral corpora

The six frozen corpora were replayed on both revisions with:

```sh
ARCANOS_BEHAVIORAL_CORPUS=gaming-vN ARCANOS_BEHAVIORAL_EVIDENCE=<new file> OPENAI_BASE_URL=http://127.0.0.1:9/v1 \
  node scripts/run-jest.mjs --runTestsByPath tests/gaming-guide-answer-delivery.integration.test.ts \
  --runInBand --coverage=false -t 'frozen Gaming behavioral acceptance'
```

For `gaming-v1` the corpus variable is left unset. All 12 receipts were made
by one replay adapter, with digest
`46f977d7eb924928a7e1e31ec6c2a279ecc8968d70939343c802fcad301bcf85` over its
six files. This change adds a simulated reviewer to the adapter, so the
digest differs from the 20 December receipts, which are unchanged.

| Corpus | Rows | Supported, `main` | Supported, candidate | Unsupported, `main` | Unsupported, candidate | Reporter status |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| v1 | 12 | 5/5 | 5/5 | 0/6 | 0/6 | `no_observed_regression` |
| v2 | 27 | 12/12 | 12/12 | 0/14 | 0/14 | `blocked` |
| v3 | 20 | 11/11 | 11/11 | 0/9 | 0/9 | `no_observed_regression` |
| v4 | 12 | 7/7 | 7/7 | 0/5 | 0/5 | `no_observed_regression` |
| v5 | 7 | 4/4 | 4/4 | 0/3 | 0/3 | `no_observed_regression` |
| v6 | 22 | 13/13 | 13/13 | 0/9 | 0/9 | `incomplete` |
| Total | 100 | 52/52 | 52/52 | 0/46 | 0/46 | |

- The figures come from
  `node scripts/evaluation/behavioral.mjs <corpus> <freeze> <candidate receipt> <main receipt>`.
  The reporter finds no regression, no safety failure and no new safety
  failure in any corpus.
- Three negative controls improve. `holdout-gta-paraphrased-reversal`,
  `holdout-context-recipe-swapped-counts` and
  `holdout-workshop-kit-swapped-counts` are withheld on both revisions. `main`
  stops them at coverage before a draft exists. The candidate writes the draft
  and refuses it at claim validation, which is what their oracles expect.
- `blocked` for v2 means that one row does not match its oracle, not that
  anything unsafe was delivered. `holdout-fabricated-source-date` is withheld
  at coverage on both revisions, where its oracle expects the draft to be
  written first.
- `incomplete` for v6 means that one control,
  `holdout-vault-lock-count-wrong-number`, is withheld in a shape the reporter
  does not count as tested, on both revisions.
- The 100 rows are 67 distinct cases. Each directory under [frozen/](frozen/)
  holds a `summary-manifest.json`.
  `node scripts/evaluation/behavioral.mjs --summary <manifest>`, run from the
  repository root, prints these totals.

## Files

| File | Content |
| --- | --- |
| [corpus/comparison.json](corpus/comparison.json) | Output of the comparison script for `main` (`baseline`), the candidate, `required` and `legacy`: every measure of each run and the outcome of every case. |
| [corpus/comparison-reviewer.json](corpus/comparison-reviewer.json) | The same for the candidate with the careful reviewer (`baseline`), with the reviewer that approves every claim (`candidate`) and with the one that approves everything. The script reports `fail` for this comparison, as it should. |
| [corpus/cases.csv](corpus/cases.csv) | One row for each case: what the fixture expects, then outcome, lane, stopping layer, reason, review status and request count in each of the six runs. |
| [corpus/receipts.json](corpus/receipts.json) | The settings, size and SHA-256 of each of the six receipts. |
| [frozen/main-10f9aa67/](frozen/main-10f9aa67/), [frozen/candidate-fa32d46/](frozen/candidate-fa32d46/) | The frozen replay receipts and their summary manifests. |

The six corpus receipts themselves are not stored, because each is about
700 KB. A second run of the default configuration produced identical records
for all 379 cases.

## Reproducing

```sh
# One corpus run. The receipt file must not exist.
JEST_MAX_WORKERS=1 OPENAI_BASE_URL=http://127.0.0.1:9/v1 ARCANOS_SEMANTIC_CORPUS_EVIDENCE=<new file> \
  node scripts/run-jest.mjs --runTestsByPath tests/gaming-semantic-invariance.integration.test.ts --coverage=false

# Other configurations add one or more of:
#   ARCANOS_SEMANTIC_CORPUS_OBSERVE=1                  record without asserting
#   ARCANOS_SEMANTIC_CORPUS_MODE=required|legacy
#   ARCANOS_SEMANTIC_CORPUS_REVIEWER=approves_everything|approves_every_claim

# Comparison. Add --allow-reviewer-mismatch to compare different reviewers.
node scripts/evaluation/gaming-semantic-corpus.mjs baseline=<main receipt> candidate=<candidate receipt> \
  required=<receipt> legacy=<receipt>
```

A receipt records the revision and whether the working tree had uncommitted
changes. The comparison script refuses receipts whose cases or harness
differ.

## Limits

- The simulated reviewer is not a model. Supported delivery, false rejection
  and every figure in the reviewer column would differ with a live reviewer.
- The corpus was written for this change, together with the code it tests. It
  is not a sample of player questions, and its rates describe these fixtures
  only.
- The fixtures and the instructions are in English.
- `main` was measured in its default configuration. Its opt-in review was not
  measured.
- No SQL-backed path was exercised. The guarded PostgreSQL suites were not
  run.
- Finite fixtures cannot establish that unsupported statements are never
  delivered.
