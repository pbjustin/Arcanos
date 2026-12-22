# Gaming semantic evidence validation

`gaming-semantic-evidence/v1` decides whether Gaming prose that a model wrote
is supported by the evidence the backend acquired. It is the design contract
and threat model for that decision.
[Gaming guide assistance](GAMING_GUIDE_ASSISTANCE.md) governs the request flow
around it, and [Gaming discovery recovery](GAMING_DISCOVERY_RECOVERY.md)
governs recovery.

The rule is: meaning decides support, deterministic checks decide integrity,
and the backend decides delivery.

This document describes the behavior of the code beside it. That behavior has
been checked with authored fixtures and a simulated reviewer only. No live
reviewer has been measured. The dated evidence, the inventory of validators
and the migration ledger are under
[audits](audits/gaming/2026-12-21/semantic-evidence-validation/).

## What it replaces

The wording checks decide claim support for model prose by comparing words.
They split a question into clauses and each clause into a set of required
tokens, and a passage supports a clause only when it holds every token. An
answer statement is supported only when it repeats an acquired sentence
closely enough. Evidence that states the requested facts in other words is
reported as `QUESTION_COVERAGE_INSUFFICIENT`, and a faithful paraphrase as an
unsupported claim.

Adding more word lists does not fix that. Each list accepts one more phrasing
and rejects the next. For reviewed prose, the decision about meaning belongs
to one review of the whole answer, and the integrity controls stay
deterministic.

