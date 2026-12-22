# Gaming semantic evidence validation

`gaming-semantic-evidence/v2` decides whether a Gaming answer that rests on
acquired evidence may be delivered. This page is its design contract and
threat model.
[Gaming guide assistance](GAMING_GUIDE_ASSISTANCE.md) governs the request flow
around it, and [Gaming discovery recovery](GAMING_DISCOVERY_RECOVERY.md)
governs recovery.

The rule is: models read meaning, the backend checks integrity, and the
backend decides delivery. No single model reply is enough for an answer, and
a failed reply never leads to a weaker check.

The behavior described here has been tested with authored fixtures and
simulated models. No live model has been measured. The plan for that needs
separate approval and is described under [live validation](LIVE_VALIDATION.md).
Dated evidence, the inventory of validators and the migration ledger are under
[audits](audits/gaming/2026-12-21/semantic-evidence-validation/).

## In short

For a `guide`, `build` or `meta` question that rests on acquired pages, the
backend

1. selects whole passages from the sources that pass admission,
2. asks an audit model to read them for the question, before an answer exists,
3. stops when they do not state what is asked, are about something else or
   contradict each other,
4. lets Trinity write the answer from the sources that apply,
5. sends two more audit requests side by side: one reviews every statement of
   the answer, the other judges the denial of every statement,
6. compares the three replies with each other, with the evidence and with the
   answer, and
7. delivers the whole answer or withholds it.

## Why wording does not decide

The earlier checks decided support by comparing words. A passage supported a
part of the question only when it held every required token, and a statement of
the answer was supported only when it repeated an acquired sentence closely
enough. A page that states the requested facts in other words was reported as
`QUESTION_COVERAGE_INSUFFICIENT`, and a faithful paraphrase as an unsupported
claim. Each further word list accepts one more phrasing and rejects the next.

In the default mode no comparison of wording decides

- whether admitted evidence answers the question,
- whether a statement of the answer is supported,
- whether an answer is complete, or
- whether a page is about the requested game, once its title names that game
  and nothing contradicts it.

Word overlap still orders evidence and searches. Rules that read wording still
protect security, storage, freshness and explicit contradictions. The
[migration ledger](audits/gaming/2026-12-21/semantic-evidence-validation/migration-ledger.json)
lists every such rule with its responsibility, where it still acts and what
would remove it.

## The three checks

| | Evidence reading | Answer review | Counter-review |
| --- | --- | --- | --- |
| Format | `gaming_semantic_reading_v1` | `gaming_semantic_evidence_v2` | `gaming_semantic_counter_v1` |
| Sent | Before any writer request | After the answer is written | Beside the answer review |
| Judges | The question against the evidence | Every statement against the evidence | The denial of every statement against the evidence |
| Is not shown | Any answer | Where the reading found the answer | The replies of the other two, or what the reading found |
| Output limit | 2,048 tokens | 4,096 tokens | 2,048 tokens |
| Time limit | 8,000 ms | 8,000 ms, shared with the counter-review | 8,000 ms, shared with the review |

Each is one stateless request to the routine CLEAR audit model through the
shared model policy: role `audit`, no reasoning effort, strict JSON schema
output, no tool, no search and no retry. All of them run inside the existing
pipeline deadline and never extend it. Everything a model reads is presented
as untrusted data.

