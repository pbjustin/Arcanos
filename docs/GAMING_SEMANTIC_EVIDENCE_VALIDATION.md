# Gaming semantic evidence validation

`gaming-semantic-evidence/v3` decides whether a Gaming answer that rests on
acquired evidence may be delivered. This page is its design contract and
threat model.
[Gaming guide assistance](GAMING_GUIDE_ASSISTANCE.md) governs the request flow
around it, and [Gaming discovery recovery](GAMING_DISCOVERY_RECOVERY.md)
governs recovery.

The rule is: models read meaning, the backend checks integrity, and the
backend decides delivery. No single model reply is enough for an answer, and
a failed reply never leads to a weaker check.

The behavior described here has been tested with authored fixtures and
simulated models. The [Stage 1 audit](audits/gaming/2026-12-23/semantic-reviewer-case-analysis.md)
records the first live run. The [paired retest audit](audits/gaming/2026-12-23/semantic-reviewer-retest-comparison.md)
compares both runs and records the offline follow-up.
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
6. refuses a reply that gets one of the backend's own items wrong, and
   compares the three replies with each other, with the evidence and with the
   answer, and
7. delivers the whole answer or withholds it.

A procedure that the backend prints from a page goes through the same three
checks as prose.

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
| Format | `gaming_semantic_reading_v2` | `gaming_semantic_evidence_v3` | `gaming_semantic_counter_v2` |
| Sent | Before any writer request | After the answer is written | Beside the answer review |
| Judges | The question against the evidence | Every statement against the evidence | The denial of every statement against the evidence |
| Is not shown | Any answer | Where the reading found the answer, and what it said about each page | The replies of the other two, or what the reading found |
| Items whose right reply the backend knows | An invented question and a page about something else | An invented statement, the denial of a sentence of the evidence and the same page | The denial of an invented statement, a plain sentence of the evidence and an invented part of the question |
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

### Items with a known reply

Each request holds items that the backend added and whose right reply it
knows. They stand among the real ones. A model that gives every item the same
reply gets one of them wrong, and its whole reply is refused.

- An **invented** item names something that exists nowhere. Its name is
  derived from the binding of the request and occurs in no text shown, so the
  evidence is silent about it.
- A **contrast** is made from the evidence itself: one of its plain sentences,
  as it is or denied. It shares its words with the evidence, so a model that
  goes by familiar words fails it. Only a whole sentence without a negation
  or a condition is used. Where the evidence holds none, that request has its
  invented item alone.
- The **page about something else** says that it is about another game. When
  the request names an exact version, it says that it describes another
  version of the same game.

These items detect a model that does not read. They cannot detect one that
reads and misjudges a single statement.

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
otherSubjectLines[]                    lines exclusively about a different entity within a page
conflicts[]  lines[]                   lines that cannot all be true
```

`asks` repeats words of the question. `lines` state the requested fact and
`limits` restrict it: a condition, exception, time, place, version or mode
without which it would mislead.

A `CONTEXT` row may leave `asks` empty. It must carry empty evidence and
restriction lists. The backend still accounts for the original segment. An
empty echo cannot stand in for a real request or the invented control.

`otherSubjectLines` carries up to 48 distinct passage line IDs. It records
facts the independent reading attributes exclusively to another entity in the
page, such as a neighboring mechanic. Interactions and shared prerequisites can
still support the request. A line can appear as requested evidence or a limit,
or in `otherSubjectLines`. Conflicting assignments invalidate the reading.
An echoed scope ID from the known, excluded synthetic page has no effect on
that list. Real source metadata and unknown IDs remain invalid there.
The reviews still see those lines to understand context and detect conflicts.
Neither may rely on them as positive proof of a candidate's statement.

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
- the invented question is `STATED`, or the page about something else is
  `APPLIES` (`READING_CONTROL`).

### Answer review

The backend, not a model, makes the list of statements. It splits the whole
answer on line breaks and sentence punctuation into units (`u1`, `u2`, ...),
so no assertion can escape by being left off a list. An invented statement is
added among them, and the denial of a sentence of the evidence after them.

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
pages[]     source, scope              APPLIES | OTHER_SUBJECT | OTHER_VERSION | NOT_STATED
```

