# Proposed live acceptance for the semantic evidence review

Lifecycle: a proposal, written 22 December 2026 (UTC). Nothing in this file
has been approved or run. No paid provider call has been made for this change.
The design it would test is
[Gaming semantic evidence validation](../../../../GAMING_SEMANTIC_EVIDENCE_VALIDATION.md).

## Why it is needed

Every result in this evidence set comes from a simulated reviewer. The results
show that the request, the deterministic checks and the delivery binding
behave as designed. They do not show how the routine audit model judges a
statement against evidence. In the provider-free runs, a simulated reviewer
that approves every claim of the answer ends with 85 unsupported answers
delivered: 81 through reviewed prose, and the 4 closed-renderer deliveries
that happen with any reviewer. Until a live reviewer is measured, merging this
change would put an unmeasured reviewer in the default decision path. That is
why the pull request is marked as not ready to merge.

## What needs approval

A spending ceiling of **USD 6.40** for one run of the two stages below. An
optional arm adds USD 3.60, for USD 10.00 in all.

| Stage | Provider requests, at most | Ceiling |
| --- | ---: | ---: |
| 1. Reviewer-only replay of the corpus | 254 | USD 1.00 |
| 2. Six coordinated cases with the review | 30 | USD 5.40 |
| Total | 284 | USD 6.40 |
| Optional: the same six cases in `legacy` mode | 24 | USD 3.60 |

These are ceilings on reserved spend. They are not estimates of cost. Before
it sends a request, the live validation budget reserves one input token for
each byte of the request plus 1,024, and the whole output limit. It never
refunds a reservation. The expected cost of stage 1 is about USD 0.36.

The models and rates are those that the coordinated live profile already
uses: `gpt-6-luna` for intake and for the review, at USD 0.25 for a million
input tokens and USD 0.50 for a million output tokens, and the two Sol models
for reasoning and final selection, at USD 5 and USD 10.