The three are separate requests and see different things, so a mistake has to
occur in the same place more than once before an unsupported statement passes.
They use the same model, so their mistakes can still coincide. How often that
happens has to be measured. See [what still rests on the models](#what-still-rests-on-the-models).

### Evidence reading

The backend numbers the evidence lines (`e1`, `e2`, ...) and splits the
question into segments. For each source it also shows up to seven lines from
the page that say what it is about: its title, its first heading, its opening
and sentences that name a version. When the publisher's release index proved
the current version and the evidence applies to it, all three requests carry
that version as `currentVersion`, so that "the latest patch" has a meaning.

```text
binding      copied exactly
sources[]    source, lines[], scope    APPLIES | OTHER_SUBJECT | OTHER_VERSION | NOT_STATED
requests[]   segment, asks, lines[], limits[], status    STATED | NOT_STATED | CONTEXT
conflicts[]  lines[]                   lines that cannot all be true
```

`asks` repeats words of the question. `lines` state the requested fact and
`limits` restrict it: a condition, exception, time, place, version or mode
without which it would mislead.

| Result | What follows |
| --- | --- |
| Every request is `STATED` by a source that applies | The writer is asked. Sources that do not apply are shown to nobody after this point and cannot be cited. |
| A request is not stated | No answer is written. The unanswered parts are named in the existing discovery handoff (`QUESTION_COVERAGE_INSUFFICIENT`). |
| No source is about the request | The same handoff, with `evidenceSelected: false`. |
| Lines conflict about something the question asks | `CONTRADICTORY_EVIDENCE`. No answer is written. |
| A guide the player supplied does not apply or states nothing that is asked | No answer is written from other sources in its place. |
| No reply, a late reply or a malformed one | No answer is written. The request ends as a provider failure. |

The backend refuses a reading (`INVALID_READING`) when

- the schema, the binding, or the list of sources or segments does not match,
- a line identifier does not exist or belongs to another source,
- `asks` is not a sequence of words of its segment,
- a segment that ends in a question mark is only called `CONTEXT`, a `CONTEXT`
  row carries lines, or nothing at all is called a request, or
- the control question is `STATED`. The backend adds one question about
  something that exists nowhere. Its name is derived from the binding and
  occurs in no text shown.

### Answer review

The backend, not a model, makes the list of statements. It splits the whole
answer on line breaks and sentence punctuation into units (`u1`, `u2`, ...),
so no assertion can escape by being left off a list. One control statement
about something that exists nowhere is added among them.

```text
binding     copied exactly
units[]     unit, lines[], words,
            subject   SAME | OTHER | UNCLEAR
            relation  SAME | OPPOSITE | OTHER | NOT_STATED
            amount    NONE | SAME | OTHER | NOT_STATED
            scope     SAME | WIDER | OTHER | UNCLEAR
            limits    NONE | KEPT | LOST
            verdict   SUPPORTED | UNSUPPORTED | CONTRADICTED | INSUFFICIENT_EVIDENCE | AMBIGUOUS
requests[]  request, units[], status   ANSWERED | NOT_ANSWERED
rest[]      part, asks                 NOTHING | SOMETHING
```

The reviewer names its lines and quotes the words that carry the fact before
it compares, and it compares before it gives a verdict. It is told what the
question asks and which lines restrict the answer. It is not told where the
reading found the answer.

Every word of the question is accounted for. The backend lists the words that
no request repeats, part by part, and the reviewer has to say for each part
whether it asks for something. A request that the reading passed over is
therefore put before a second model and cannot be left out in silence.

### Counter-review

A model that is asked whether a fluent statement is supported tends to agree.
The counter-review therefore receives every statement as its denial, "It is
not true that: ...", and the same tendency points the other way.

```text
binding    copied exactly
claims[]   claim, lines[], words, verdict   SUPPORTED | CONTRADICTED | NOT_STATED
```

The answer passes only when the evidence contradicts every denial. A reversed
fact, a wrong number or a dropped condition makes a denial true. An invented
detail leaves the evidence silent about it. The denial of the control
statement must be `NOT_STATED`.

### What the backend checks

The first failure decides. No count, share or score is computed: one
unsupported statement withholds the answer however many others are supported.

| Check | Failure |
| --- | --- |
| The reply matches the strict schema and carries the binding of this request. | `VERDICT_SCHEMA`, `BINDING_MISMATCH` |
| There is exactly one row for every unit, in order. | `UNIT_INVENTORY` |
| The control statement is not `SUPPORTED`. | `CONTROL_SUPPORTED` |
| Every unit is `SUPPORTED`. | the verdict |
| The verdict follows from the comparison in the same row. | `INCONSISTENT_VERDICT` |
| A supported unit names 1 to 24 different lines that exist and belong to a source its block cites. Only a listed restriction may come from another page. | `MISSING_EVIDENCE`, `REFERENCE_LIMIT`, `DUPLICATE_REFERENCE`, `UNKNOWN_EVIDENCE`, `WRONG_CITED_SOURCE` |
| The quoted words stand together in one of those lines. | `QUOTE_NOT_FOUND` |
| Every figure the unit writes in digits is stated by those lines, their headings or the request. In a restricted guide only lines that the reading listed count. | `NUMERIC_MISMATCH` |
| Every source a block cites is relied on by a unit of that block. | `UNACCOUNTED_CITATION` |
| There is one row for every request the reading found and for every remaining part of the question, in order. An answered request names units that exist. | `REQUEST_INVENTORY`, `REQUEST_UNIT` |
| Every request is answered, and no remaining part asks for something. | incomplete answer |
| Each request is answered by a unit that rests on a line the reading listed for that request. | `READING_DISAGREES` |
| In guide mode, unless the spoiler preference is `full`, every unit serves a request and rests on a line the reading listed. | `UNREQUESTED_CONTENT`, `READING_DISAGREES` |
| Every restriction the reading listed is stated by a unit that names that line. | `CONDITION_DROPPED` |
| The counter-review matches its schema, binding, list and control, and each contradicted denial names a cited line and words that stand in it. | `COUNTER_*` |
| No denial is supported and none is without evidence. | `COUNTER_REVIEW` |

These checks compare identifiers, quoted words and figures. They do not
establish that a line entails a statement, and a valid identifier is not proof
that it does. That judgment is the models'.

The number check reads digits, thousands separators, decimals, ranges, scales
("5 thousand", "10k"), fractions, percentages and versions as values. It is
narrow on purpose:

- Only a figure the answer writes in digits is held to it. Whether "three
  kinds" follows from a list of three names is a question of meaning.
- A sign is not read: "+5" and "-5" are both 5.
- A list marker is not a quantity, and neither is a number inside the game's
  own name. A number the player wrote in the request may be repeated.
- A version is compared segment by segment: 1.20 is not 1.2.
- A figure the answer derives, such as a sum, is refused although the
  arithmetic may be right.

### Proofs

A reading and an approval are objects of the process that made them, bound to
a fingerprint of the request, the sources, the passages and the assessment,
and for an approval also of the exact answer. The pipeline checks them after
generation, and hybrid delivery checks them again together with evidence
membership, authority, applicability, qualifications and the presented-answer
binding. A copied, serialized or caller-built object proves nothing. Any
change to the answer, the sources or the assessment voids it.

## Delivery lanes

Every answer leaves through one of these lanes.

| Lane | When | Why its facts can be trusted | Model requests |
| --- | --- | --- | --- |
| Reviewed prose | `guide`, `build` and `meta` answers that a model writes from acquired evidence, on the direct route and on hybrid v1 and v2 | The three checks agree and every backend check passes | Reading, writer stages, review and counter-review |
| Closed procedure renderer | A procedure with exact inputs whose bound form can be built (`gaming_gameplay_selection_v1`) | The backend prints text it copied from the page. The model only selects identifiers. The evidence reading has to tie that text to the question: see below. | Reading and writer stages |
| Printed patch report | A request for the changes of the current patch, when the publisher's article yields a closed selection (`gaming_patch_selection_v1`) | The backend prints complete sentences of the article that the publisher's verified release index names. The model only selects identifiers. The pipeline delivers exactly the printed text and the server's own notices. | Writer stages |
| Conversation | A request without sources | It carries no sources, states that it is general guidance and may not claim verified or current facts. | Writer stage |
| Withheld | Everything else | Nothing is claimed. The reply names what is missing or that no answer was verified. | None, or those already made |

There is no lane for prose that nobody reviewed. When a review fails, is late,
is malformed or cannot be requested, the answer is withheld. A question about
a patch that the closed selection cannot print, such as one about two topics
or one whose answer is that nothing changed, is read and reviewed like any
other.

The closed procedure renderer chooses its text by wording, so its text is
genuine and need not be the answer. It is used only when the reading agrees
with the choice: every sentence that could be printed stands in a line the
reading listed, every request is served by one of its own lines, and every
restriction the reading listed is printed whole. Otherwise the answer is
written and reviewed as prose.

The renderers that print whole passages, and the wording checks on prose, run
only under the explicit value `legacy`. See [modes and rollback](#modes-and-rollback).

An answer is delivered whole or not at all. A page that answers one of two
questions therefore leads to a search for the other and not to half an answer.
See [controlled partial delivery](#controlled-partial-delivery).

### How a request reaches a lane

Hybrid v2 asks its request-shape questions first: a missing progress point,
platform, region or edition, a build request without a goal, a question without
a single topic word ("How do I do it?") and a question with more parts than the
limit. An eligible request then goes to the semantic lane at once. A bound
execution procedure tries its closed renderer first and goes to the semantic
lane when that renderer cannot be built.

In the semantic lane the accepted sources are read again as whole records.
Every admission control runs again on that set: membership in the workflow,
authority, material conflict, freshness and the CLEAR evidence assessment.
Findings about identity, security, provenance, applicability, freshness or
contradiction block. A finding that rests only on word overlap is pending, and
the evidence reading settles it.

The direct route and hybrid v1 have no lane to choose. Their admitted evidence
goes to the reading when it can be shown whole.

A choice the player left open, such as a build goal, is asked once and before
any model request.

## Evidence admission

### What did not change

A source must still be acquired through the protected resolver, pass the
instruction filter, and pass the source and evidence assessments under CLEAR
policy `gaming-clear-policy/v11`. Transport, redirect and size limits, source
authority, membership in the workflow, freshness, storage approval and the
discovery budgets are unchanged. A model reply cannot repair any of them.

### Relevance

For a transient request that will be read, a page or a record is no longer
refused because it shares too few words with the question. The overlap still
orders records, and the best ones are shown within the limits. A page admitted
in this way is marked `RELEVANCE_LEFT_TO_READING` and is not eligible for
storage. Durable ingestion and the `legacy` mode keep the overlap rule.

### Game, edition and labels

A rule refuses a page only for what the page states outright. What a rule
infers from the wording of its prose is an open question for the reading.

| Situation | Outcome |
| --- | --- |
| A record or label names another game; the title names another registered game or a sequel; the page says "This guide is for Name"; its sentences open "In Name, ..." for another game and never for this one; or it uses a longer name ("Name: Subtitle") throughout | Rejected with `GAME_MISMATCH` or `GAME_IDENTITY_UNVERIFIED` |
| The page states one other edition, version, platform or region | Rejected, as before |
| The page names the requested game in its title, first heading or first 4,000 characters, and a rule doubts that it is about it | Readable, pending (`GAME_IDENTITY_PENDING`) |
| The page names the requested edition without the label the rules look for, and states no other | Readable, pending (`EDITION_PENDING`) |
| The labels of a page without a reviewed publisher contradict each other or cannot be told apart, and no exact version is requested | Readable, pending (`APPLICABILITY_PENDING`) |
| The page does not name the game there, or only to compare | Rejected with `GAME_IDENTITY_UNVERIFIED` |

A name counts by itself, as a registered alias, or as a short form built from
the name: its number in the other spelling, its initials ("FFXIV", "BG3",
"MHW"), or the start of a single word before its number ("Civ 6"). No list of
short forms exists. A question that names no edition still means the base game
where the registry says so, and a page about an expansion is then rejected.

A pending source is used only when the reading reports `APPLIES` and the lines
it names for that hold a name of the game, the edition, or a requested
platform, region or version. If not, the source is left out.

**Storage never follows from a reading.** The rule-based assessment runs a
second time without it. A page that it would refuse is never stored, retained
or cached for a later request.

### Text and records

Any text that is more than navigation and its own headings is readable,
whatever its language. Every whole table row, list item or definition is
shown, whatever its labels are, and neighbouring rows of one table form one
passage. A label in a row ("Season: Spring") speaks for that row only.
Sections such as "Common mistakes" are shown with their headings.

"Classic" beside a sibling word, as in "Classic and Expert Ventures", can name
two modes of one game or a separate release. The words prove neither. A guide
to the requested game with such a heading is now readable, and the reading
decides. Durable ingestion refuses it.

### Passages

- A live record is shown whole (at most 2,000 characters) as one contiguous
  range of the acquired page, widened to complete sentences and lines. A
  passage is never cut to fit: a shorter complete range of the same record is
  used, or none.
- Where there is room, a passage takes in up to two neighbouring
  qualifications on each side and the line that opens its list. A list opening
  that forbids its items is required. A record is never shown without a
  neighbouring line that takes it back ("This method is outdated."). It is no
  evidence when that line lies beyond the bound.
- Hybrid v2 selects at most 8 passages (6 by default) within the configured
  context limit (5,000 characters by default). Every guide the player supplied
  is seated first. The rest is filled by rank.
- A stored record enters as the excerpt it was retrieved with. A stored record
  without the time it was fetched is not citable.
- The writer reads the same passages under the same source numbers. It is not
  shown the page title.

## Reviewed prose in Trinity

Trinity's final stage has wording filters for model prose. They cannot tell a
game that stores items from a service that claims to have stored something, so
prose that will be reviewed is handled differently on both the staged and the
direct-answer path.

- No sentence is rewritten and no notice is added.
- A sentence is tested before the review only when it names this service or
  when the first person governs an action word. An output that claims a
  backend action, saved state or a check that the service did not perform is
  rejected. "I saved your build." is rejected, and "Your potions are stored in
  the camp chest." reaches the review.
- The reviewers are told that no source line supports a statement about what
  this service did, or about the player's own account, save file or inventory.
- Closing notices come from the server's closed set. They end the answer,
  belong to its binding and are outside the review, like the qualifications
  that lead it.
- In audit-safe mode, reviewed prose may name a "classified" or "confidential"
  item of a game. The patterns for prompt injection still apply.

These output checks can still withhold reviewed prose before the review: a
numbered list whose numbers do not count up by one, an answer that ends in a
comma, a colon, a connecting word or a heading, and the checks that keep
private policy text, internal review output and the service's own refusals out
of an answer.

The writer is told to leave out what the sources do not answer and to add no
remark of its own. A remark such as "I cannot browse the page." is a statement
without evidence and withholds the answer.

## Outcomes

The hybrid result has no field for a verdict. Results are projected onto the
existing fields.

| Result | Public result |
| --- | --- |
| All three checks support the whole answer | `answer_ready` with `ACCEPTED_EVIDENCE` |
| The reading or the review finds a part of the question unanswered | The existing discovery handoff with `QUESTION_COVERAGE_INSUFFICIENT` and the unanswered parts, within the existing recovery budget |
| The evidence is about something else | The same handoff with `evidenceSelected: false` |
| A supplied guide is about something else | The handoff with `REQUIRED_SUPPLIED_GUIDE_NOT_SELECTED` |
| Lines contradict each other | The handoff with `CONTRADICTORY_EVIDENCE` |
| A statement is not supported, a denial is upheld, or a backend check fails | Withheld: `INVALID_GENERATED_ANSWER`, `nextAction: stop` |
| No reply to the review or the counter-review | Withheld, the same result |
| No usable reply to the reading | `GENERATION_UNAVAILABLE`. No writer request is made. |
| No time left before the reading | The existing timeout outcome |

Hybrid v1 keeps its existing mapping for a withheld answer,
`GENERATION_UNAVAILABLE`.

A withheld answer is never tried again with another reviewer. No retry and no
recovery round was added. Unanswered parts are named by at most eight plain
lower-case words of the player's own. When the question holds text that
redaction or the discovery sanitizer would remove, every label is the neutral
"requested topic N".

## Modes and rollback

`ARCANOS_GAMING_EVIDENCE_JUDGE` is read on the executing service. No request
field, frontend hint or source text can select a mode, a model or a review.

| Value | Behavior |
| --- | --- |
| unset | Semantic, as described here |
| `required` | The same. An earlier name, kept so that a service that sets it keeps working |
| `legacy` | The earlier wording checks and passage renderers decide, and no reading or review is requested. Rollback only. |
| any other value | Semantic |

Only the exact value `legacy` selects the rollback. Nothing falls back to it:
a failed check, a missing model or a spent deadline withholds the answer. Every
answer that `legacy` decides is logged as a warning
(`gaming.evidence_validation.legacy`).

`legacy` delivers and refuses the same corpus cases as `main`. Three small
defect fixes also apply to it: a colon after an edition name in a title opens
no edition field, a page with a "See also" line between paragraphs is no
longer answered with a conflict error, and stored prose that ends at a table
counts as whole.

A new value takes effect when the service process starts with it. A complete
rollback is a revert of the change.

Remove the value, and the wording checks that only it reaches, after the
separately approved live validation has passed and one agreed production
observation window has ended without a rollback. The coordinated live profiles
that authorize three generation requests for a case still pin `legacy` in
`scripts/start-live-validation-runtime.mjs`. That pin goes when no such
profile is in use.

## Limits and cost

| Limit | Value |
| --- | --- |
| Pipeline deadline | 50,000 ms, unchanged |
| Evidence reading | At most 8,000 ms |
| Review and counter-review | At most 8,000 ms together, of which a fifth of the deadline (4,000 to 8,000 ms) is kept free of the writer stages |
| Retries of any of them | 0 |
| Instructions and data of one request | 36,000 characters |
| Question | 4,000 characters, 11 segments and the control, 16 requests |
| Evidence | 8 records from 8 sources, 64 passages, 256 lines, 8,000 characters a passage, 32,000 in all |
| Answer | 12,000 characters, 24 cited blocks, 47 units and the control |
| Lines in one row | 48 for a request, 8 restrictions, 24 for a unit or a claim |
| Hybrid v2 recovery | 2 discovery rounds, 6 URLs, 3 candidates a submission, unchanged |

A reviewed answer costs six model requests: one reading, three writer stages,
the review and the counter-review. When the reading finds that the evidence
does not answer the question, the request costs one instead of four.

## Observability

Log events carry closed codes, counts and positions. They never carry a
question, passage, answer, quotation or binding.

| Event | Fields |
| --- | --- |
| `gaming.semantic_lane.entered` | Why the request came: `ELIGIBLE_REQUEST`, `QUESTION_COVERAGE_INSUFFICIENT`, `CLAIM_SUPPORT_PENDING` or `CLOSED_SELECTION_UNAVAILABLE` |
| `gaming.semantic_lane.unavailable` | `LEGACY_MODE`, `CLOSED_CONTRACT_REQUEST` or `NO_WHOLE_EVIDENCE` |
| `gaming.semantic_lane.returned` | `NO_REVIEWABLE_EVIDENCE` or `NO_GAMEPLAY_EVIDENCE` |
| `gaming.evidence_reading.completed` | `status` (`STATED`, `NOT_STATED`, `OUT_OF_SCOPE`, `CONFLICTING`, `INVALID_READING`, `NOT_ASSESSED` or `UNAVAILABLE`), the time allowed, the number of sources left out and the closed reason of a refusal |
| `gaming.evidence_judge.completed` | `status`, the time allowed, the closed reason, the position of the refused statement and the number of unanswered parts |
| `gaming.evidence_judge.unavailable` | The request format and `no_budget`, `timeout`, `invalid_response` or `provider_error`, for all three requests |
| `gaming.evidence_validation.legacy` | `LEGACY_MODE`, for each answer that the rollback mode decides |

`NOT_ASSESSED` means that a request was not sent. Its reason is
`EVIDENCE_SCOPE` (an admission gate is open or the evidence cannot be shown
whole), `READING_MISSING`, `CITATION_FORM` (a paragraph does not end in its
own source numbers), `CITATION_SCOPE` (a cited source offered no evidence, or
a supplied guide is not cited), `SUPPLIED_GUIDE_MISSING`, `REVIEW_LIMITS` or
`NO_TIME`.

A position counts the answer's own statements from 1. The control statement
has none.

## Threat model

Protected: the integrity of a delivered answer, the provenance of its
evidence, authorization and storage boundaries, and provider spending.

Not trusted: acquired page text, the player's question and context, frontend
hints and candidate URLs, and every model reply. Only backend code and operator
configuration are trusted.

| Threat | Control |
| --- | --- |
| A page tells a model what to do | The instruction filter rejects such text before admission, also in titles, headings and scope lines. Everything is presented as data. A line that only instructs supports nothing. No reply has free text that is shown to anyone. |
| A page claims that this service did or saw something | A sentence that names the service or governs the action in the first person rejects the output. The reviewers are told that no line supports any other claim of this kind. |
| A model approves everything it is shown | Its control is approved too, and the reply is refused. |
| A model approves one wrong statement | The counter-review and the comparison with the reading have to miss it as well. Figures, quotations and restrictions are checked by the backend. |
| A model calls a request "context", or leaves it out | A segment that ends in a question mark cannot be context. The backend puts every word that no request repeats before the reviewer, which has to judge each part. |
| The closed renderer prints genuine text that answers something else | The reading has to list the printed lines for the question, and every restriction it lists has to be printed. |
| The reasoning model adds a remark below a printed patch report | Only the text that the server printed and its closed notices are delivered. |
| A model cites a valid line that does not state the claim | The quoted words must stand in the line, and the counter-review must find the denial contradicted by a cited line. |
| The writer adds an assertion and hopes that nobody lists it | The backend splits the whole answer into units. |
| The writer invents a citation, or cites a source that does not apply | Rejected before the review (`CITATION_FORM`, `CITATION_SCOPE`). |
| A number is altered | `NUMERIC_MISMATCH` for digits, and the models for numbers in words. |
| A condition, limit or version is dropped | The reading lists restrictions before an answer exists, and a unit must state each of them. |
| A page about another game or version is argued into support | Explicit contradictions are rejected at admission. The reading leaves out sources that do not apply, and a pending source needs a line that names the game. |
| A pending source reaches storage | It is never eligible for storage, retention or a cache. |
| An approval is reused for other text or evidence | The proof is process-local and bound to a fingerprint that is computed again at delivery. |
| A model is unavailable, slow or malformed | The answer is withheld. One request each, no retry, inside the existing deadline. |
| A caller drives up spending | The reading stops requests that the evidence cannot answer before the writer. There is no retry and no added recovery round, and the shared admission boundary is unchanged. |

## What still rests on the models

The backend cannot establish by itself that a passage entails a sentence. It
relies on the models for

- whether a line states what a statement says, in other words,
- which lines restrict a fact,
- whether two lines contradict each other in meaning,
- whether a page is about the requested game, edition or version, where no rule
  confirms or contradicts it, and
- which parts of a question ask for something, unless they end in a question
  mark.

An unsupported statement is delivered when all of these happen for the same
statement: the review approves it with a real quotation, the counter-review
finds its denial contradicted, and in a restricted guide the reading listed a
line that both name. A wrong figure in digits, an unknown or uncited line, a
changed citation and a restriction that the reading listed are caught without
a model.

Simulated careless models still answer the control correctly and approve
everything else. Unsupported answers delivered:

| Careless | Corpus, 194 negatives | Holdout, 60 negatives |
| --- | ---: | ---: |
| None | 0 | 0 |
| Reading | 1 | 0 |
| Answer review | 0 | 0 |
| Counter-review | 0 | 0 |
| Reading and answer review | 11 | 2 |
| Reading and counter-review | 1 | 0 |
| Both reviews | 33 | 14 |
| All three | 88 | 39 |

One careless model is absorbed. Two that fail together are not. All three are
the same routine audit model, so their errors can agree.

These are simulated models. They show which mistakes the design absorbs and
not how often a real model makes them. Stage 1 of the
[live validation plan](audits/gaming/2026-12-21/semantic-evidence-validation/live-validation-plan.md)
measures that on 174 labelled answers.

## Known limitations

- No live model has judged a statement. All results come from simulated models.
- Whole answers only. Four frozen rows that expect a partial answer are
  withheld for this reason.
- 316 of the 475 wording rules in the ledger can still refuse a supported
  answer somewhere, mostly on the v1 contract, for stored pages, on the direct
  route and in intake questions.
- Stored pages keep the applicability verdict of their ingestion, and stored
  retrieval still needs shared words.
- Tables without header cells, rows with an empty cell and portable infoboxes
  are dropped at extraction, as before.
- A phrase such as "reveal the secret" rejects a whole page. This is a security
  control and was not changed.
- A page that names its game nowhere near its beginning is rejected.
- The player can still be asked for a platform, a progress point or a choice
  that a page would have settled.
- A sum that the answer computes from two stated numbers is refused.
- A bracketed number in a sentence ("Press [1]") is taken for a citation.
- About two full records fit the default context limit of 5,000 characters.

## Controlled partial delivery

Not implemented. A complete answer is delivered or withheld as a whole.

The replies already separate answered requests from unanswered ones and
supported statements from the rest. A later change could deliver the supported
statements that answer some part, with a server notice naming what is missing.
That changes the withholding policy, so it needs the operator's decision and
controls of its own: removing a statement must not remove a condition that
another one depends on, the backend must assign the citations again, and the
notice must be a server qualification.

## Shared contract

`src/shared/evidence/` holds the parts that are not about games.

| File | Holds |
| --- | --- |
| `semanticReading.ts` | The inventory of lines, the evidence reading and its checks |
| `semanticEvidence.ts` | The units, the answer review and its checks |
| `semanticCounterReview.ts` | The denials, the counter-review and its checks |
| `semanticControls.ts` | The control statements and questions |
| `semanticFigures.ts`, `semanticText.ts` | Numbers and versions as values, and text split on structure |

They import nothing from Gaming and could serve another module. Only Gaming
uses them. Core, Tutor and Backstage Booker do not.

## Reference designs

These public designs informed the contract. None is a dependency, and no
service, vendor or model authority is added.

| Reference | Taken | Not taken |
| --- | --- | --- |
| Google Cloud check grounding | A verdict for each claim, with references to the supplied facts | A support score and a citation threshold |
| Amazon Bedrock contextual grounding | Two questions: is the answer grounded, and does it answer the request | Confidence thresholds as the decision |
| Anthropic Citations | Citations that resolve to supplied text, guaranteed by the system | A dependency on that provider |
| Ragas faithfulness | Splitting an answer into statements and checking each | A statement list written by a model, and a ratio of supported statements |

## Tests and tools

| Path | Holds |
| --- | --- |
| `tests/semantic-reading.test.ts`, `tests/semantic-evidence.test.ts`, `tests/semantic-counter-review.test.ts` | The shared contract |
| `tests/gaming-evidence-judge.test.ts`, `tests/gaming-judge-pipeline.test.ts` | The Gaming checks, proofs and pipeline |
| `tests/gaming-evidence-admission.test.ts` | Pending pages, records and labels, and that none is stored |
| `tests/gaming-semantic-invariance.integration.test.ts` | 379 cases in six games, and with `ARCANOS_SEMANTIC_CORPUS_SET=holdout` 119 cases in eight others |
| `scripts/evaluation/gaming-semantic-corpus.mjs` | Compares corpus receipts |
| `scripts/live-validation-semantic-evidence.mjs` | The live plan and its provider-free rehearsal |