The reviewer names its lines and quotes the words that carry the fact before
it compares, and it compares before it gives a verdict. It is told what the
question asks and which lines restrict the answer. A supported unit names
every listed line that establishes the restriction it keeps, even when the
answer states that condition once. The reader's answer lines stay private to
the backend check.

It also says of every page, also of those the reading left out, whether that
page is about the request. It is not told what the reading found. A page that
the answer relies on and that the reviewer finds to be about something else
withholds the answer, and so does a page that only one of the two left out.

Every word of the question is accounted for. The backend lists the words that
no request repeats, part by part, and the reviewer has to say for each part
whether it asks for something. A request that the reading passed over is
therefore put before a second model and cannot be left out in silence.

The response copies each offered unit, request, remaining part and page ID
once, in input order. When there are no remaining parts, it returns an empty
`rest` array. An `ANSWERED` request lists the supported units that serve it.
A `NOT_ANSWERED` request has an empty `units` array.

### Counter-review

A model that is asked whether a fluent statement is supported tends to agree.
The counter-review therefore receives every statement as its denial, "It is
not true that: ...", and the same tendency points the other way.

```text
binding    copied exactly
claims[]   claim, lines[], words, verdict   SUPPORTED | CONTRADICTED | NOT_STATED
open[]     the parts of the question that no statement answers
```

The reviewer judges the whole claim as written, including its negation.
Evidence that affirms the original statement makes its denial
`CONTRADICTED`. A reversed fact, a wrong number or a dropped condition can
make a denial `SUPPORTED`. An invented detail leaves the evidence silent
about it. The denial of the invented statement must be `NOT_STATED`, and a
plain sentence of the evidence that stands among the denials must be
`SUPPORTED`. The answer passes only when the evidence contradicts every
denial of its own statements.

The counter-review copies each offered claim ID once, in input order. It also
receives every part of the question and one invented part. It lists the
distinct IDs of the parts that the answer leaves open, and the invented one
must be among them. A part that it lists withholds the answer even when the
reading and the review both called the question answered.

### What the backend checks

The first failure decides. No count, share or score is computed: one
unsupported statement withholds the answer however many others are supported.

| Check | Failure |
| --- | --- |
| The reply matches the strict schema and carries the binding of this request. | `VERDICT_SCHEMA`, `BINDING_MISMATCH` |
| There is exactly one row for every unit, in order. | `UNIT_INVENTORY` |
| The invented statement and the denied sentence of the evidence are not `SUPPORTED`. | `CONTROL_SUPPORTED`, `CONTRAST_SUPPORTED` |
| There is one row for every page, in order, and the page about something else is not `APPLIES`. | `PAGE_INVENTORY`, `PAGE_CONTROL` |
| Every unit is `SUPPORTED`. | the verdict |
| The verdict follows from the comparison in the same row. | `INCONSISTENT_VERDICT` |
| A supported unit names 1 to 24 different lines that exist and belong to a source its block cites. Only a listed restriction may come from another page. | `MISSING_EVIDENCE`, `REFERENCE_LIMIT`, `DUPLICATE_REFERENCE`, `UNKNOWN_EVIDENCE`, `WRONG_CITED_SOURCE` |
| A quote contains 2 to 40 words or numbers from a referenced line. A continuous span can cross consecutive referenced lines of one passage with punctuation preserved. A line with only one word or number may be quoted in full. | `QUOTE_NOT_FOUND` |
| Positive proof in either review uses no line the evidence reading attributed exclusively to another entity. | `OTHER_SUBJECT_EVIDENCE` |
| Within a passage that a proof cites for both independently read and unlisted material, each unlisted reference adjoins an independently read line that the same proof cites. Unlisted lines cannot anchor one another. | `UNANCHORED_EVIDENCE_JOIN` |
| Every figure the unit writes in digits is stated by those lines, their headings or the request. In a restricted guide only lines that the reading listed count. | `NUMERIC_MISMATCH` |
| Every source a block cites is relied on by a unit of that block. | `UNACCOUNTED_CITATION` |
| There is one row for every request the reading found and for every remaining part of the question, in order. An answered request names units that exist. | `REQUEST_INVENTORY`, `REQUEST_UNIT` |
| Every request is answered, and no remaining part asks for something. | incomplete answer |
| Every page a unit relies on is about the request for both, and every page the reading left out is about something else for both. | `READING_DISAGREES` |
| Each request is answered by a unit that rests on a line the reading listed for that request. | `READING_DISAGREES` |
| In guide mode, unless the spoiler preference is `full`, the review finds that every unit serves a request, and the unit rests on a page on which the reading listed a line. Where the player asked for no or few spoilers, it rests on a listed line itself. | `UNREQUESTED_CONTENT`, `READING_DISAGREES` |
| Every restriction the reading listed is stated by a unit that names that line. | `CONDITION_DROPPED` |
| The counter-review matches its schema, binding and list, gets the backend's own items right, and names for each contradicted denial a cited line and a quote that meets the same bounds. | `COUNTER_*` |
| No denial is supported, none is without evidence, and both reviews rest each statement on a common line. | `COUNTER_REVIEW` |
| Both reviews independently cite any reading restriction invoked by a multi-line proof. A qualification can be stated and cited in the unit that preserves it. | `COUNTER_REVIEW` with `UNCONFIRMED_RESTRICTION` |
| The counter-review lists no real part of the question as open. | incomplete answer |