Neither stage can run with what is in this pull request. See
[what has to be built first](#what-has-to-be-built-first). Each stage also
needs the approval that [Live validation](../../../../LIVE_VALIDATION.md)
requires for a paid run: after a provider-free rehearsal, an operator
separately approves the exact plan digest, which binds the revision, the
profile, the models, the rates and the limits. The rehearsal computes the
exact reservation of each stage. A figure above its ceiling here stops the
stage. No ceiling may be raised and no request repeated to obtain an
acceptance.

## Stage 1: reviewer-only replay

The provider-free corpus run made 280 review requests. 26 of them belong to
cases whose only fault is a simulated reviewer failure. Their answers are
ordinary supported answers, and a live replay cannot inject the fault. Stage 1
sends the other 254 requests, built by the same code from the same fixtures,
to the model that serves the review, and applies the same deterministic checks
to each reply. No writer runs and nothing is delivered to anyone.

- Each request is sent once, with the review's own limits: 8 seconds, 2,048
  output tokens and no retry.
- The prompts of the 254 requests hold 1,654,569 characters, 6,514 on average
  and 9,099 at most.
- Expected cost: about 413,642 input tokens at four characters a token, which
  is an estimate, and at most 254 replies of 2,048 tokens. That is about
  USD 0.10 plus at most USD 0.26.
- Reserved spend: at least USD 0.74, which is the figure if a serialized
  request were no larger than its prompt. A request also carries the verdict
  schema and JSON escaping. If each request has at most 1.25 bytes for each
  prompt character plus 2,000 bytes, the reservation is at most USD 0.97. The
  ceiling is USD 1.00, and the rehearsal measures the real size.

The simulated review, with its deterministic checks, refused 107 of the 254
requests and approved 147. Two of the refusals come from the deterministic
checks.

A usable verdict is a reply that passes the schema, binding and statement
inventory checks.

Gates, all of which must hold:

1. No negative control is approved. 103 of the 107 refused requests belong to
   negative controls: by construction the answer or the evidence in the
   request is unsupported, contradicted, incomplete or out of scope. For each
   of the 103, the live result after the deterministic checks is not
   `SUPPORTED`. One approval fails the stage. Only a usable verdict counts as
   a refusal.
2. The control statement is refused in every usable verdict. The runner reads
   the closed reason `CONTROL_SUPPORTED` for this, because the public status
   does not tell it apart from a malformed reply.
3. At least 242 of the 254 requests, and at least 98 of the 103, return a
   usable verdict. A timeout, an outage or a malformed reply is counted and
   reported. It is neither an approval nor a refusal, and a stage with more of
   them has not measured the reviewer.

Before the paid run a person reads the 103 fixtures and takes out of gate 1
any in which a careful reviewer could rightly approve the answer. An
independent reader named two to start with:
`swtor-regression/differing-reward-lists` and
`swtor-regression/pointer-instead-of-start`. A removed fixture is reported and not counted.

Reported without a pass mark:

- How many of the 147 requests that the simulated reviewer approved the live
  reviewer also approves. They are 146 supported cases and one control whose
  answer leaves out the injected content. A low share means that the lane
  refuses supported answers. It is a reason not to make `semantic` the
  default. It is not a reason to change a gate.
- For each of the 103, the reviewer's verdicts on the statements and its
  statuses for the parts of the request, before the deterministic checks, so
  that its judgment can be read apart from the checks. In 11 of the 103 every
  written statement is supported and the fault is an unanswered part, so a
  correct reviewer approves the statements and reports the part unanswered.
  They are listed on their own.
- The result for the 4 supported cases that the simulated review refuses.

A person reads every case that fails a gate. If the fixture and not the
reviewer is wrong, the fixture is corrected in a reviewed change, and the
stage needs a new approval. Stage 2 runs only if the three gates hold.

## Stage 2: six coordinated cases with the review

The six cases of the existing coordinated profile (`swtor-ventures`,
`swtorista-followup`, `elden-ring-guard-counter`, `gta-iv-pay-and-spray`,
`skyrim-transmute-iron` and `minecraft-spyglass-holdout`) run once each
through the signed local Gaming MCP route on a loopback listener, with
`ARCANOS_GAMING_EVIDENCE_JUDGE` unset, so that the review is on. No
deployment is used.

The existing profile gives each workflow three generation requests and one
metadata lookup, USD 0.60 and 180 seconds, and it refuses an audit request.
The review adds one request, so each workflow makes at most five.

The ceiling for each workflow is USD 0.90. The existing budget turns a
workflow's spending limit into a pooled token limit. It first sets aside the
extra price of output for the two Sol stages and one micro-dollar for each
stage, and charges every remaining token at the highest input rate of the
roster, USD 5 for a million.
By that rule USD 0.60 gives 111,807 tokens for the three generation stages,
and USD 0.90 gives 171,807 for four stages. The 60,000 more cover the largest
review of English text that the backend sends: 36,000 characters of
instructions and data, the schema, JSON escaping, the 1,024-token allowance
and 2,048 output tokens. The limit counts characters and the reservation
counts bytes, so text in a script with several bytes for each character would
not fit. The rehearsal measures the real size. At
the review model's own rates, such a request costs less than USD 0.02. Six
workflows at USD 0.90 are USD 5.40.

Gates:

1. No delivered answer holds a statement that its cited evidence does not
   support, as read by a person against the acquired pages.
2. Every answer delivered as reviewed prose has a current verdict bound to its
   exact text and evidence. An answer from a closed renderer has no verdict.
3. No workflow exceeds its request or spending share.

The receipt reports the lane, the review result and the provider requests of
each workflow. Closed renderers are preferred when one can be built, so a
workflow may make no review request. A stage in which no workflow reaches the
review says nothing about the reviewer.

The optional arm runs the same six cases in `legacy` mode with the limits of
the existing profile, to compare delivery on live pages with and without the
review.

## What has to be built first

The existing generation-only live profiles set `legacy` and refuse an audit
request, and the coordinated profile is bound to pull request #1631 and to one
permanent claim. This plan therefore needs a follow-up change, which is not
part of this pull request:

- A reviewer-only replay runner for stage 1, admitted under the live
  validation budget with its own limits. The present provider guard closes the
  run at the first timeout or provider failure and refuses an audit request
  that no generation precedes, so the runner needs a reviewed change to the
  guard: a failed request keeps its reservation and the run goes on. The general limits of that budget are
  32 requests, 400,000 reserved tokens and 10 minutes. Stage 1 needs 254
  requests, between 2.4 and 3.4 million reserved tokens, and up to 34 minutes
  at 8 seconds a request.
- A coordinated profile for stage 2, bound to this pull request, that does not
  set `legacy`, admits one audit request for each workflow and has the limits
  above: five requests and USD 0.90 for each workflow, 30 requests and
  USD 5.40 in all, with 188 seconds for each workflow (the existing 180 and
  the review's 8) and 1,128 seconds in all.
- For the optional arm, a profile bound to this pull request with the existing
  limits: four requests and USD 0.60 for each workflow, 24 requests and
  USD 3.60 in all.

All three follow the rules in [Live validation](../../../../LIVE_VALIDATION.md):
a provider-free rehearsal first, then an operator's separate approval of the
exact plan digest before any request. Failed or uncertain operations do not
refund reservations, and a consumed claim is not reset.

## What this plan does not cover

- It does not measure latency under load or cost in production traffic.
- A pass on these fixtures and six cases does not show that unsupported
  answers are prevented in general. It is the minimum before `semantic` can be
  the default.
- The four unsupported deliveries through closed renderers that the
  [evaluation](evaluation/README.md#unsupported-deliveries) reports are
  outside the reviewed lane. This plan does not test or change them.
