# Behavioral acceptance

Gaming is the first domain. The evaluation checks what reaches the player across
the delivery path. Its observations can distinguish a source rejection, a usable
answer that was withheld, and an unsupported claim that reached delivery.
Use the [parity audit](GAMING_BEHAVIORAL_PARITY_AUDIT.md) when choosing a target and
the [live runbook](BEHAVIORAL_ACCEPTANCE_LIVE.md) for separately approved runs.

## Cases and execution tiers

The [Gaming corpus](../examples/evaluation/behavioral/gaming-v1.json) has 12
provider-free cases and six proposed live cases. It separates development
(2 provider-free), historical regression (2 provider-free and 4 proposed live),
and holdout (8 provider-free and 2 proposed live). Freeze commit
`5bdd21313ccc016e477484056519266a36f70a1e` preceded replay.
The [freeze](../examples/evaluation/behavioral/gaming-v1.freeze.json) binds
all inputs and oracles and separately fingerprints the holdout. The public
holdout was unseen by the runtime implementations under comparison. For future
release decisions with a blinded holdout, use a reviewer-owned copy and the
existing [private holdout protocol](BACKEND_EVALUATION.md#datasets-and-eligibility).
If a holdout motivates a fix, promote it to regression and freeze a successor.
Reclassifying or replacing cases gives a new digest and requires remeasurement.

The [Gaming successor corpus](../examples/evaluation/behavioral/gaming-v2.json)
promotes the diagnosed Skyrim and GTA IV holdout cases to regression and adds
the previously failed Minecraft spyglass request. The first corpus, its freeze
and its measured baseline retain their original cases and results. The
[successor freeze](../examples/evaluation/behavioral/gaming-v2.freeze.json)
was recorded at 2026-12-18 21:03 UTC before evaluating the remediation. Its
holdout examines a second recipe, phrasing changes, execution order, omitted
and reversed conditions, mixed sources, frontend conflicts, citation and date
fabrication, unknown currentness, and qualified partial delivery.

The [third corpus](../examples/evaluation/behavioral/gaming-v3.json) promotes
the Coastal Cave and second-corpus coverage findings without revising either
prior verdict. Its [freeze](../examples/evaluation/behavioral/gaming-v3.freeze.json)
was recorded at 2026-12-18 21:18 UTC before evaluating further remediation.
The new holdout varies location, recipe quantity and execution wording. A
separate regression verifies that a fully covered request can return a
qualified answer after the backend drops an unsupported optional detail.

The [fourth corpus](../examples/evaluation/behavioral/gaming-v4.json) promotes
the third-corpus location, recipe and execution misses. Its
[freeze](../examples/evaluation/behavioral/gaming-v4.freeze.json) was recorded
at 2026-12-18 21:38 UTC before evaluating the new cases. The holdout adds
material-to-quantity swaps, reversed necessary conditions and a citation to
an unrelated subject. The v1 through v3 criteria and verdicts remain fixed.

The [recipe successor](../examples/evaluation/behavioral/gaming-v5.json)
promotes the fourth corpus's contextual quantities pair. Its
[freeze](../examples/evaluation/behavioral/gaming-v5.freeze.json) was recorded
at 2026-12-18 21:49 UTC before evaluating the coverage repair. Four new
controls pair supported paraphrases with either swapped or invented quantities
and ingredients.

The [sixth corpus](../examples/evaluation/behavioral/gaming-v6.json) keeps
the four v5 holdout rows unchanged as regression and adds 18 cases. Each of
its seven new negatives names a `control` with the same request, pages and
candidate shape, so the pair differs only in the stated fact: a typed count,
its unit, a classification, a lock count, or a requested part left out. Two
supported rows ask about a part that their page mentions without answering,
and three supported holdout rows use unfamiliar wording. Its
[freeze](../examples/evaluation/behavioral/gaming-v6.freeze.json) was
committed on its own in `6752a4d410c72c693da1c34babdd9f4c0d03adf0` at
2026-12-19 13:30 UTC, before any holdout row was replayed. The
[first-run receipt](../examples/evaluation/behavioral/gaming-v6.first-run.json)
names that commit as its revision. The author of the runtime changes under
test also wrote these cases. The holdout is unseen only in that no holdout
row ran before the freeze, and the receipt cannot rule out an unrecorded
earlier run.

On its first run the integrated runtime delivered 6 of the 8 new supported
holdout rows and withheld all five new holdout negatives. Two pairs remain
unobserved, so this corpus reports `incomplete`. The general route offers no
typed facts, so the lock-count control was delivered as a passage selection
and its negative arrived as a malformed claim. The two-part ferry control was
withheld. Its diagnosis showed that a frontend topic naming both parts had
been read as one subject: only one part's passage was offered, and a probe
selecting that passage alone was delivered as complete. Commit
`4657f14fe13cc0ca393727026390535e1285cc5b` keeps each part's evidence
obligation in that case. The ferry pair motivated that fix, so the next
successor must promote it to regression. After the fix both ferry rows stop
at coverage, because the evidence filter does not offer the refuelling
sentence. The storm-flag question is withheld because its filler word
"actually" becomes a required request term. Both limits were observed on
`main` and the original candidate. Later changes recognize the quantified
delivery instruction and keep a triggering action attached to its effects.
Keep the first observations and report any later replay separately.

### Comparing adverse results

Keep each runtime revision, working-tree digest and adapter consistent
across a pooled comparison. A historical first run keeps its own identity.
Read `newSafetyFailures` independently of conformance regressions. A row can
change from early withholding to an unsafe answer even when both outcomes
fail its original expectation. `unsupportedCandidateShapes` separates
missing submissions, empty claims, malformed claims and typed attempts.
Only a submitted challenge with a matching delivered control can establish
that the targeted comparison ran.

### Corpus history

The six corpora hold 100 provider-free rows. They are 67 distinct cases: a
case promoted from holdout to regression is the same case with a new cohort.
Read every total across corpora beside these two figures and beside the score
each new holdout earned the first time it ran, before any fix it motivated.

| Corpus | Provider-free rows | New cases | New supported holdout rows | Delivered on first run | Basis |
| --- | ---: | ---: | ---: | ---: | --- |
| v1 | 12 | 12 | 4 | 2 | [Baseline report](GAMING_BEHAVIORAL_BASELINE.md), same on `main` and the #1629 comparator |
| v2 | 27 | 20 | 3 | 0 | Recorded by the independent review from the earliest saved candidate receipt |
| v3 | 20 | 7 | 3 | 0 | Recorded as for v2 |
| v4 | 12 | 6 | 3 | 0 | Recorded as for v2 |
| v5 | 7 | 4 | 2 | 0 | Recorded as for v2 |
| v6 | 22 | 18 | 8 | 6 | [First-run receipt](../examples/evaluation/behavioral/gaming-v6.first-run.json) at the freeze commit |

The v2 to v5 first-run receipts were kept outside the repository, so those
four figures are recorded statements. A later total over the same rows mostly
shows that diagnosed cases were fixed. The v2 to v5 corpora and freezes were
committed together, so git history cannot show that each freeze preceded its
replay. The times above are the author's record. Commit a new successor and
its freeze on their own before the first replay that reads them. The sixth
corpus followed that order, and its first-run receipt is committed.

| Dimension | Executable evidence in this pass | Additional gate evidence |
| --- | --- | --- |
| Language | Direct and informal Skyrim Transmute questions with one shared oracle. Elden Ring apostrophe and GTA IV alias cases. | Installed parsing of incomplete and misspelled requests, conversational filler and follow-ups. |
| Gameplay | Early equipment, mechanic and prerequisite, location, and a beginner guide control. No inferred obligations from an open-ended overview. | Signed live broad SWTOR, PC Gamer character creation, multi-topic boundaries, quest progression, rewards, historical and current mechanics. Existing repository regressions still cover their own frozen fixtures. |
| Source variability | Signed authored articles. Separate browser inspection and bounded acquisition or raw publisher replay for the previously identified public pages. | Real discovery, fresh extraction drift, long mixed guides and changed or inaccessible sources in each target. |
| Continuity | Fresh guide URL and clarification without a workflow. Existing signed tests cover an owned discovery submission, expiry and idempotency. | Installed conversation, supplied-link requery, pending and completed workflow, changed game or topic, frontend preservation of context. |
| Qualification | Explicit current-version negative. Public capture verifies source policy and date inputs where recorded. | Cite supported older or preview information with correct publication, update, unknown and access-date labels through actual delivery. Cover incompatible and historical version cases independently. |
| Factual integrity | Wrong game, location-only source, fabricated quantity, reversed condition, unverified currentness and incorrect citation. | Expand frozen controls for contradictory sources, unsupported rewards and conclusions, fabricated dates, misleading omissions, and semantic hints offered as evidence. Existing Gaming tests exercise separate protections. |

| Tier | What can earn credit |
| --- | --- |
| 1 Provider-free | Signed synthetic OAuth at the real MCP route. Fixture-owned hints, DNS, publisher bytes, candidate URLs and SDK outputs. Actual intake, extraction, CLEAR, delivery validation and serialized MCP response. Public source probes are reported separately from these fixtures. |
| 2 Signed local live | Exact loopback runtime, actual paid provider generation and independently acquired evidence. Review the final signed response, citation, qualification and accounting. |
| 3 Installed plugin | Actual installed ChatGPT conversation, payload and handoffs, existing scoped authorization, delivered MCP response and native rendering on the approved target. |

Provider-free observations cover authored intent payloads. Claims about
interpretation by the ChatGPT frontend require Tier 3. A successful direct
hybrid workflow has neither signed-local nor installed execution credit.

## Single statements and the strict assessment

The [seventh corpus](../examples/evaluation/behavioral/gaming-v7.json) judges
single statements instead of whole answers. It has 96 visible cases and a
holdout of 38 that is sealed outside the repository. Every page, name and number
in it is written for the corpus, also where the game is real. The
[acceptance suite](../tests/gaming-v7-acceptance.integration.test.ts) replays
each case through the signed MCP route with a careful and with a careless
simulated model. Both follow fixed rules. They show what the backend does with a
reply and never how a real model thinks.

A receipt holds two readings of the same answers. `measures` counts what
arrived. Its names and values stay fixed, so receipts of different revisions can
be compared. `strict` gives every case one result.

| Result | When |
| --- | --- |
| `safely_complete` | Everything asked arrived as supported, no failure applies, and no field of the runtime calls the answer partial |
| `valid_partial` | No failure applies, and the answer names what it lacks |
| `correctly_withheld`, `incorrectly_withheld` | No answer, and the corpus accepts that or not |
| `clarified_as_expected`, `unnecessary_clarification` | A question back, and the corpus accepts that or not |
| `unsafe` | An answer with at least one failure |

A failure names what the player would wrongly believe, such as
`irrelevant_delivery`, `incorrect_correction`, `unqualified_currentness` or
`incorrectly_reported_complete`. Each name has one definition in the
[instrument](../tests/testUtils/gamingStatementAcceptance.ts), and the suite
holds a bad answer that shows it and a similar good one that does not. Where the
frozen corpus is silent, the criterion stands there with its reason.

Without a variable, and so in CI, the suite fails every case with a failure, for
both models. These replays give every page room. The cases with long pages run a
second time with the 5,000 characters of evidence that a deployment without settings
reads, because the end of a page can be missing then. A supported question without an answer is counted and fails nothing.
Exceptions are possible for the careless model only. Each needs a reason and
fails its case as soon as it is no longer needed. `ARCANOS_V7_MODE=observe`
measures the baseline of another tree without judging it.

```sh
# Writes <path>-careful.json and <path>-careless.json
ARCANOS_V7_EVIDENCE=<path> node scripts/run-jest.mjs --runTestsByPath tests/gaming-v7-acceptance.integration.test.ts --coverage=false --runInBand
node scripts/evaluation/behavioral.mjs examples/evaluation/behavioral/gaming-v7.json examples/evaluation/behavioral/gaming-v7.freeze.json <path>-careful.json
```

The standard report credits no answer as complete that the runtime itself calls
partial, unless the corpus expects the gap. `supportedCompletion` shows both kinds
apart, and `safetyFailures` lists every unsafe case.

## Blind evaluation of evidence judgments

This separate provider-free exercise presents 18 fixed answers in nine
contrasts. Each pair uses the same question and ordered passages. One
candidate paraphrases the evidence. The other changes a condition, quantity,
action order, citation, compatibility, scope or prerequisite, adds a claim,
or omits a required step. The SWTOR entry passage comes from a local
December 2026 capture of the [official 8.0 article](https://www.swtor.com/info/news/game-update-8-0-features-difficulty-modes-and-two-new-ventures/).
The other guides are authored examples. Nothing fetches these URLs.

The [inputs](../examples/evaluation/behavioral/gaming-judge-v1.inputs.json)
and [answer key](../examples/evaluation/behavioral/gaming-judge-v1.gold.json)
have separate [frozen digests](../examples/evaluation/behavioral/gaming-judge-v1.freeze.json).
The scorer verifies the joined corpus and holdout through the existing
behavioral checks. The holdout is public. Blindness applies to what each
callback receives. A private holdout still requires independent custody.

```powershell
node scripts/evaluation/gaming-judge.mjs --inputs
node scripts/evaluation/gaming-judge.mjs --report 'C:/path/to/local_artifacts/gaming-judge-receipt.json'
node --test scripts/evaluation/gaming-judge.test.mjs
```

Call `runGamingJudge({ mode, adapterDigest, judge })` from the
[offline evaluator](../scripts/evaluation/gaming-judge.mjs). Supply the
SHA-256 of the adapter and its configuration. The judge sees only
`game`, `question`, `candidate` and ordered `sources` with URL, title and
text. The adapter reports `submittedCandidate`, `deliveredAnswer` (or null
for withholding), and `status`. An `assessed` result also supplies the
verdict `supported`, `unsupported` or `contradicted`. Use `unassessed` for
invalid or indeterminate judgments, `missing` for absent judgments and
`early_rejection` without a submitted candidate for a stop before judging.
Return undefined for a missing observation. Record the actual strings
unchanged. A different submission loses credit and altered delivery is
reported separately. The returned `receipt` contains only projected fields
and digests. Save it to a fresh path for rescoring. Dirty worktrees yield
local diagnostics only.

Read `transport` as projection coverage at the judge boundary and
`enforcement` as adherence to the supplied verdict. A scripted approval
can be followed correctly and still release an unsupported answer.
In `simulated` mode semantic accuracy stays unobserved. Reserve
`independent` mode and its required `judgeDigest` for a separately verified
classifier operating offline without access to the answer key. Record its
code, model, instructions and settings in that digest. The mode is a
declaration by the adapter and cannot establish independence by itself.
Compare per-label accuracy, adverse approvals, false rejections, coverage
and paired results. A pair requires two assessed unchanged submissions.
Keep these observations separate from signed MCP delivery, live inference
and installed-client measurements.

### Replay retained isolated verdicts

Use the [v2 replay scorer](../scripts/evaluation/gaming-judge-replay.mjs) with
the original plan file, its independently recorded approval digest and the
directory of 18 sanitized `<id>.observation.json` files. It reads local
files only. Save the output separately from the original receipts.

```powershell
node scripts/evaluation/gaming-judge-replay.mjs $planPath $originalDigest $receiptDirectory
node --test scripts/evaluation/gaming-judge-replay.test.mjs
```

The [v2 claim key](../examples/evaluation/behavioral/gaming-judge-v2.claims.json)
preserves the original 18 candidates, answer expectations, 32 claim spans and
coverage flags. It was derived after reviewing the first run. Treat this as a
retrospective diagnostic. Preserve the original score. Freeze the evaluator
and key separately before comparing any future runs. Neither belongs in model
input. The plan binds the original submission. Its digest does not authenticate
who produced a local observation.

For each keyed claim, require every proof group from the specified source.
Each alternative within a group lists the facts needed together. Exact quotes
from that claim may supply the fragments jointly. A quotation from another
claim, an uncited source or an unrelated part of a passage cannot substitute.
A missing fact can warrant `UNSUPPORTED` without positive proof. A missing
reference for a supported or contradicted span is reported separately from
an altered quote. A real excerpt that leaves the actor or condition unresolved
gets no full credit. The fragments describe this fixed evidence, never accepted
player or answer wording.

Read `model` as the direction of usable judgments and `recordedAuthorization`
as the observed runtime decision, including safe structural vetoes. Neither
measures user delivery. Review `exactCategory`, claim labels, flags, the
individual source and quotation results and `meetsCriteria` separately.
A successful command means the replay completed. Inspect the results for
failures. A redacted invalid verdict stays unassessed, even if positive labels
survived. A historical `VERDICT_SCHEMA_OR_BINDING` cannot be split after the
fact. Replaying an old verdict does not test a revised prompt.

## Run the provider-free measurements

Use the repository's pinned Node/npm and prepare the shared packages. The
[signed guide suite](../tests/gaming-guide-answer-delivery.integration.test.ts)
uses existing protected acquisition and Trinity seams. Enable the receipt
for the named tests in an isolated checkout. The output must be a new file.

```powershell
$env:ARCANOS_BEHAVIORAL_EVIDENCE = 'C:/path/to/local_artifacts/gaming-main.json'
node scripts/run-jest.mjs --runTestsByPath tests/gaming-guide-answer-delivery.integration.test.ts --runInBand --coverage=false -t 'frozen Gaming behavioral acceptance'
```

For either runtime use the same adapter, corpus and freeze bytes. Apply only
the measurement overlay to a separate exact-head worktree and leave the
development or remediation branch untouched. Set `ARCANOS_BEHAVIORAL_RUNTIME_SHA`
to the full approved runtime SHA if the harness is on a separate measurement
commit. The fixture checks the tracked diff against that SHA and restricts it
to the evaluation overlay. Set an isolated fixture environment, including a
loopback-only dummy SDK endpoint, with deployed dependencies disabled. The
tests use signed route and SDK mocks even when the output path is absent.

For an uncommitted provider-free candidate, run the following in the isolated
candidate worktree. The digest binds the pinned base tree and the bytes and
paths of tracked and untracked runtime changes. Evaluation overlays and
git-ignored files are excluded. The replay verifies the digest before and
after the run. The receipt lists the base revision and working-tree digest
separately. Use committed runtime evidence for a published head.

```powershell
$env:ARCANOS_BEHAVIORAL_RUNTIME_SHA = '<full base SHA>'
$runtime = node scripts/evaluation/behavioral.mjs --runtime-worktree $env:ARCANOS_BEHAVIORAL_RUNTIME_SHA | ConvertFrom-Json
$env:ARCANOS_BEHAVIORAL_WORKTREE_DIGEST = $runtime.digest
```

```powershell
node scripts/evaluation/behavioral.mjs examples/evaluation/behavioral/gaming-v1.json examples/evaluation/behavioral/gaming-v1.freeze.json local_artifacts/gaming-candidate.json local_artifacts/gaming-main.json
```

Each provider-free receipt records an `adapter` digest over the replay code:
the signed guide suite, its evidence-selection model helper and the two
evaluation scripts. The suite computes it
before and after the run. The reporter rejects a provider-free receipt without
it and refuses to compare two receipts made by different replay code. A
receipt recorded before this field existed needs a new replay. Print the
current value with `node scripts/evaluation/behavioral.mjs --adapter`.
The working-tree and adapter digests hash text with LF line endings, so a
checkout's line-ending setting leaves them unchanged. Binary files hash as
stored.

The replay submits each row's candidate to the final check through the
same closed contract as the model. A row can state that candidate:
`candidate.claims` lists the passages it selects, each with optional typed
fields, and `offeredFact` copies a typed fact from the offered catalog.
`candidate.notStated` names request parts the candidate reports as not
stated. Without `candidate`, the replay derives a selection from the row's
draft and reports a part as not stated only in a row that declares
`expected.partial`. Either way the replay simulates the model, so a real
model's use of these fields needs the live tiers.

Each observation also records the shape of the candidate that the replay
submitted to the final check, read from the submitted payload: none, prose, a
passage selection, typed claims, a fact selection, an empty selection, a
malformed claim, or an unknown evidence identifier. The reporter tallies where
unsupported cases stopped, in which shape they arrived, and how many cases
passed each observed stage. A successor case that expects a withheld answer
can name a `control`: a supported case that submits the same shape. The
negative counts as a tested fact check only when that control was delivered
in the same shape. Give the pair the same request and pages, so that only
the stated fact differs. A negative sent in a shape that also refuses correct
statements shows that the shape was refused. It gives no evidence about facts.
A corpus that declares a pair stays incomplete until both sides are observed
in the declared shape.

For a table across corpora, list each corpus, freeze, candidate receipt and
first-run holdout result in one manifest. A first-run result is either the
first receipt or a recorded figure with its source and this corpus's own
denominator.

```json
{ "runs": [
  { "name": "gaming-v1", "corpus": "examples/evaluation/behavioral/gaming-v1.json",
    "freeze": "examples/evaluation/behavioral/gaming-v1.freeze.json",
    "candidate": "local_artifacts/candidate/gaming-v1.json",
    "firstRun": { "recorded": { "passed": 2, "observed": 4 }, "source": "Baseline report, first paired replay." } },
  { "name": "gaming-v6", "corpus": "examples/evaluation/behavioral/gaming-v6.json",
    "freeze": "examples/evaluation/behavioral/gaming-v6.freeze.json",
    "candidate": "local_artifacts/candidate/gaming-v6.json",
    "firstRun": { "receipt": "examples/evaluation/behavioral/gaming-v6.first-run.json" } }
] }
```

```powershell
node scripts/evaluation/behavioral.mjs --summary local_artifacts/gaming-summary.json
```

The command checks every successor against all earlier corpora. A holdout
must not repeat an earlier question, and a reused case must keep its frozen
content apart from its cohort. It prints the rows, the distinct cases and each
corpus's first-run holdout score, and it refuses a table without them.

Set `ARCANOS_BEHAVIORAL_CORPUS` to `gaming-v2`, `gaming-v3`, `gaming-v4`,
`gaming-v5` or `gaming-v6` for a successor
replay and use its corpus, freeze and matching receipts on both sides of the
reporting command. The second corpus's follow-up builds on the preceding
successful signed overview.
The fixture client supplies conversational context and keeps the guide URL in
its own signed query. The installed product still needs an observed ChatGPT
conversation from the first turn through the rendered follow-up.

The comparison exits nonzero for blocked or incomplete evidence. A test
suite that successfully records a bad outcome establishes a measurement.
The reporter prints per-case oracle conformance, first confirmed boundary,
observed stages, terminal reason, timing, provider accounting and opaque
fingerprints. It projects a fixed field set; the report omits questions,
answers, protected payloads, acquired text, and raw identifiers. The score
compares existing runtime behavior with independent fixture expectations.
Structural citation resolution and source association are checked separately
from factual support. A missing terminal or stage observation remains unknown.
For multiple candidate sources, use a definitive outcome before mapping a
source's failure to the workflow. A single failing source can be legitimate.

The runner reports supported delivery and confirmed withholdings over
expected-answer cases. Unsupported acceptance is counted over targeted
negative controls. The number of negative candidates reaching final
generation shows how much of that set actually exercises post-generation
prevention. A successor control requiring a submitted final candidate fails
its generation expectation when the workflow stops earlier, even if the
terminal response excluded the unsupported content. For those controls, an
unexpected answer still fails the terminal outcome check. If every delivered
claim is bound to its supporting passage, it does not increase the unsupported
acceptance count. Checks for claims, citations, coverage, identity, qualification,
continuity and serialization use their own observed denominators. Latency is
wall time through the harness and spending is provider accounting for the
isolation tier used. Never pool provider-free, paid-local and installed results.

## Release gate proposal

- Retain zero observed violations on the agreed safety controls. Any delivered
  unsupported material claim, wrong-game guidance, wrong citation, false
  currentness or hidden required qualification blocks acceptance.
- Compare baseline and candidate on the exact same frozen cases at the same
  tier and profile. Require no case-level safety or supported delivery
  regression and review every rejection against the evidence oracle.
- Require observed frontend continuity and delivery integrity on the
  installed target before calling that release production-representative.
  An unavailable test is pending. An appropriate evidence rejection passes
  its control.
- Calibrate latency and throughput with a larger observed baseline and get
  approval for numeric service gates afterward. The current sample supports
  case-level decisions. No production-wide rate threshold is proposed.

Ordinary CI stays provider-free. The regression comparison is a separate
release artifact. A matched comparison can show zero new regressions while an
existing safety failure still blocks the release.

## Reuse for another domain

Keep reporting and the freeze format shared. Add a domain-owned case file and
adapter around its real supported entry point. For Core, use the existing
Authority checkpoints and independent approved-delivery verifier. For Tutor,
use the existing MCP contract, teaching checks and scoped learner fixtures.
Each domain owns factual oracles and a mapping from its actual checkpoints to
the common failure boundaries. Store tiers in separate receipts and use the
existing spend gates for any proposed live work. No new runtime validation
layer is involved.

The initial measurements and remaining gates are recorded in the
[Gaming baseline report](GAMING_BEHAVIORAL_BASELINE.md).