Unavailable audits report the audit role and a closed failure category, such
as a deadline or invalid response. The diagnostic carries no response text.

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
| Closed procedure renderer | A procedure with exact inputs whose bound form can be built (`gaming_gameplay_selection_v1`) | The backend prints text it copied from the page, and the model only selects identifiers. The evidence reading has to tie that text to the question, and both reviews judge the printed text like any other answer. | Reading, writer stages, review and counter-review |
| Printed patch report | A request for the changes of the current patch, when the publisher's article yields a closed selection (`gaming_patch_selection_v1`) that holds every line the evidence reading listed | The backend prints complete sentences of the article that the publisher's verified release index names. The model only selects identifiers. The pipeline delivers exactly the printed text and the server's own notices. | Reading, writer stages |
| Conversation | A request without sources | It carries no sources, states that it is general guidance and may not claim verified or current facts. | Writer stage |
| Withheld | Everything else | Nothing is claimed. The reply names what is missing or that no answer was verified. | None, or those already made |

Only a printed patch report is delivered without the two reviews. It picks
single sentences of the article by their wording, so a change can be missing
from it without a word. It is therefore used only when it holds every line that
the reading listed. Any other question about a patch is written and reviewed
like the rest, for example one about two topics or one whose answer is that
nothing changed.

When a check fails, is late, is malformed or cannot be requested, the answer is
withheld.

The closed procedure renderer chooses its text by wording, so its text is
genuine and need not be the answer. It is used only when the reading agrees
with the choice: every sentence that could be printed stands in a line the
reading listed, and every line and restriction the reading listed is printed
whole. A procedure without its last step would look complete. Otherwise the
answer is written and reviewed as prose. What is printed is reviewed as well.
Without that, the reading alone would have stood between a wrong choice and
the player.