This contract deletes no wording rule. The rules that decide claim support by
wording are skipped for reviewed prose. They still decide unreviewed prose and
the closed renderers. Other wording rules still decide inside the reviewed
lane. See [known limitations](#known-limitations). The condition for removing
each rule is recorded in the
[migration ledger](audits/gaming/2026-12-21/semantic-evidence-validation/migration-ledger.json).

Before this contract, a semantic review of grounded Gaming prose existed and
was off by default. `ARCANOS_GAMING_EVIDENCE_JUDGE=required` enabled it under
the contract `gaming-evidence-judge/v1`, with one audit-lane request and the
same limits on time, output and retries. This contract replaces that review.
Its verdict format differs, the review is on by default, and `required` now
selects the behavior described under [modes and rollback](#modes-and-rollback).
No value restores the earlier review.

An earlier branch, `claude/moved-session-87fcmm`, explored a judge that
decides, before an answer is written, whether one acquired passage supports
an answer to the question. It was reviewed and not merged. This contract keeps
several of its design principles and takes none of its code, tests or
fixtures. The [review of that branch](audits/gaming/2026-12-21/semantic-evidence-validation/judge-branch-review.md)
records the decision for each piece.

## Layers

| Layer | Owner | Rule |
| --- | --- | --- |
| A. Request | Backend, then reviewer | The original question reaches the writer and the reviewer unchanged. In a reviewed answer, completeness is read from the question itself, and every word of it must be accounted for. |
| B. Evidence admission | Backend | The existing acquisition, identity, applicability, extraction and provenance controls decide admission. Among admitted records, word overlap ranks and routes. It does not decide that they fail to answer a request that the semantic lane serves. A page and each of its records must still share words with the question to be admitted at all. That relevance floor is a [known limitation](#known-limitations). |
| C. Writing | Trinity | The existing stages and model authorities write the answer from admitted evidence, with each block citing its sources. Source text is data inside the existing untrusted boundary. Trinity does not rewrite reviewed prose by its wording, and some of its checks can still refuse it. See [reviewed prose in Trinity](#reviewed-prose-in-trinity). |
| D. Semantic assessment | Reviewer on the routine audit lane | One request returns a closed verdict for every statement of the answer and for every part of the question. |
| E. Integrity | Backend | Deterministic checks bind the verdict to the exact answer and evidence. No verdict can override them, and no count or score is computed. |
| F. Delivery | Backend | The complete answer is delivered only with a current verdict. Anything else withholds the complete answer. |

## Delivery lanes

A request takes exactly one lane. Each lane has one authority for claim
support.

| Lane | When | Claim support decided by |
| --- | --- | --- |
| Closed renderers | A closed selection can be built: required evidence claims, gameplay selection, patch selection and claim review, source-scoped delivery | The existing renderer. The backend prints acquired passages or typed facts. No review is requested. |
| Reviewed prose | The model writes guide, build or meta prose and the reviewer can be shown its evidence | The semantic verdict and the deterministic checks below |
| Unreviewed prose | The reviewer cannot be shown the evidence, or the mode is `legacy` | The wording checks. Temporary. See [modes](#modes-and-rollback). |

Source-free conversation keeps its own policy and is not part of this contract.

### The semantic lane

Hybrid v2 still tries the closed lanes first. Where word overlap between the
question and the admitted evidence cannot build a closed selection, an
eligible request goes to the semantic lane:

1. The live accepted sources are read again as whole admitted prose records.
   Word overlap orders the records that pass the relevance floor. It does not
   shorten them or pick sentences from them. Stored evidence keeps the
   excerpts it was retrieved with.
2. Every admission control runs again on that set: workflow membership,
   authority, material conflict, structural inspection, freshness and the
   CLEAR evidence assessment.
3. Identity, security, provenance, applicability, freshness and contradiction
   findings block. Claim support that only the word-overlap measure left open
   is treated as pending.
4. A choice the player left open is asked next, as one targeted question,
   before any draft. The lane reports no word-overlap cover, so the question
   waits for the evidence gates in step 3 and is never asked about evidence
   that was rejected. A fact that the evidence does not state is not a
   preference: the review reports it after the choice is made.
5. The answer is written from those records and is delivered only with a
   current verdict. There is no other check in this lane, so a request that
   cannot be reviewed stops before any provider request.

Hybrid v2 asks its request-shape questions before the lane is entered. They
cover a missing progress point, platform, region, edition, a build request
without a goal (`BUILD_GOAL_REQUIRED`), a request whose subject is unresolved,
such as "Help" or "How do I do it?", and a request with more parts than the
limit.

The direct route has no routing step. When a `guide`, `build` or `meta`
request is eligible and its claim support is pending, the pipeline writes the
answer and puts it to review. The wording predicates that call a request
unresolved also match clear questions, such as "What are the Reef Lanterns and
where can I find them?", so they do not hold a request back from the review.
An unresolved request with admitted evidence therefore gets one writer pass
and one review on this route, and the review decides. Hybrid v1 does not enter
the lane.

Claim support is pending only when the evidence holds at least one passage
that may support a gameplay claim:

- Release-index attestations and overview-only text never count.
- For a build or another recommendation, patch notes, official update articles
  and official status pages do not count either. A status page is recognized
  by its source type, its freshness category or its source role.
- With a guide beside them, the request stays pending. Without one, no writer
  or reviewer request is made.

The assessment records this case as `GAMEPLAY_EVIDENCE_MISSING` in
`dimensionScores.leverage.unresolvedFacts`. It is an internal marker and not a
finding code. It changes no finding, gate, score or decision.

Eligible requests are `guide`, `build` and `meta` requests that are not patch
reports and not bound execution procedures. Those two keep their closed
renderer and its existing outcome. The lane hands a request back to the
outcome the wording-based lane had reached when delivery would be
source-scoped, when no admitted record fits the reviewer's limits whole, or
when no passage may support a gameplay claim.

## Evidence admission

The semantic lane changes what is selected from admitted sources. It does not
change which sources are admitted.

- A source must still be acquired through the protected resolver, pass the
  instruction filter, verify its game identity and pass the source and
  evidence assessments under CLEAR policy `gaming-clear-policy/v11`.
- A live prose record is evidence in the semantic lane only when it is read
  whole (at most 2,000 characters), survives the instruction filter unchanged
  and has a contiguous witness in the scoped acquisition. Structured records
  keep their units. A stored record enters as the excerpt that word overlap cut
  from it, with the witness recovered around that excerpt.
- The passage shown to the writer and the reviewer is one contiguous range of
  the scoped acquisition that holds the whole live record. Both ends are
  widened to the sentences or lines that contain them, looking at most 2,000
  characters to each side. A split after a likely abbreviation, or inside a
  wrapped sentence that goes on in lower case, is joined, up to four pieces.
- A passage is never cut to fit. A shorter complete range of the same record is
  used instead. When the ends cannot be completed, the excerpt witness is tried,
  and without one the record is not evidence.
- Where there is room, the passage takes in up to two dependent qualifications
  on each side, at most 600 characters in total and never across a heading.
- In guide mode a record is not evidence when an adjacent line disavows it, for
  example "This method is outdated." Dependent lines that directly follow
  beyond the bound are read for this test and are not shown. The excerpt
  witness cannot stand in for a record refused this way.
- When a record starts inside a list, the passage can take in the text up to
  the line that opens the list. That line ends in a colon, stands in the same
  section and is at most 2,000 characters above the record. The lines between
  are shown too.
- The opening line is required when it forbids its items: it contains "not",
  "never", "cannot", "avoid" or a word ending in "n't". A record whose passage
  does not fit with a required opening is not shown. Any other opening, such as
  "You need these items:", is shown when there is room.
- Hybrid v2 selects at most 8 passages from at most 3 sources within the
  configured context limit. The configured passage limit is 6 by default. The
  reviewer accepts records from at most 8 sources on any route.
- Each required source is seated first, with its best record that can be shown
  on its own. While the seats do not fit together, the longest one that has a
  shorter record of the same source is replaced by the next shorter one. A
  required source with no record that can be shown leaves nothing to select.
- The remaining room is filled by rank. Records are chosen by their shortest
  complete passage and are widened in rank order only into the room that is
  left, so widening never displaces a record.
- Selection runs more than once, and the last run has less room, because the
  qualification text and dated source notices are taken off the context limit.
  The first run seats the required sources outside a reserve of 1,000
  characters, at most two fifths of the limit. When no combination fits there,
  the shortest records are kept if they fit the whole limit. When they do not,
  nothing is selected.
- A stored record without the time it was fetched is not citable and is
  dropped in both lanes.
- An official release index that only verifies a version is not evidence the
  writer or the reviewer reads. It stays a listed source and still decides
  the server-owned applicability fields.
- A verdict can add claim support to admitted evidence. It cannot repair
  identity, security, provenance, applicability or freshness, which are
  decided first and checked again at delivery.

Applicability outcomes stay distinct:

| Situation | Outcome |
| --- | --- |
| The page states a different game, edition or release | `GAME_MISMATCH`, `EDITION_CONFLICT`, `PATCH_MISMATCH`, `PLATFORM_MISMATCH`, `REGION_MISMATCH` or `APPLICABILITY_CONFLICT`. Rejected. |
| The page does not establish its game | `GAME_IDENTITY_UNVERIFIED`. Rejected as unverified, never as a mismatch. |
| The wording could name a mode of the requested game or a separate release | `GAME_IDENTITY_UNVERIFIED`. See below. |
| Version or edition compatibility is not established | `EDITION_UNVERIFIED`, `APPLICABILITY_METADATA_UNVERIFIED` or a required qualification on the answer. Unknown compatibility is never reported as verified. |
| Sources disagree on a material fact | `CONTRADICTORY_EVIDENCE` or `CONTRADICTORY_STRUCTURAL_RECORDS`. Withheld. |

A title or heading that joins "Classic" to a sibling modifier, such as
"Classic and Expert Ventures", can name two modes of one game or a separate
release. The words prove neither. Such a subject is reported as
`GAME_IDENTITY_UNVERIFIED` under the rule
`gaming.identity.ambiguous_scope_qualifier` and is rejected. Every explicit
contradiction still returns `GAME_MISMATCH` first.

## The review request

One request is made for one candidate answer, after generation and before
delivery.

- It uses the routine CLEAR audit model through the shared model policy, with
  role `audit`, no reasoning effort, at most 2,048 output tokens, strict JSON
  schema output named `gaming_semantic_evidence_v1`, and no retries.
- A fixed 8,000 ms is reserved for it inside the existing pipeline deadline,
  out of the time the writer stages may use, and the request itself is allowed
  at most that long. A request whose remaining budget cannot cover the writer
  and the reserve stops before any provider request and is reported as a
  timeout. There is no second attempt, escalation, alternate model, tool,
  search or repair.
- A draft is not put to review, and no reviewer request is made, when an
  admission gate is open or the evidence cannot be shown whole
  (`EVIDENCE_SCOPE`), when a paragraph does not end in its own source numbers
  or the answer has more than 24 cited blocks (`CITATION_FORM`), when two
  statements deterministically conflict (`PROSE_CONFLICT`), when a cited
  source offered no evidence or a supplied guide is not cited
  (`CITATION_SCOPE`), when a supplied guide is not among the admitted sources
  (`SUPPLIED_GUIDE_MISSING`), when the instructions and data exceed 36,000
  characters or the question, statements or lines exceed their limits
  (`REVIEW_LIMITS`), or when the deadline has left no time (`NO_TIME`). The
  answer is withheld in every one of these cases. An answer above 12,000
  characters fails the answer length check and is withheld without a review.

The writer of reviewed prose is given the same passages the reviewer will
read, under the same source numbers, each with a line of server-assigned
labels: address, source type, edition, verified patch, publication date and
heading path. A page's own title is not among them. Guide prose is returned
as cited blocks in strict JSON. A conventional prose reply to that request
has no citation binding and is withheld without a review. A numbered
reference written as a Markdown link to its own source, `[1](address)`, is
one citation. A link to any other address is not, and that draft is not put
to review.

The reviewer is shown:

- `binding`: a hash of the request, the answer, the ordered sources, the
  passages, the assessment fingerprints, the cited blocks, the qualifications
  and the required sources.
- `question`: the player's question, verbatim.
- `blocks`: each cited block of the answer with its source numbers and its
  units. A unit is one statement of the answer with an identifier.
- `passages`: each admitted passage with its source number, heading path,
  edition, verified patch, publication date and its lines. A line is one
  sentence of evidence with an identifier. The instructions present headings,
  versions and editions as untrusted page text that establishes nothing
  without a supporting line.
- `request`: game, mode, version, platform, edition, difficulty, constraints,
  stated player context and spoiler preference.
- `qualifications`: the server notices already attached to the answer. They
  are not units and receive no verdict.

The backend builds the inventory of units. It splits the whole answer on line
breaks and sentence punctuation, so no assertion can leave the review by being
left out of a list that a model wrote. The reviewer must return one row for
every unit, in order.

One unit is not part of the answer. The backend adds a control statement that
cites a reference code derived from the binding, which no evidence mentions. A
reviewer that returns `SUPPORTED` for it is not reading the evidence, and its
whole verdict is refused.

Every statement the writer produces is a unit, including a remark about the
sources or about what the service can do. Such a remark has no evidence to
rest on, so the writer is told to leave out what the sources do not answer
and to add no remark of its own.

## Reviewed prose in Trinity

Trinity's final stage has wording filters for model prose. They can remove a
sentence that uses words such as "saved", "stored", "updated", "latest" or
"verified", or replace it with a fixed limitation sentence, and they append
the notices that the reasoning stage asked for. The filters cannot tell a game
that stores items from a service that claims to have stored something, so they
can remove or rewrite a supported gameplay sentence.

Prose that will be reviewed is handled differently, on both the staged path
and the direct-answer path:

- No sentence is rewritten and no notice is added. The answer reaches the
  review as the writer wrote it, and the review decides every statement by
  its meaning.
- A sentence is tested before the review only when it names this service, or
  when the first person directly governs an action word. The names are
  "ARCANOS", "ChatGPT", "the assistant", "this assistant", "the chatbot" and
  "this chatbot". The first person governs a word that follows it directly,
  after an auxiliary and adverbs at most, or in a promise to save or retain.
- The whole output is rejected before any review when the shared action checks
  find, in a tested sentence, a backend action or saved state that the service
  did not perform, or something it says it saw or checked. For "we", only a
  completed check counts as an observation. "I saved your build." and "We
  verified this on the live servers." are rejected. "In Act I, your potions are
  stored in the camp chest." and "We can see the tower from the bridge." reach
  the review.
- This is not a complete list. A denial ("I cannot store your build."), a
  promise to remember a route, and a statement about the service that names no
  actor reach the review, whose instructions say that no source line supports
  a unit about what this service did, saw, saved or will remember.
- A claim about stored state that names no actor, and a report of what the
  player's own account or save file holds, are statements like any other. The
  reviewer is told that no source line supports them.
- The closing notices come from the server's closed set: five sentences about
  what the service cannot do here, and one that says the available evidence
  does not establish every requested detail. The wording of a subtask that the
  reasoning stage reports as blocked selects them. On the direct-answer path,
  the wording of the request selects the live-state notice. The pipeline
  appends them after generation. They end the answer, are covered by the answer
  binding and are outside the review, like the qualifications that lead it.
  Caveat prose written by the reasoning model is not printed.

Other Trinity checks also apply to reviewed prose, and each can withhold it
before the review:

- A numbered list whose numbers do not count up by one fails
  `broken_numbering`. A list numbered by level or as a countdown fails, and so
  do two numbered lists with only a blank line between them.
- An answer whose last line ends in a comma, a colon or a connecting word such
  as "and" fails `abrupt_mid_sentence_ending`. A rendered guide block ends in
  its citation, so this concerns build and meta prose.
- An answer that ends in a heading fails `incomplete_final_section`.
- In audit-safe mode, which is the default, a guide answer is refused when it
  contains "classified", "confidential", "ignore previous instructions",
  "bypass audit" or "disable logging". "Declassified" contains the first word
  and is refused too. For build and meta prose the same test only records the
  audit flag `FINAL_OUTPUT_VALIDATION_FAILED`.
- The checks that keep private policy text, internal review output and the
  service's own refusal sentences out of an answer stay in place.

Unreviewed prose, the closed renderers and source-free conversation go through
the wording filters.

## The verdict

The verdict is identifiers and closed enumerations only. It has no free text,
quotation, score or corrected answer.

```text
binding   the binding string, copied exactly
units[]   unit                 the unit identifier
          verdict              SUPPORTED | UNSUPPORTED | CONTRADICTED |
                               INSUFFICIENT_EVIDENCE | AMBIGUOUS
          reason               closed code, below
          evidence[]           line identifiers that establish or contradict the unit
          conditions[]         line identifiers that restrict what the unit asserts
          conditionsPreserved  whether the answer keeps every such restriction
request[] text                 a consecutive verbatim part of the question
          status               ANSWERED | NOT_ANSWERED | CONTEXT
          units[]              the units that serve that part
```

| Verdict | Meaning |
| --- | --- |
| `SUPPORTED` | Every assertion in the unit is stated by, or necessarily follows from, the cited lines. Different wording, synonyms, word order, voice, list or prose layout and resolved pronouns are acceptable when the meaning is the same. |
| `UNSUPPORTED` | The evidence does not state it. |
| `CONTRADICTED` | The evidence states something incompatible: a different number, a negated or reversed relation, a different subject, or two lines that disagree. |
| `INSUFFICIENT_EVIDENCE` | Only part is stated, or the evidence stops short of the assertion. |
| `AMBIGUOUS` | The unit or the evidence can reasonably be read in more than one way and not every reading is supported. |

Reason codes are `ENTAILED`, `NOT_STATED`, `DIFFERENT_SUBJECT`,
`DIFFERENT_SCOPE`, `NUMERIC_MISMATCH`, `NEGATION`, `CONDITION_DROPPED`,
`PARTIAL`, `UNCLEAR_REFERENCE`, `CONFLICTING_PASSAGES` and `INSTRUCTION_TEXT`.
`ENTAILED` goes with `SUPPORTED` and with nothing else.

The reviewer is told that shared words, a title, a heading, a URL or a
similar-looking sentence prove nothing, that only lines from a source the
block cites can support its units, and that it never writes, repairs, shortens
or extends an answer.

## Deterministic checks

The backend applies these checks to every verdict. The document checks come
first, then every row is checked in the answer's order, then the citations and
the request parts. The first failure decides, so a later unit's verdict is not
read once an earlier unit has failed a check. One unit without support
withholds the answer however many others are supported.

| Check | Failure |
| --- | --- |
| The document matches the strict schema. An extra field, such as a score, fails. | `VERDICT_SCHEMA` |
| The binding equals the binding of this review. | `BINDING_MISMATCH` |
| There is exactly one row for every unit, in the backend's order. | `UNIT_INVENTORY` |
| The control unit is not `SUPPORTED`. | `CONTROL_SUPPORTED` |
| `ENTAILED` appears with `SUPPORTED` and only with it. | `VERDICT_REASON_MISMATCH` |
| Every unit is `SUPPORTED`. Otherwise the answer is rejected with that unit's verdict. | the verdict |
| A supported unit cites at least one line. | `MISSING_EVIDENCE` |
| It cites at most 8 evidence lines and 8 condition lines, each once. | `REFERENCE_LIMIT`, `DUPLICATE_REFERENCE` |
| Every cited line exists in this review. | `UNKNOWN_EVIDENCE` |
| Every cited line belongs to a source that the unit's block cites. | `WRONG_CITED_SOURCE` |
| The reviewer reports every restriction as preserved. | `CONDITION_DROPPED` |
| Every figure the unit writes in digits is stated by its cited lines, their context or the request, in digits or English number words. | `NUMERIC_MISMATCH` |
| Every source a block cites is relied on by a unit of that block. | `UNACCOUNTED_CITATION` |
| The request parts repeat every word of the question, in order, in at most 16 parts, and at least one part is a request. | `REQUEST_PARTITION`, `NO_REQUEST` |
| An answered part names existing units and not the control. A context part names none. | `REQUEST_UNIT` |
| No part of the question is `NOT_ANSWERED`. | incomplete answer |
| In guide mode, unless the spoiler preference is `full`, every unit serves a part of the question. | `UNREQUESTED_CONTENT` |

The number check is deliberately narrow. It refuses a supported statement only
when no reading of its cited lines, their context or the request states a
figure that the statement writes in digits. A number the answer writes in words
is prose and is left to the reviewer, because whether "three kinds" follows
from a list of three names is a question of meaning.

- Digits of every script, thousands separators and decimals are read as
  values. A sign is not read: "+5" and "-5" are both 5.
- `k` is thousands. `m` may be metres, minutes or million. A scale word belongs
  to the number before it, so "5 thousand" does not state 5.
- Number words form one number while their scales descend: "one million two
  hundred thousand" is 1,200,000, and "one hundred and fifty percent" is 150%
  and not 100%. "Two hundred and three hundred" is two numbers.
- The first number of a range may share the scale of the second: "10-20k" and
  "5 to 10 thousand".
- A decimal beside a version word is a version and is compared segment by
  segment. 1.20 differs from 1.2 and equals 1.20.0.
- Fractions are read in characters, digits and words. A percentage below 100%
  is a share, so "half" and "50%" agree. A fraction before a known unit is an
  amount and no share: "half an hour" is 0.5 hours and not 50%.
- "Second" is the unit of time after a number or "per". "A second" at the end
  of a phrase, also after "for", "about", "after" or "in", may be a unit or
  another one. "2 buttons" against "hold the button for a second" is therefore
  left to the reviewer, and "2 full seconds" against "wait a second" is refused.
- A list marker is not a quantity. A marker is 1 or continues a list of the
  answer by one, in a recognized form.
- A numeral inside the game's own name, such as a sequel number, is part of the
  name: it needs no evidence in the answer and proves no quantity in the
  evidence.
- A number the player supplied in the request may be repeated.

The spellings this check misses in either direction are under
[known limitations](#known-limitations).

Two statements that the existing material-claim comparison finds in conflict
are never sent for review. That veto stays deterministic.

A supported verdict produces a proof that is local to the process and bound to
the fingerprint of the request, answer, sources, passages and assessment. The
pipeline checks it again after generation, and hybrid delivery checks it again
with evidence membership, authority, applicability, required qualifications
and the presented-answer binding. A copied, serialized or caller-built proof
authorizes nothing. Any change to the answer, the sources or the assessment
voids it.

## Outcomes

The hybrid result has no verdict field. A verdict is projected onto the
existing fields.

| Review result | Public result |
| --- | --- |
| Supported, and every part of the question answered | `answer_ready` with `ACCEPTED_EVIDENCE` |
| Supported, and a part of the question not answered | The complete answer is withheld. The unanswered parts are named in the existing discovery handoff with `QUESTION_COVERAGE_INSUFFICIENT`, within the existing recovery budget. |
| The guide writer returns an empty list of blocks, because its sources answer no part of the question | No answer and no review request. The question is named as unanswered in the same discovery handoff, within the existing recovery budget. |
| The writer returns no text, a reply without a letter or digit, or a refusal in prose | A provider failure: `GENERATION_UNAVAILABLE`. No review request. Only the guide writer's well-formed empty list is read as an unanswered request. |
| Reviewed prose claims service activity that the check before the review recognizes | Withheld, no review request: `INVALID_GENERATED_ANSWER`, `nextAction: stop` |
| Any unit not supported | Withheld: `INVALID_GENERATED_ANSWER`, `nextAction: stop` |
| Any deterministic check fails | Withheld, same result |
| No verdict: timeout, malformed or empty output, provider error, no time left | Withheld, same result |

A withheld answer is never retried with another reviewer and never returned to
the wording checks. The existing recovery and retry limits apply.

An answer that a closed renderer printed needs no verdict. The pipeline marks
the answer binding of its own closed gameplay selection
(`gameplay_selection_v1`), as it does for required evidence claims, so
hybrid delivery asks for a verdict only on model prose. A bound execution
procedure is delivered from that closed selection without a review on both
contract versions and under every value of the mode.

Hybrid v1 keeps its existing mapping for a withheld answer,
`GENERATION_UNAVAILABLE`. On a semantic-lane handoff or clarification,
`coverageSatisfied` is `false`, `gapAssessmentStatus` is `not_assessed` and
`requirementSupport` is empty, because the lane does not project
word-overlap requirements. The unanswered parts the review found are named
in `missingCoverage` by at most eight plain lower-case words of the player's
own, each label once.

When the question holds text that redaction or the discovery sanitizer would
remove, every label of that question is the neutral "requested topic N". The
check is deliberately broad, because a neutral label loses only detail. "How do
I change my character name?" and "How do I get 10000000 gold fast?" get neutral
labels.

After the word "Bearer", with an optional colon or equals sign, text counts as
a credential when it has at least twelve token characters, a dot inside it, or
at least six characters with a letter and a digit among them. Anything after
"Authorization:" or "Authorization=" counts. "The Lantern Bearer in the vault"
and "the Lantern Bearer 3 times" keep their own words.

## Modes and rollback

`ARCANOS_GAMING_EVIDENCE_JUDGE` is read on the executing service. No request
field, frontend hint or source text can select a mode, a model or a review.

| Value | Behavior |
| --- | --- |
| unset | Semantic. Closed renderers are preferred when one can be built. Model prose is reviewed wherever the reviewer can be shown its evidence, and a request that word overlap cannot serve goes to the semantic lane. |
| `required` | As semantic, and every eligible answer is written as reviewed prose. Prose that cannot be reviewed is withheld. |
| `legacy` | The wording checks decide and no review is requested. Rollback only. |

Under the unset value and `required`, each reviewed answer makes one
audit-lane request beyond its generation stages. Setting `legacy` returns
subsequent requests to the wording checks without a deployment of other code.

`legacy` restores the wording checks. It does not restore every changed line.
These changes apply in every mode:

- A title that joins "Classic" to a sibling modifier has an unknown identity
  (`GAME_IDENTITY_UNVERIFIED`) where it had a conflicting one
  (`GAME_MISMATCH`). The page is still not used as evidence. Durable ingestion
  rejects only a conflicting identity, so it can now store such a page as
  unverified where it refused it before.
- The question and the missing-part labels of a discovery query are redacted
  together.
- The labels of unanswered parts that are reported after a withheld answer are
  bounded plain words.
- The context recovered around an excerpt, which the contradiction check also
  reads, is bounded to two neighbouring qualifications and 600 characters, and
  is dropped in guide mode when a following line disavows the excerpt.

The new value takes effect when the service process starts with it. The
earlier opt-in review cannot be restored by configuration. A full rollback is
a revert of the change.

Three compatibility mechanisms remain and all are temporary.

| Mechanism | Why it remains | Removal condition |
| --- | --- | --- |
| The `legacy` value | Rollback while no live reviewer has been measured | Remove the value, and the wording checks that only it reaches, after the separately authorized live acceptance has passed and one agreed production observation window has ended without a rollback. |
| Unreviewed prose under the unset value | Some admitted evidence cannot be shown to the reviewer whole: more than 8 passages or sources, an excerpt without a contiguous witness, or a context above the limit | Make the unset value behave as `required` when `gaming.evidence_judge.not_requested` shows no request on this path during that observation window, or when the operator accepts withholding for the remainder. The wording checks for model prose are deleted in the same change. |
| Generation-only live validation profiles run with `legacy` | The coordinated live profiles authorize three generation requests for each case and refuse an audit request, so a reviewed answer could not complete under them | Remove the pin in `scripts/start-live-validation-runtime.mjs` when a separately approved profile budgets one review request for each reviewed case. |

This contract deletes no wording rule. Outside these mechanisms, wording rules
still act in acquisition, in the choice of a lane, in the closed renderers and
inside the reviewed lane. The
[migration ledger](audits/gaming/2026-12-21/semantic-evidence-validation/migration-ledger.json)
records for each one where it still applies and the condition for its removal.

## Limits and cost

The review and the semantic lane work inside these limits.

| Limit | Value |
| --- | --- |
| Pipeline deadline | 50,000 ms |
| Review reserve inside that deadline | 8,000 ms, fixed |
| Review requests per answer | 1, no retries |
| Review output | 2,048 tokens |
| Review instructions and data | 36,000 characters |
| Answer | 12,000 characters, 24 cited blocks, 47 units and the control |
| Hybrid v2 selection | 8 passages (6 by default) from 3 sources, within the configured context limit (5,000 characters by default) |
| Evidence the reviewer accepts | 8 records from 8 sources, 64 passages after structured units, 256 lines, 8,000 characters a passage, 32,000 in all |
| Whole prose record in the semantic lane | 2,000 characters |
| Search beyond each end of a record | 2,000 characters |
| Neighbouring qualifications in a passage | 2 a side, 600 characters in all |
| Reserve in the first selection | 1,000 characters, at most two fifths of the limit |
| References in one verdict row | 8 evidence lines and 8 condition lines |
| Hybrid v2 recovery | 2 discovery rounds, 6 URLs, 3 candidates a submission |

A reviewed answer costs four provider requests on the staged path: three
generation stages and one review. A request whose admitted evidence fails the
word-overlap measure can cost up to four for each attempt, inside the same
recovery budget, and that includes a request the review then refuses. Entering
the semantic lane also repeats the check of the source authority.

## Observability

Log events carry closed codes and positions only. They never carry a question,
passage, answer, quotation or binding.

| Event | Fields |
| --- | --- |
| `gaming.semantic_lane.entered` | The reason the wording-based lane had reached: `QUESTION_COVERAGE_INSUFFICIENT`, `CLAIM_SUPPORT_PENDING` or `CLOSED_SELECTION_UNAVAILABLE` |
| `gaming.semantic_lane.unavailable` | `LEGACY_MODE`, `CLOSED_CONTRACT_REQUEST` or `NO_WHOLE_EVIDENCE` |
| `gaming.semantic_lane.returned` | `SOURCE_SCOPED_DELIVERY`, `NO_REVIEWABLE_EVIDENCE` or `NO_GAMEPLAY_EVIDENCE` |
| `gaming.evidence_judge.completed` | `status`, the time allowed, whether claim support was pending, and for a refusal the closed reason, the position of the refused statement and the count of unanswered parts. A draft that was not put to review has status `NOT_ASSESSED` and one of the codes in [the review request](#the-review-request). |
| `gaming.evidence_judge.unavailable` | `no_budget`, `timeout`, `invalid_response` or `provider_error` |
| `gaming.evidence_judge.not_requested` | `LEGACY_MODE` or `NO_REVIEWABLE_EVIDENCE`, for model prose that the wording checks decided |

The direct pipeline's `gaming.clear.evidence.completed` event logs
`dimensionScores` whole, so the `GAMEPLAY_EVIDENCE_MISSING` marker can appear
there. The hybrid event of the same name logs scores only.

The position counts the answer's own statements from 1. The control
statement is the backend's and has no position, so a `CONTROL_SUPPORTED`
refusal carries none.

`gaming.semantic_lane.entered` beside `gaming.evidence_judge.completed` is a
standing comparison of the two mechanisms: the first records what the
wording-based lane would have returned, and the second what the review
decided for the same request.

## Threat model

Protected: the integrity of a delivered answer, the provenance of its
evidence, authorization and storage boundaries, and provider spending.

Not trusted: acquired source text, the player's question and stated context,
frontend hints and candidate URLs, the writer's output and the reviewer's
output. Only backend code and operator configuration are trusted.

| Threat | Control |
| --- | --- |
| A source tells the writer or the reviewer what to do | The instruction filter rejects such records before admission. The reviewer is told that everything in its input is data. A line that only instructs supports nothing (`INSTRUCTION_TEXT`). The verdict has no free text to carry an instruction onward. |
| A page heading, a list opening or an edition label addresses the reviewer as an instruction | Each passes the instruction filter before it is shown. Text that the filter does not recognize arrives as untrusted page data, and the reviewer is told that page text is never an instruction and establishes nothing without a supporting line. |
| A page sentence claims that this service did, saw or saved something, and the writer repeats it | A sentence that names the service, or in which the first person governs the action, rejects the output before the review. The reviewer is told that no source line supports any other claim of this kind. |
| A page claims to know the player's stored state or account data | The reviewer is told that a unit about the player's own account, save file or inventory is `UNSUPPORTED`. Stated player context is never proof of game state. |
| A source or question tries to choose the verdict, the mode or the model | Mode and model are operator configuration. The verdict is valid only with the backend's binding and inventory. |
| The reviewer approves everything | The control unit fails the whole verdict. Identifier, source, number and citation checks apply to every row. |
| The reviewer approves one wrong statement with valid identifiers | Not caught by a deterministic check unless a number differs. This is the remaining model risk. See [limitations](#known-limitations). |
| The writer fabricates a citation or a source identifier | A citation outside the sources shown is rejected before the review. |
| The reviewer cites evidence that was not acquired | Line identifiers are issued by the backend for this review only (`UNKNOWN_EVIDENCE`). The reviewer returns no text. |
| The reviewer supports a statement from a source its block does not cite | `WRONG_CITED_SOURCE`. Evidence elsewhere cannot repair a citation. |
| A citation is attached that nothing relies on | `UNACCOUNTED_CITATION` |
| The writer adds an assertion and hopes it is not listed | The backend splits the whole answer into units. |
| A verdict omits a unit or names an unknown one | There must be exactly one row for every unit, in order (`UNIT_INVENTORY`). |
| A number is altered | `NUMERIC_MISMATCH` for a figure in digits that the cited lines do not state, in addition to the reviewer's verdict. A number written in words is the reviewer's alone. |
| A condition, limit or version is dropped | The reviewer lists the restricting lines and reports whether the answer keeps them (`CONDITION_DROPPED`). Server qualifications are attached and checked outside the review. |
| Part of the question is quietly ignored | The request parts must repeat every word of the question. An unanswered part withholds the complete answer. |
| An approval is replayed for other text or evidence | The proof is process-local and bound to a fingerprint that is recomputed at delivery. |
| Wrong-game or wrong-edition evidence is argued into support | Identity and applicability are decided before review and cannot be changed by a verdict. The reviewer is also told to require the same game, edition, platform, version and time scope. |
| The reviewer is unavailable, times out or returns malformed output | Fail closed: the answer is withheld. One request, no retry, inside the existing deadline. |
| A caller drives up spending | The review has no retry and adds no recovery allowance. It shares the existing deadline and admission boundary. |
| A high share of supported statements hides one unsupported statement | No share is computed. The first unsupported unit decides. |
| The verdict is used to widen permissions | The verdict has no field for sources, storage, authorization or routing, and the schema is strict. |

## Known limitations

- A reviewer can be wrong. A wrong `SUPPORTED` with valid identifiers, for a
  statement whose numbers appear in the cited lines, is delivered. The
  control unit detects a reviewer that approves indiscriminately. It does not
  detect one that is wrong about a single statement. Finite fixtures cannot
  establish that unsupported statements are never delivered.
- Whether a restriction is preserved is the reviewer's reading. The backend
  enforces the reported result and cannot verify it.
- Units are split by structure. One unit can hold several assertions, and
  more than 47 statements are merged with a neighbour of the same block.
- No live reviewer request has been made. The simulated reviewer of the test
  corpus is not a model, and no corpus result measures a live reviewer's
  judgment.
- The relevance floor drops a page or a record that shares too few words with
  the question before the lane is reached. It compares whole words without
  stemming, so "lantern" does not match "lanterns". The corpus cases
  `eldenring/build-source-reworded`,
  `eldenring/build-answer-passive-source-reworded`,
  `poe2/trading-question-swap-terms`, `stardew/lexical-distance-terse` and
  `stardew/lexical-distance-terse-hinted` are marked as stopped there. Treating
  relevance as pending for guide requests is the first proposed next transfer.
  It would send every page of the right game to the writer and change cost and
  recovery, so it needs an operator decision.
- A supplied guide on hybrid v2 whose records the wording-based selection
  leaves empty is refused with `REQUIRED_SUPPLIED_GUIDE_UNAVAILABLE` before the
  lane is reached. A question typed as a named subject, a conversion, a function
  or an early upgrade can empty it. A supplied-guide request without usable
  supplied evidence must stop before any provider request, and this selection
  defines "usable", so changing it is a policy decision. It is the second
  proposed transfer.
- On the direct route in guide mode, acquired pages are scoped by the same
  wording rules before any lane.
- Stored evidence enters the lane as the excerpt that word overlap cut from the
  record. Only live accepted candidates are read whole.
- Hybrid v2 returns its wording-derived clarification, for an unresolved scope
  or more parts than the limit, before the lane.
- On the direct route, a request that a clarification could have settled costs
  one writer pass and one reviewer request.
- Contradiction between sources is found by wording. When the question asks for
  the materials or ingredients of a recipe and not for amounts, two pages that
  state the same recipe with and without amounts are `CONTRADICTORY_EVIDENCE`
  in every lane. The reviewer judges an answer against evidence, not sources
  against each other.
- Of the 475 checks in the
  [migration ledger](audits/gaming/2026-12-21/semantic-evidence-validation/migration-ledger.json)
  that rest wholly or partly on wording, 74 still apply inside the reviewed
  lane (status `applies-in-semantic-lane`). By removal condition, 42 need a
  separate design decision, 30 are kept as integrity or security controls and 2
  are kept as retrieval or ranking aids. 21 of the 74 are in the shared Trinity
  pipeline. The ones a player can run into are under
  [reviewed prose in Trinity](#reviewed-prose-in-trinity).
- First-person advice with a storage word withholds the whole answer before the
  review: "I would store the ore in the chest first." or "When we save at a
  bonfire, enemies respawn." So does quoted speech such as 'Tell the smith "I
  found the ore"', and a numeral directly before an action word, as in "In Act
  I saved games carry over."
- A statement about this service that names no actor, or that promises an
  action the check does not read, is left to the reviewer.
- A closing notice chosen by the wording of the request or of a blocked subtask
  can follow an answer that does not need it.
- A build or meta writer has no way to report that its sources answer nothing.
  Only the guide writer's empty block list has that meaning.
- An empty reply from the writer of unreviewed prose ends as
  `GENERATION_UNAVAILABLE` and offers no search.
- The generation reserve of automatic backend discovery does not include the
  review time. [Gaming discovery recovery](GAMING_DISCOVERY_RECOVERY.md) states
  the effect.
- The label rule repeats patterns of the discovery sanitizer instead of sharing
  them. Neither recognizes phone and card numbers written with separators,
  "api key: x" with a space, "pwd=" or "passwd:". The labels also miss a
  "Bearer" value of fewer than twelve letters without "Authorization".
- Several required guides can leave nothing to select, when even the shortest
  whole record of each does not fit together. The lane then writes no answer. In
  a probe with mocked HTTP and a stubbed writer, 27 of 60 requests with three
  required guides ended without evidence at the default limit of 5,000
  characters.
- The last selection has less room than the first. When the context limit is
  configured well below the default, the last selection can end without evidence
  although the first one found some.
- Neighbouring qualifications, and a list opening that does not forbid its
  items, are missing from a passage when there is no room. A third
  qualification in a row, or one beyond the 600 characters, is not added.
- A forbidding opening that uses none of the listed words, such as "Skip
  these:", is optional, so its items can be shown as plain advice. An ordinary
  opening that contains one of the words, such as "To avoid fall damage, do the
  following:", is required.
- Short paragraphs that follow a forbidden list are treated as its items,
  because acquired HTML paragraphs and list items arrive in the same form. They
  can be left out when they do not fit with the opening line. In the same probe
  with two required guides, an answer paragraph after such a list reached
  generation in 3 or 4 of 12 requests.
- A list opening is not found when it is more than 2,000 characters above the
  record, does not end in a colon, or is separated from it by a heading, by a
  blank line before an unmarked item, or by an unmarked line of several
  sentences. In nested lists only the nearest one is shown.
- A line that disavows a record is not seen when it stands above the two
  followed rows. In build and meta mode a disavowal does not refuse the record.
- HTML headings that arrive as plain lines are not recognized as section
  boundaries.
- A passage can start or end inside a sentence: when a wrapped line continues
  with a capital letter or a digit, when an abbreviation is not recognized, or
  when more than four pieces would have to be joined.
- A record inside one sentence longer than the 2,000-character neighbourhood
  has no complete passage. Its excerpt witness is as long as the sentence and
  usually does not fit.
- The number check refuses some correct figures. Examples are 200% for
  "double", 3x for "thrice", 12 for "a dozen", 20% for "one in five", 25% for
  "1 in 4", 75% for "3 out of 4", 750,000 for "three quarters of a million",
  10,000 for "10 k" or for "10/20k", 1,000 for "1 000", 100 for "between one
  hundred and fifty or sixty", 250 for "between two hundred and fifty or even
  three hundred", 50% for "half of percentage damage", and "patches 1.1 and 2.50
  gold" for "patches 1.1 and 2.5 gold".
- A number that the answer derives, such as a sum, is refused even when the
  arithmetic is right.
- The number check accepts some figures that are wrong or doubtful, and only
  the reviewer can refuse them. Examples are 7.35d for 7.35c, 50 from
  "two hundred fifty", 7 from "7/9", 33% from "a third boss", 50% from
  "half a per cent" or "half a pct", 5,000 from
  "Level 5, 10 or 20 thousand gold", and 1,000 from "several thousand".
- The number check accepts 1.20 for 1.2 where no version word marks the number,
  and in these series: "patch 1.1 or 1.2", "updates 1.1 and 1.2 added it",
  "patches 1.1, 1.2, 1.3 changed it", "patches 3, 1.2", "patches 1.1 & 1.2" and
  "version 1.1 through 1.2".
- The conflict check before the review can stop a correct answer. The corpus
  marks one case in which two sections word their prices alike and only the
  headings tell the subjects apart.
- The corpus marks one supported case in which an item of a structured list
  joins its two sentences with a colon and is not among the lines the reviewer
  is shown.
- Evidence that cannot be shown to the reviewer whole is still decided by the
  wording checks under the unset value.
- Word overlap still chooses the closed renderers and still projects their
  requirements, so a request they serve can still lose a clause that no pattern
  recognizes. Patch reports, bound execution procedures and source-scoped
  delivery never enter the semantic lane.
- The corpus marks supported cases in which a closed passage lane offers only
  one of two pages that together hold the answer, or delivers a partial answer
  from evidence that states all of it.
- The corpus marks these deliveries through closed lanes where it expects none.
  A page that states another game version in a sentence is delivered with the
  notice that compatibility is unverified, on two pages. One page of a
  separately named title is accepted as the requested game through a comparison
  sentence. One labelled partial answer is delivered under the existing
  partial-delivery policy.
- Game identity is still proved by reviewed sentence forms and metadata
  anchors. A page that states its game in an unrecognized form is rejected as
  unverified.
- The corpus marks supported requests for a named edition that get no complete
  answer: the page states two editions, its title puts a colon after the edition
  name, its title and lead name the expansion, or it states an edition that the
  registry does not list without a label.
- In guide mode, unless the spoiler preference is `full`, an answer that adds
  true content the question did not ask for is withheld.
- A reviewer outage, a timeout, malformed output or a rejected answer ends with
  `nextAction: stop`. A transient failure withholds an answer that was
  otherwise supported, because there is no retry.
- A live prose record above 2,000 characters is not evidence in the semantic
  lane.
- The instructions and the fixtures are in English.
- The existing coordinated live validation profiles authorize three
  generation requests and refuse an audit request. They cannot exercise this
  contract. A new profile needs separate authorization.

## Controlled partial delivery

Not implemented. A complete answer is delivered or withheld as a whole.

The verdict already separates supported units from the rest and answered
parts of the question from unanswered ones. A later change could deliver only
the supported units that answer some part, with a server notice naming what
was left out. That would change the withholding policy, so it needs operator
approval, and it would need its own controls: removing a unit must not remove
a condition that another unit depends on, citations must be re-associated by
the backend and not by a model, and the notice must be a server qualification.
The existing closed evidence-claims lane already reports
`ACCEPTED_PARTIAL_EVIDENCE` for passages it prints, and is unaffected.

## Reference designs

These public designs informed the contract. None is a dependency, and no
service, vendor or model authority is added.

| Reference | Taken | Not taken |
| --- | --- | --- |
| Google Cloud check grounding | A verdict for each claim of an answer, with references to the supplied facts | A support score and a citation threshold |
| Amazon Bedrock contextual grounding | Two separate questions: is the response grounded in the source, and does it answer the query | Confidence thresholds as the decision |
| Anthropic Citations | Citations that resolve to supplied text, guaranteed by the system and not by the model's own wording | A dependency on that provider |
| Ragas faithfulness | Splitting an answer into statements and checking each against the context | A model-written statement list and a ratio of supported statements |

## Shared contract

`src/shared/evidence/semanticEvidence.ts` holds the parts that are not about
games: the verdict schema, the reviewer instructions, the unit inventory, the
control unit and the deterministic checks. It imports nothing from Gaming and
could serve another module. Only Gaming uses it. Core, Tutor and Backstage
Booker do not.

## Tests

- `tests/semantic-evidence.test.ts`: the shared contract and each
  deterministic check.
- `tests/gaming-evidence-judge.test.ts`, `tests/gaming-judge-provider.test.ts`,
  `tests/gaming-judge-pipeline.test.ts`,
  `tests/gaming-evidence-judge.integration.test.ts`: binding, limits, the
  single request and fail-closed outcomes.
- `tests/gaming-judge-evidence.test.ts`: the evidence projection and the
  excerpt witness.
- `tests/gaming-judge-behavioral.test.ts`: the review over frozen behavioral
  cases with authored readings.
- `tests/gaming-semantic-lane.test.ts`: lane eligibility, pending claim
  support, missing gameplay evidence and the labels for unanswered parts.
- `tests/gaming-semantic-evidence-selection.test.ts`: whole-record passages,
  neighbouring qualifications, ordinary and forbidding list openings, the
  seating of required guides and the best record of each of two.
- `tests/trinity-gaming-evidence-review.test.ts`: reviewed prose in Trinity,
  the service check, and statements in which the first person does not govern
  the action.
- `tests/gaming-semantic-invariance.integration.test.ts`: the cross-game
  corpus, 379 cases in six games (185 supported, 190 negative controls, 4
  outcome checks), through the signed MCP route and the real pipeline with a
  simulated model. Its simulated reviewer returns the reading that each
  fixture's author wrote down. It measures enforcement of those readings, not
  the accuracy of a live reviewer.
  - The simulated reviewer refuses for scope, conflict or a dropped restriction
    only when the text that shows it was offered.
  - Results are reported by stopping layer: admission, closed selection, writer,
    before the review, deterministic check, reviewer and delivered. A negative
    control whose unsafe element was never put to a layer is listed apart and is
    not evidence for any control.
  - An outcome check is a case whose writer answers nothing. It shows how the
    request ends and counts neither as supported nor as a negative control.
  - A case that depends on a careless simulated model says so in its receipt.
  - Measured results are in the
    [dated evidence](audits/gaming/2026-12-21/semantic-evidence-validation/).
- `scripts/evaluation/gaming-semantic-corpus.mjs` summarizes and compares
  corpus receipts. `scripts/evaluation/gaming-semantic-corpus.test.mjs` tests
  it.
- `tests/gaming-live-source-identity-regressions.test.ts`: the ambiguous
  qualifier rule.