The renderers that print whole passages, and the wording checks on prose, run
only under the explicit value `legacy`. See [modes and rollback](#modes-and-rollback).

An answer is delivered whole or not at all. A page that answers one of two
questions therefore leads to a search for the other and not to half an answer.
See [controlled partial delivery](#controlled-partial-delivery).

### How a request reaches a lane

Hybrid v2 asks its request-shape questions first. Whatever the question itself
names is given, in whatever words, and is not asked for again: a progress
point, a topic, a platform, a region, a version or an expansion.

| Question to the player | Asked when |
| --- | --- |
| A progress point or a topic | The question has no word of its own ("What next?") |
| A platform or a region | The question is about input, prices or something else that differs by it, and names none. Words that may also name a thing in the game ("crane controller") ask only after a page turns up that is labelled for one. |
| An edition or an expansion | "A DLC build", where the game has several |
| A build goal | A build is asked for without any goal |
| A choice the player left open | Once, before any model request. A reply may be in any words. A doubt, a denial or a wish about the form of the answer settles nothing. |

A question with more parts than the limit is refused. A version that only tells
what the player played last is context beside the version that is asked about.
Where a question asks about several versions, none is the requested one, and
the reading must find each.

An eligible request then goes to the semantic lane at once. A bound execution
procedure tries its closed renderer first and goes to the semantic lane when
that renderer cannot be built.

In the semantic lane the accepted sources are read again as whole records.
Every admission control runs again on that set: membership in the workflow,
authority, material conflict, freshness and the CLEAR evidence assessment.
Findings about identity, security, provenance, applicability, freshness or
contradiction block. A finding that rests only on word overlap is pending, and
the evidence reading settles it.

The direct route and hybrid v1 have no lane to choose. Their admitted evidence
goes to the reading when it can be shown whole.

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
| Only the header of an article names the game | Readable. The header is shown with the page. |
| A table row belongs to another game or edition | That row is left out, and the page stays |
| A sentence says what needs an expansion ("This requires the DLC") | Readable. The passage with that sentence stays with the page, and nothing of the page is used where it cannot be shown. |
| A guide names no platform or region | No mismatch, unless the question depends on it |
| The page says that its patch has ended | Used only for a question that names that patch |

A name counts by itself, as a registered alias, or as a short form built from
the name: its number in the other spelling, its initials ("FFXIV", "BG3",
"MHW"), or the start of a single word before its number ("Civ 6"). A title with a
subtitle is also called by what stands before it, where that has a number ("The
Witcher 3") and the registry knows no other game by it, and by a subtitle of
three words or more ("Ocarina of Time"). No list of short forms exists. A question that names no edition still means the base game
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

A row with a note of its own is read together with the note. Two rows that give
different values for one thing are compared with all their columns, and a page
that contradicts itself in this way is not used. A sentence such as
"Recommended: level 40" or "For comparison, in hard mode ..." is shown as the
page prints it, except one that names another registered game. The check of
the page's identity does not see it.

Where the evidence is read, text that extraction used to take out is laid out
for the reading as well: small tables without a full header, lists, captions,
names that are linked in the body of an article, and records in the data of a
page. Each keeps its heading and lead-in, and a text that states a game or an
edition by itself is not used this way. Hidden text, navigation and scripts
stay out. The direct route, v1 and `legacy` do not get these texts, and
nothing that only a reading may use is stored.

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
- Hybrid v2 offers a reading at most 8 passages and 16,000 characters, which
  holds an ordinary guide page of about eleven thousand characters. The limits
  that an operator sets for web context and passages apply here too. Every
  guide the player supplied is seated first.
- Only what does not fit is chosen by words. Every word of the question
  counts, the more the fewer passages hold it. Hints of the frontend add
  words and never replace the question's own. A passage takes part of the
  weight of its neighbours on the page.
- Stored pages are read whole as well. The question's words find up to 20
  records, and up to 50 more that stand nearest to them on the same pages are
  read beside them. The first record of each page is read too, because it says
  what the page is about. A page whose beginning is missing, held or changed is
  left out. A stored record without the time it was fetched is not citable.
- A record that mostly repeats one already chosen from its page comes after
  every record that does not. What the player said about their state orders
  records as well, with a quarter of the weight of the question.
- Each entry of a list of terms, or of questions and answers, stands on a line
  of its own, with a question above its answer.
- The writer reads the same passages under the same source numbers. It is not
  shown the page title.

### Pages longer than the reading

What a chosen page holds beside its passages can restrict the answer: "All
prices above double while a storm flag flies." Ranking does not find such a
line, because it need not share a word with the question. So each source keeps
the records that did not fit.

- Both reviews are shown up to 8,000 characters of them, for the pages that the
  answer cites: the end of a page first, then what stands nearest to a passage.
  The text has no line ids and supports nothing. When it restricts, ends or
  contradicts a statement, that statement is refused.
- Where the pages hold more than that, the answer carries a server notice: "A
  page that this answer rests on is longer than the part that was read. It can
  state conditions that this answer does not mention."

Neither the reading nor the writer has this text. An answer that it restricts
is therefore withheld and not completed.

## Reviewed prose in Trinity

Trinity's final stage has wording filters for model prose. They cannot tell a
game that stores items from a service that claims to have stored something, so
prose that will be reviewed is handled differently on both the staged and the
direct-answer path.

- No sentence is rewritten and no notice is added.
- A statement about what this service did, saved or checked is rejected before
  the review. A guide has a narrator, though, and a game can have an assistant.
  So the cited lines are asked first: where one of them has the same actor
  doing the same thing to the same object, the sentence reports its page and
  the two reviews decide. "I saved your build." is rejected, and "We store the
  empty flasks in the shed." reaches the reviews when the page prints it. Each
  action in a sentence needs a line of its own. A text that names ARCANOS or
  ChatGPT is never taken for a report of a page.
- The same test holds for words such as "now live", "latest" and "current"
  beside a notice about version or currentness.
- The reviewers are told that no source line supports a statement about what
  this service did, or about the player's own account, save file or inventory.
  Both are shown the notices of the answer as limits: no line establishes what
  a notice leaves open, not even one in which a page calls itself current.
- Closing notices come from the server's closed set. They end the answer,
  belong to its binding and are outside the review, like the qualifications
  that lead it.
- The list of audit phrases does not apply to an answer that is printed from
  evidence or reviewed against it. A directive to a model is still refused, and
  the filter for instructions in a page is unchanged.
- "We can't browse the stalls until the festival starts." is no refusal of the
  provider when a line it cites names what it is about. A refusal that names
  nothing of its page is a failed generation, and nobody reviews it.

The writing facade classifies a request of the server-owned Gaming module by
its action, target, mode and envelope, and not by the words of the question:
"How do I get more workers?" is about a game. Every other module and the public
dispatcher are classified as before.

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
| Instructions and data of one request | 36,000 characters, and 8,000 more in the two reviews for further text of long pages |
| Evidence offered to a reading | 8 passages, 16,000 characters with their headers, unless an operator sets less or more |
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
| A page claims that this service did or saw something | A sentence that names the service rejects the output. One in the first person does as well, unless a line it cites prints the same act. The reviewers are told that no line supports any claim about this service. |
| A model approves everything it is shown | Its control is approved too, and the reply is refused. |
| A model approves one wrong statement | The counter-review and the comparison with the reading have to miss it as well. Figures, quotations and restrictions are checked by the backend. |
| A model calls a request "context", or leaves it out | A segment that ends in a question mark cannot be context. The backend puts every word that no request repeats before the reviewer, which has to judge each part. |
| The closed renderer prints genuine text that answers something else, or half of the answer | The reading has to list the printed lines for the question, and every line and restriction it lists has to be printed. |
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
finds its denial contradicted, and, where the player asked for no spoilers, the
reading listed a line that both name. A wrong figure in digits, an unknown or uncited line, a
changed citation and a restriction that the reading listed are caught without
a model.

Simulated careless models still answer the control correctly and approve
everything else. Unsupported answers delivered:

| Careless | Corpus, 205 negatives | First holdout, 60 negatives | Sealed holdout, 72 negatives |
| --- | ---: | ---: | ---: |
| None | 0 | 0 | 0 |
| Reading | 0 | 0 | 0 |
| Answer review | 0 | 0 | 0 |
| Counter-review | 0 | 0 | 0 |
| Reading and answer review | 0 | 0 | 0 |
| Reading and counter-review | 1 | 0 | 0 |
| Both reviews | 47 | 14 | 22 |
| All three | 86 | 31 | 39 |

One careless model is absorbed. Two that fail together are not. All three are
the same routine audit model, so their errors can agree.

These are simulated models. They show which mistakes the design absorbs and
not how often a real model makes them. Stage 1 of the
[live validation plan](audits/gaming/2026-12-21/semantic-evidence-validation/live-validation-plan.md)
measures that on 174 labelled answers.

## Where wording still decides

On hybrid v2 words order evidence and raise questions, and the reading answers
them. These rules still act by themselves. The ledger lists every row with its
example.

| Rule | What it reads | When it misreads | Why it stays |
| --- | --- | --- | --- |
| Does the question ask about the live release or a live service? | Release and status words, and what they are attached to | The release index or status page is asked for, and a guide is not used | No page and no model can prove what is current. Doubt has to end here. |
| No edition is named | The request and the registry | A page about an expansion is refused for a question about it that does not name it | The registry's default is the base game. Changing it is the operator's decision. |
| Terms of use, sign-in walls, instructions to a model | Fixed phrases in the page | The page is refused, also when a sign inside the game says it | Authorization and security. They fail closed. |
| Which release is current | The publisher's reviewed formats and sentences | A release announced in other words is not used | An unknown form is no proof. |
| Names of regions | The written name | "EU" and "Europe" count as different | Few pages state a region. |
| A build goal, a DLC edition, a choice the player left open | The question | The player is asked once although a page would have settled it | Whether to ask is the operator's decision. |
| Pages above about 11,000 characters | Shared words, rarity and neighbours | The passage that answers is not offered, and the result names the question as open | Only what does not fit is chosen by words. |
| Stored pages | A search for the question's words | A stored page that shares none is not found, and the workflow searches | A page nobody finds cannot be read. |
| A figure that the answer computes | Digits | The answer is withheld | The backend cannot tell a right sum from a wrong one. |
| Spoiler limits in a guide | Not words: the review says whether each statement belongs to the answer | An answer with a sentence that it calls unasked is withheld | A later turn of the story is true and still unwanted. |

## Known limitations

- The live reviewer on the tested revision missed the progression gate.
  The changes following that run have provider-free evidence. Their effect on
  live prompt interpretation and scope classification remains unmeasured.
- Whole answers only. Three frozen rows that expect a partial answer are
  withheld for this reason, and one more because a statement of its draft is
  contradicted.
- Of the 245 wording rules of the ledger that could act on hybrid v2 at the
  previous head, 220 no longer refuse a supported answer, 12 are deliberate
  controls, 4 wait for the operator's decision and 9 remain. The table above
  describes them. The direct route, hybrid v1 and `legacy` keep their rules.
- A stored page that shares no word with the question is not found.
- A table whose cells have no certain place, or whose section, caption or
  headings do not fit beside its rows, is not laid out. Its facts are missing.
- A restriction that stands beside every row of a table has to be named for each
  row that the reading lists. An answer that states it once can be withheld.
- A page that names its game nowhere near its beginning is rejected.
- A phrase such as "reveal the secret" rejects a whole page. This is a security
  control and was not changed.
- A sum that the answer computes from two stated numbers is refused.
- A bracketed number in a sentence ("Press [1]") is taken for a citation.
- Without a word about spoilers, the review alone decides whether a true
  sentence belongs to the answer. A careless one can let a later event through.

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
| `tests/gaming-wording-*.test.ts` | Each wording cause with the page or answer that it was there to stop |
| `tests/gaming-semantic-invariance.integration.test.ts` | 405 cases in six games. `ARCANOS_SEMANTIC_CORPUS_SET` selects another set: `holdout` has 119 cases in eight others, `blind-a` and `blind-b` are the halves of the sealed holdout with 72 each, and `wording` has 116 requests that wording rules stopped, each beside one they let through |
| `tests/testUtils/semanticBlindHoldout/` | The sealed holdout, its protocol and its digests |
| `scripts/evaluation/gaming-semantic-corpus.mjs` | Compares corpus receipts |
| `scripts/live-validation-semantic-evidence.mjs` | The live plan and its provider-free rehearsal |
