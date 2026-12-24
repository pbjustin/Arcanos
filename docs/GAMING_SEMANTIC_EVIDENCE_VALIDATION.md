# Gaming semantic evidence validation

`gaming-semantic-evidence/v4` decides what may be delivered of a Gaming answer
that rests on acquired evidence. This page is its design contract and threat
model.
[Gaming guide assistance](GAMING_GUIDE_ASSISTANCE.md) governs the request flow
around it, and [Gaming discovery recovery](GAMING_DISCOVERY_RECOVERY.md)
governs recovery.

The rule is: models read meaning, the backend checks integrity, and the
backend decides delivery, statement by statement. No single model reply is
enough for a statement, and a failed reply never leads to a weaker check.

The behavior described here has been tested with authored fixtures and
simulated models. No live model has been measured with it. The
[Stage 1 audit](audits/gaming/2026-12-23/semantic-reviewer-case-analysis.md)
and the [paired retest audit](audits/gaming/2026-12-23/semantic-reviewer-retest-comparison.md)
record two live runs of the previous contract. The
[architecture audit](audits/gaming/2026-12-23/validation-architecture-remediation.md)
explains what they showed, what was changed for it, and how both runs come out
when their retained replies are read by the present rules.
Dated evidence, the inventory of validators and the migration ledger are under
[audits](audits/gaming/2026-12-21/semantic-evidence-validation/).

## In short

For a `guide`, `build` or `meta` question that rests on acquired pages, the
backend

1. selects whole passages from the sources that pass admission,
2. asks an audit model to read them for the question, before an answer exists:
   what do they state, about what, under which conditions, and where do they
   disagree,
3. stops when they state no part of what is asked or are about something else,
4. lets Trinity write the answer from the sources that apply, with the
   conditions and disagreements that the reading found,
5. sends two more audit requests side by side: one judges every statement of
   the answer, the other looks for what is wrong with each clause of it,
6. refuses a reply that gets one of the backend's own items wrong, and decides
   each statement from the three replies, the evidence and the answer, and
7. delivers what holds, says what does not, or withholds the answer.

A procedure that the backend prints from a page goes through the same three
checks as prose. It is delivered as printed or not at all.

### Who does what

| Responsibility | Holder |
| --- | --- |
| Admission, provenance, revocation, applicability and freshness | Backend |
| The list of statements, clauses, question parts, evidence lines and conditions, each with an identifier | Backend |
| The text behind every identifier. No model copies a quotation, a title or a list | Backend |
| Whether a line states a statement, about the same thing, with the same meaning and conditions | Models |
| Who or what a line is about, what a pronoun in it stands for, and which lines disagree | Models, before an answer exists |
| Whether the replies, the places on the page, the subjects, the figures and the conditions fit together | Backend |
| What is delivered, and every notice in it | Backend |
| Phrasing, tone and layout of the final reply to the player | Frontend. It may add no fact, and it keeps every citation, condition and notice |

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

The first version of this contract still depended on form. A reviewer had to
copy the words that state a fact, name a comparison for each of five aspects
and account for every citation, and one slip withheld an answer that both
reviewers had found right. Replies now hold identifiers and one closed finding
for each statement. What the backend can look up is not asked for.

Word overlap still orders evidence and searches. Rules that read wording still
protect security, storage, freshness and explicit contradictions. The
[migration ledger](audits/gaming/2026-12-21/semantic-evidence-validation/migration-ledger.json)
lists every such rule with its responsibility, where it still acts and what
would remove it.

## The three checks

| | Evidence reading | Answer review | Counter-review |
| --- | --- | --- | --- |
| Format | `gaming_semantic_reading_v3` | `gaming_semantic_evidence_v4` | `gaming_semantic_counter_v3` |
| Sent | Before any writer request | After the answer is written | Beside the answer review |
| Judges | The question against the evidence | Every statement against the evidence | Every clause of every statement, starting from what the evidence says |
| Is told of the reading | | What the pages speak of, what a pronoun stands for, the conditions and the disagreements | The same, and beside each line what it is about |
| Is not told | Any answer | Where the reading found the answer, what it took each line to be about, and what it said about each page | The replies of the review, and where the reading found the answer |
| Items whose right reply the backend knows | An invented question and a page about something else | An invented statement, the denial of a sentence of the evidence and the same page | An invented claim, a plain sentence of the evidence and an invented part of the question |
| Output limit | 2,048 tokens | 2,560 tokens | 2,048 tokens |
| Time limit | 8,000 ms | 8,000 ms, shared with the counter-review | 8,000 ms, shared with the review |

Each is one stateless request to the routine CLEAR audit model through the
shared model policy: role `audit`, no reasoning effort, strict JSON schema
output, no tool, no search and no retry. All of them run inside the existing
pipeline deadline and never extend it. Everything a model reads is presented
as untrusted data.

The three are separate requests, see different things and are asked different
questions, so a mistake has to occur in the same place more than once before
an unsupported statement passes. They use the same model, so their mistakes can
still coincide. In both live runs of the previous contract they did so more
often than independent errors would. How often that happens now has to be
measured. See [what still rests on the models](#what-still-rests-on-the-models).

### Items with a known reply

Each request holds items that the backend added and whose right reply it
knows. They stand among the real ones. A model that gives every item the same
reply gets one of them wrong, and its whole reply is refused.

- An **invented** item names something that exists nowhere. Its name is
  derived from the binding of the request and occurs in no text shown, so the
  evidence is silent about it.
- A **contrast** is made from the evidence itself: one of its plain sentences,
  as it is or denied. It shares its words with the evidence, so a model that
  goes by familiar words fails it. Only a whole sentence without a negation or
  a condition is used, and only one that says by itself what it is about: read
  alone, "It runs on oil" is true of one thing and false of the next. Where
  the evidence holds none, that request has its invented item alone.
- The **page about something else** says that it is about another game. When
  the request names an exact version, it says that it describes another
  version of the same game.

These items detect a model that does not read. They cannot detect one that
reads and misjudges a single statement.

### Evidence reading

The backend numbers the evidence lines (`e1`, `e2`, ...) and splits the
question into segments. Lines that stand together in one paragraph, row or
list item of the page are shown together: without that, a rule of one item
reads like the next rule of the item above. For each source it also shows up to
seven lines from the page that say what it is about: its title, its first
heading, its opening and sentences that name a version. When the publisher's
release index proved the current version and the evidence applies to it, all
three requests carry that version as `currentVersion`, so that "the latest
patch" has a meaning.

```text
binding      copied exactly
sources[]    source, lines[], scope    APPLIES | OTHER_SUBJECT | OTHER_VERSION | NOT_STATED
things[]     thing, lines[]            who or what the page speaks of, with every line about it
refers[]     line, word, things[]      what "he", "it" or "the other" stands for in a line
requests[]   segment, asks, lines[], limits[] (line, words), status
                                       STATED | PARTLY | NOT_STATED | CONTEXT
conflicts[]  lines[]                   lines that cannot all be true
```

`asks` repeats words of the question. `lines` state the requested fact and
`limits` restrict it: a condition, exception, time, place, version or mode
without which it would mislead, in the words of the page.

`things` names what each line is about before an answer exists. It is what
catches a rule of one item in a statement about its neighbour. A name has to
stand in a page that applies, so no text of a model reaches a later request.

| Result | What follows |
| --- | --- |
| A source that applies states at least a part of the request | The writer is asked. Sources that do not apply are shown to nobody after this point and cannot be cited. While the workflow can still search, a part that is stated nowhere or only in part leads to another search first. |
| No part is stated | No answer is written. The unanswered parts are named in the existing discovery handoff (`QUESTION_COVERAGE_INSUFFICIENT`). |
| No source is about the request | The same handoff, with `evidenceSelected: false`. |
| Lines conflict about something the question asks | The conflict goes to the writer and to both reviews. An answer has to report every side. A reading that leaves out a page and still finds it in conflict contradicts itself: `CONTRADICTORY_EVIDENCE`. |
| A guide the player supplied does not apply or states nothing that is asked | No answer is written from other sources in its place. |
| No reply, a late reply or a malformed one | No answer is written. The request ends as a provider failure. |

The backend refuses a reading (`INVALID_READING`) when

- the schema, the binding, or the list of sources or segments does not match,
- a line identifier in a scope, a request or a conflict was never offered,
- a segment that ends in a question mark is only called `CONTEXT`, or nothing
  at all is called a request, or
- the invented question is `STATED`, or the page about something else is
  `APPLIES` (`READING_CONTROL`).

What the backend can supply by itself refuses nothing. Where the words of a
segment were not repeated as written, the segment speaks for itself. A segment
is known by its words where its id is missing. A line that describes a page is
passed over among the evidence, a restriction whose words were not copied is
its whole line, and a name that no page has is left out.

### Answer review

The backend, not a model, makes the list of statements. It splits the whole
answer on line breaks and sentence punctuation into units (`u1`, `u2`, ...),
so no assertion can escape by being left off a list. Headings, table rows,
list items and remarks in brackets are part of it. An invented statement is
added among them, and the denial of a sentence of the evidence after them.

```text
binding       copied exactly
pages[]       source, scope              APPLIES | OTHER_SUBJECT | OTHER_VERSION | NOT_STATED
units[]       unit, things[], lines[], finding
conditions[]  condition, units[], state  STATED | MISSING | NOT_NEEDED
parts[]       part, units[], state       ANSWERED | OPEN | ASKS_NOTHING
stray[]       units that have no place in this answer
```

| Finding | Meaning |
| --- | --- |
| `SUPPORTED` | The lines state every assertion of it, or it follows from them without a guess, about the same thing, with the same meaning and no wider |
| `OTHER_THING` | The lines state it of something else |
| `REVERSED` | They state the opposite, or who does it to whom is the other way round |
| `OTHER_VALUE` | Another number, name, place or time |
| `CONDITION_MISSING` | It holds only under a condition that neither it nor a neighbour in the answer states |
| `TOO_BROAD` | It claims more cases, a longer time or more certainty |
| `PARTLY_STATED` | The lines state only a part of it |
| `UNCLEAR` | It or the lines can be read in two ways, and not both are supported |
| `NOT_STATED` | No line states it |

Both reviews get the same definition, which also says what does not change a
meaning: other words or order, active or passive voice, a number in words,
prose for a table or a list, a resolved pronoun, advice that only applies a
stated fact, and one relation told from its other side. The lines of a
statement can stand in several places and on several pages. No continuous
quotation is needed.

The reviewer also judges every page by itself, also those that the reading
left out, and is not told what the reading found. Every word of the question
stands in a part, so a request that the reading passed over is put before a
second model and a third.

A row is found by its identifier, or by the words of the item where a reply
repeats them in its place and no other item has the same. The order of the rows
says nothing, and a row for something that was never offered carries no weight.
A statement without exactly one row was not judged and does not hold.

### Counter-review

A model that is asked whether a fluent statement is supported tends to agree.
Two requests that see the same thing in the same way also make the same
mistake. The counter-review therefore differs from the review in more than its
question:

- It receives the answer clause by clause, divided at its punctuation. A true
  half cannot carry a false one.
- Beside each line it is shown what the reading took that line to be about. A
  rule of one item that the answer gives to another stands under its own name.
- It writes down what the lines say, with a name for every "it", "he" or
  "they", before it compares. What it writes is read by nobody.
- It asks about a condition from the side of a reader for whom it does not
  hold.

```text
binding       copied exactly
claims[]      claim, lines[], says, finding    the findings of the answer review
conditions[]  condition, claims[], state       STATED | MISSING | NOT_NEEDED
open[]        the parts of the question that no claim answers
```

An earlier version asked about the denial of every statement. In the first
live run every false alarm of that request but a few stood on a statement that
itself holds a negation, so its denial denied a denial. Claims are now shown as
the answer has them.

The invented claim must not be `SUPPORTED`, the plain sentence of the evidence
must be, and the invented part of the question must be among those that are
open.

### What the backend decides

Each statement is decided by itself. Both reviews have to find it `SUPPORTED`,
and every check has to pass. No check can be outvoted, and no count, share or
score is computed.

| Check of a statement | Failure |
| --- | --- |
| Both reviews judged it, the counter-review in every clause | `NOT_JUDGED` |
| Neither review objects | the finding |
| Each review names 1 to 24 lines that exist and belong to a source that its block cites. Only a condition may come from another page. | `MISSING_EVIDENCE`, `REFERENCE_LIMIT`, `UNKNOWN_EVIDENCE`, `WRONG_CITED_SOURCE` |
| Both reviews name evidence in the same place of the page, or in two places that the reading tied to the question | `OTHER_EVIDENCE` |
| It claims nothing that a notice of this service leaves open, such as that a guide holds for the current release | `NOTICE_EXCEEDED` |
| Every page it rests on is about the request for the review as well | `READING_DISAGREES` |
| Where the review takes it for the answer to a request, it rests on the place where the reading found that answer | `READING_DISAGREES` |
| Its lines are about what it speaks of. The reading says what each line is about, and the review and the names in the statement say what the statement speaks of. A line about something else counts only where another line of the statement connects the two and the reading tied it to the question. | `OTHER_SUBJECT_EVIDENCE` |
| Where nothing says what a line is about, it stands in a paragraph that the reading tied to the question, or opens its own | `UNANCHORED_EVIDENCE_JOIN` |
| In a restricted guide it rests on a page that the reading used. Where the player asked for no or few spoilers, it rests on a line that the reading listed. | `BEYOND_REQUEST` |
| Every figure it writes in digits is stated by its lines, their headings or the request | `NUMERIC_MISMATCH` |
| In a restricted guide the review does not find that it has no place in the answer | `STRAY` |
| Where its lines conflict with others, statements that hold give every side between them, each in a clause of its own and with the figure that sets the side apart. A conflict without figures is always given in the words of the pages. | `CONFLICT_HIDDEN` |

These questions are separate from whether a statement is true:

| Question | Decided by |
| --- | --- |
| Is a condition of the asked facts kept? | Both reviews find it in a statement that holds and speaks of the same thing. Or both find it needless, and it does not stand in a paragraph of the page that the answer rests on. |
| Is a part of the question answered? | The review names a statement that holds for it. A part that the reading found stated nowhere or in part, that the counter-review finds unanswered, or that the review has no row for, is never fully answered. |
| Is a true statement wanted? | Its own finding (`STRAY`). It is no reason to doubt it or its neighbours. |

An answer is **accepted** when every statement holds, every part is answered,
every condition is kept, every conflict is reported from all sides and no page
is in dispute. What is delivered of any other answer does not change that: the
judgment `status` says what became of the answer as it was written, and
`outcome` what was delivered.

| Refused whole | Failure |
| --- | --- |
| A reply that breaks the strict schema or carries another binding | `VERDICT_SCHEMA`, `BINDING_MISMATCH`, `COUNTER_SCHEMA`, `COUNTER_BINDING` |
| A reply that gets an item wrong whose finding the backend knows, or leaves it out | `UNIT_INVENTORY`, `CONTROL_SUPPORTED`, `CONTRAST_SUPPORTED`, `PAGE_CONTROL`, `COUNTER_CONTROL` |
| An answer when either reply is missing or late | `AUDIT_UNAVAILABLE` |
| An answer when the review finds that a page applies which the reading left out. Nobody was shown what it says. | `READING_DISAGREES` |

Unavailable audits report the audit role and a closed failure category, such
as a deadline or invalid response. The diagnostic carries no response text.

These checks compare identifiers, places on the page, names and figures. They
do not establish that a line entails a statement, and a valid identifier is
not proof that it does. That judgment is the models'.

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
change to the answer, the sources or the assessment voids it. The approval is
of the text that is delivered. The binding beside it says whether the answer
was accepted as it was written, so a partial delivery cannot be counted as an
approved answer.

## What is delivered

The backend composes the delivered text from the decision. No model writes,
repairs or approves it, and nothing is generated again.

| Outcome | When | Public result |
| --- | --- | --- |
| `VERIFIED` | Every requested fact is given and holds. At most a true remark that nobody asked for was left out. | `ACCEPTED_EVIDENCE` |
| `QUALIFIED` | The same, with a limit that the server states: how current the pages are, a condition of the page that the answer left out, or sources that disagree | `ACCEPTED_EVIDENCE`, with the limit in the answer |
| `PARTIAL` | The statements that hold, and a notice that something was left out or which part of the question stays open | `ACCEPTED_PARTIAL_EVIDENCE` |
| `WITHHELD` | Nothing. No statement answers a part of the question, or what is left cannot be delivered without misleading. | As before. See [outcomes](#outcomes). |

A delivered text holds three things and nothing else: statements of the answer
that both reviews and every check uphold, whole sentences of a cited page that
the backend prints itself and marks as such, and server notices from a closed
set. The backend takes the finished text apart again and compares it with that
list. If anything else is in it, nothing is delivered.

**Leaving a statement out.**

- A statement that points back to one that is gone goes with it, unless it
  names its subject or the statement before it speaks of the same thing.
- A heading, a lead-in line, a parent item and the column names of a table take
  the statements under them along when they do not hold themselves.
- The steps of a procedure are delivered whole or not at all, in one paragraph
  or in several. Numbers, letters or words such as "then" mark them. A step
  that both reviews find stated nowhere can go alone, unless it is numbered.
- A block keeps only the citations of pages that both reviews name for what is
  left in it.
- A paragraph of running text that cites nothing is not sent to the reviews
  and is left out. An uncited list item still withholds the answer, because
  a list without one of its items looks complete.

**Words of the page.** The backend prints them in three cases, each as "The
source states: …" with its citation and at most four times:

- a condition of the asked facts that the reviews did not both find in the
  answer. Where the page gives it in one paragraph with the fact and no review
  finds it in the answer, the words of the page take the place of the
  statement: it can have left the condition out or denied it. Otherwise they
  stand beside it.
- what the page says where a sentence was removed beside one that stays,
  because the removed sentence may have limited it, and where a sentence that
  holds went only because the one before it did, and
- both sides of a conflict, with the date and version of each page, the
  publisher first. The text says that the sources disagree and that it is not
  established which one applies. The server does not choose.

They are printed from the beginning of their paragraph, so that they say what
they are about, with a mark for every omission. A line is printed for a
removed sentence only when an objection or a second judgment names it. The
word of one review that relied on it is not enough: the line can be a text
that tells a model what to write. No line is printed from a page that the
review does not find to apply. A sentence in which a page calls itself up
to date is never printed.

**What a partial delivery is not.** It never follows from an invalid or
missing reply, a source that failed admission, or a page whose scope is in
dispute. An unsupported statement is not delivered with a warning: it is not
delivered. The answer as written keeps its own status, and the evaluation
tools count accepted answers and partial deliveries apart.

**Completeness.** A part of the question that no upheld statement answers is
named in the answer and in `missingCoverage`. Where the reading or the
counter-review does not agree that the question is covered, the answer says
that the cited sources may cover it only in part, with
`coverageSatisfied: false` and `gapAssessmentStatus: unknown`. The two others
do not outvote it.

**What the frontend may do.** It may change tone and layout. The delivered
text is what was approved. A sentence that a client adds or changes has no
approval, so it must keep the facts, citations, conditions, printed passages
and notices, and may not fill a named gap from its own knowledge.

## Freshness and uncertainty

The age of a page is no reason to refuse it and no reason to say that it still
holds. No age limit exists. What the reader is told is what was checked.

| State of the guidance | Delivery |
| --- | --- |
| Current, and verified for the current release | Normal |
| Older, and it says itself that it also holds for the verified current release | Normal, with the version it was written for |
| Older, and the publisher's notes that this request acquired change nothing in the answer | Qualified. The answer names the notes that were compared and says that other updates were not checked. |
| Older, and nobody knows whether it still holds | Qualified, with the existing notice of source dates and versions |
| Known to be superseded | Qualified. The answer says that the guidance is out of date and that it is not established for the current patch. |
| Two pages disagree | The disagreement is reported with dates and versions |
| The request insists on the current release and only older guidance was found | No answer. The result says that older guidance exists, for which version and from when, and that it was not used. |

The publisher's notes are shown to both reviews as text that can restrict an
answer and supports nothing. A statement that they change is left out, and the
older page's words are not printed in its place. A notice names notes only
when both reviews were shown them whole.

A sentence that calls a guide, a build or the advice current, up to date or
verified for the latest patch claims what no page can settle. It is refused by
a backend rule whatever the reviews find, and the rest of the answer stays.
Finding no newer guide is never reported as a finding about the game.

An answer that says itself when its source was published, updated or read is
withheld whole, unless a line it cites prints that. The server states what is
known about a source. An answer that invents some of it is wrong about where
it comes from.

Typed facts are stricter. Tables or labelled values of two pages that
contradict each other, and contradictory metadata of the publisher, still end
the request before an answer is written (`CONTRADICTORY_EVIDENCE`,
`CONFLICTING_CURRENTNESS`).

## Delivery lanes

Every answer leaves through one of these lanes.

| Lane | When | Why its facts can be trusted | Model requests |
| --- | --- | --- | --- |
| Reviewed prose | `guide`, `build` and `meta` answers that a model writes from acquired evidence, on the direct route and on hybrid v1 and v2 | The three checks agree on each delivered statement and every backend check passes | Reading, writer stages, review and counter-review |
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

When a request fails, is late, is malformed or cannot be sent, the answer is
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

Prose is delivered statement by statement. While the workflow can still
search, a page that answers one of two questions leads to a search for the
other. When no search is left, the answer to the first is delivered and the
second is named. What a renderer prints is delivered whole or not at all.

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
  contradicts a statement, that statement is refused. The publisher's notes
  for another release share this room.
- Where the pages hold more than that, the answer carries a server notice: "A
  page that this answer rests on is longer than the part that was read. It can
  state conditions that this answer does not mention."

Neither the reading nor the writer has this text. A statement that it
restricts is therefore left out and not completed.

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
  beside a notice about version or currentness. A sentence that fails it is
  refused by itself.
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

The writer is told to leave out what the sources do not answer, to add no
remark of its own, and to name in a sentence what it is about when the
sentence before it speaks of something else. It is given the conditions and the
disagreements that the reading found, in the words of the pages, and has to
state each condition beside the fact it limits and what each side of a
disagreement says.

## Outcomes

The hybrid result has no field for a verdict. Results are projected onto the
existing fields.

| Result | Public result |
| --- | --- |
| The whole answer holds, with or without a limit that the server states | `answer_ready` with `ACCEPTED_EVIDENCE` |
| A part of the answer holds and answers a part of the question | `answer_ready` with `ACCEPTED_PARTIAL_EVIDENCE`. An open part stands in `missingCoverage`, with `coverageSatisfied: false`. |
| The reading finds a part of the question unanswered, and a search is left | The existing discovery handoff with `QUESTION_COVERAGE_INSUFFICIENT` and the unanswered parts, within the existing recovery budget |
| The evidence answers no part of it | The same handoff |
| The evidence is about something else | The same handoff with `evidenceSelected: false` |
| A supplied guide is about something else | The handoff with `REQUIRED_SUPPLIED_GUIDE_NOT_SELECTED` |
| The reading contradicts itself, or typed facts contradict each other | The handoff with `CONTRADICTORY_EVIDENCE` |
| No statement that holds answers anything | Withheld: `INVALID_GENERATED_ANSWER`, `nextAction: stop` |
| No usable reply to the review or the counter-review | Withheld, the same result |
| No usable reply to the reading | `GENERATION_UNAVAILABLE`. No writer request is made. |
| No time left before the reading | The existing timeout outcome |

Hybrid v1 keeps its existing mapping for a withheld answer,
`GENERATION_UNAVAILABLE`, and has no reason of its own for a partial one: the
notices in the answer say what is missing.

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
| Output of a reading, a review and a counter-review | 2,048, 2,560 and 2,048 tokens |
| Question | 4,000 characters, 11 segments and the control, 16 requests |
| Evidence | 8 records from 8 sources, 64 passages, 256 lines, 8,000 characters a passage, 32,000 in all |
| Named by a reading | 32 things, 24 pronouns, 8 conflicts |
| Answer | 12,000 characters, 24 cited blocks, 46 units and the two of the backend. A counter-review has at most 28 clauses, or one for each unit where there are more. |
| Lines in one row | 48 for a request, 8 restrictions, 24 for a unit or a claim |
| Printed by the backend | 4 passages. One above 400 characters is shortened to its first line and those that count. One that is still above 700 withholds the answer. |
| Hybrid v2 recovery | 2 discovery rounds, 6 URLs, 3 candidates a submission, unchanged |

A reviewed answer costs six model requests: one reading, three writer stages,
the review and the counter-review. When the reading finds that the evidence
does not answer the question, the request costs one instead of four. The
review could use 4,096 tokens before. A row now holds identifiers and one
finding, and the largest reply of the benchmark is estimated at 240 tokens.

## Observability

Log events carry closed codes, counts and positions. They never carry a
question, passage, answer, quotation or binding.

| Event | Fields |
| --- | --- |
| `gaming.semantic_lane.entered` | Why the request came: `ELIGIBLE_REQUEST`, `QUESTION_COVERAGE_INSUFFICIENT`, `CLAIM_SUPPORT_PENDING` or `CLOSED_SELECTION_UNAVAILABLE` |
| `gaming.semantic_lane.unavailable` | `LEGACY_MODE`, `CLOSED_CONTRACT_REQUEST` or `NO_WHOLE_EVIDENCE` |
| `gaming.semantic_lane.returned` | `NO_REVIEWABLE_EVIDENCE` or `NO_GAMEPLAY_EVIDENCE` |
| `gaming.evidence_reading.completed` | `status` (`STATED`, `NOT_STATED`, `OUT_OF_SCOPE`, `CONFLICTING`, `INVALID_READING`, `NOT_ASSESSED` or `UNAVAILABLE`), the time allowed, the number of sources left out and the closed reason of a refusal |
| `gaming.evidence_judge.completed` | `status` of the answer as written and `outcome` of the delivery, the time allowed, the closed reason with the judgment it comes from, the position of the first statement refused, how many statements there were and how many hold (`statements`, `upheld`), how many were left out and how many passages printed (`removedStatements`, `printedStatements`), and the number of unanswered parts |
| `gaming.evidence_judge.unavailable` | The request format and `no_budget`, `timeout`, `invalid_response` or `provider_error`, for all three requests |
| `gaming.evidence_validation.legacy` | `LEGACY_MODE`, for each answer that the rollback mode decides |

`NOT_ASSESSED` means that a request was not sent. Its reason is
`EVIDENCE_SCOPE` (an admission gate is open or the evidence cannot be shown
whole), `READING_MISSING`, `CITATION_FORM` (nothing cites a source, or text
stands behind the last source number of a paragraph, or a list item has none),
`CITATION_SCOPE` (a cited source offered no evidence, or a supplied guide is
not cited), `SUPPLIED_GUIDE_MISSING`, `REVIEW_LIMITS` or `NO_TIME`.
`UNCITED_TEXT` means that a paragraph without a citation was left out before
the reviews, and `DELIVERY_CHECK` that an accepted answer did not pass the
comparison of the finished text.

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
| A page tells a model what to do | The instruction filter rejects such text before admission, also in titles, headings and scope lines. Everything is presented as data. A line that only instructs supports nothing. No free text of a reply is shown to anyone, a reader or a later model, except a name that stands in the page. A line that one review alone believed is not printed. |
| A page claims that this service did or saw something | A sentence that names the service rejects the output. One in the first person does as well, unless a line it cites prints the same act. The reviewers are told that no line supports any claim about this service. |
| A model approves everything it is shown | Its control is approved too, and the reply is refused. |
| A model approves one wrong statement | The counter-review has to miss it as well, and the lines have to be about what the statement speaks of. Figures and restrictions are checked by the backend. |
| Two requests to one model make the same mistake | They see different things and are asked differently: a statement and its clauses, with and without word of what each line is about. The reading said what a line is about before the answer existed. This lowers the chance and does not remove it. |
| A fact about one thing is given to its neighbour | `OTHER_SUBJECT_EVIDENCE`, from the names of the reading, and `UNANCHORED_EVIDENCE_JOIN` where nothing says what a line is about |
| A sentence with a true half and a false one | The counter-review judges each clause, and one that does not hold refuses the sentence |
| A supported neighbour hides an unsupported statement | Each statement is decided by itself. No share is computed. |
| Leaving a statement out changes what the rest says | See [what is delivered](#what-is-delivered). Where that cannot be excluded, nothing is delivered. |
| A model calls a request "context", or leaves it out | A segment that ends in a question mark cannot be context. The backend puts every word that no request repeats before the reviewer, which has to judge each part. |
| The closed renderer prints genuine text that answers something else, or half of the answer | The reading has to list the printed lines for the question, and every line and restriction it lists has to be printed. |
| The reasoning model adds a remark below a printed patch report | Only the text that the server printed and its closed notices are delivered. |
| A model cites a valid line that does not state the claim | The counter-review has to name evidence in the same place for every clause. That the line entails the clause is a judgment of both models, and no backend check replaces it. |
| The writer adds an assertion and hopes that nobody lists it | The backend splits the whole answer into units. |
| The writer invents a citation, or cites a source that does not apply | Rejected before the review (`CITATION_FORM`, `CITATION_SCOPE`). |
| A number is altered | `NUMERIC_MISMATCH` for digits, and the models for numbers in words. |
| A condition, limit or version is dropped | The reading lists restrictions before an answer exists. Both reviews have to find each in a statement that holds, or the backend prints the words of the page. |
| Old guidance is passed off as current | A backend rule refuses the sentence. The notices come from the server. |
| A page about another game or version is argued into support | Explicit contradictions are rejected at admission. The reading leaves out sources that do not apply, and a pending source needs a line that names the game. |
| A pending source reaches storage | It is never eligible for storage, retention or a cache. |
| An approval is reused for other text or evidence | The proof is process-local and bound to a fingerprint that is computed again at delivery. |
| A model is unavailable, slow or malformed | The answer is withheld. One request each, no retry, inside the existing deadline. |
| A caller drives up spending | The reading stops requests that the evidence cannot answer before the writer. There is no retry and no added recovery round, and the shared admission boundary is unchanged. |

## What still rests on the models

The backend cannot establish by itself that a passage entails a sentence. It
relies on the models for

- whether a line states what a statement says, in other words,
- what a line is about, and what a pronoun in it stands for,
- which lines restrict a fact,
- whether two lines contradict each other in meaning,
- whether a page is about the requested game, edition or version, where no rule
  confirms or contradicts it, and
- which parts of a question ask for something, unless they end in a question
  mark.

An unsupported statement is delivered when all of these happen for the same
statement: both reviews find it supported, both name lines in the same place of
a page that it cites, and those lines are about what the statement speaks of,
or the reading did not say what they are about. A wrong figure in digits, an
unknown or uncited line, a changed citation, a line that the reading gave to
something else and a restriction that the reading listed are caught without
another model.

In the two live runs of the previous contract both reviews together upheld 15
of 70 and 14 of 69 unsupported statements that reached them. Its backend checks
stopped those, some of them by rules that also stopped right answers. Two of
the 98 unsupported answers would be accepted by the present rules on the old
replies, because these hold no answer to the questions that are new: whose
rule a line is, who does what to whom, and which condition is stated where.
Only another live run can show whether the new questions get right answers.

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
| Both reviews | 40 | 14 | 15 |
| All three | 89 | 35 | 42 |

One careless model is absorbed, and so is a careless reading beside one
careless review. The one case in the table has a second careless review by its
own fixture. Two reviews that miss the same thing are not absorbed. All three
are the same routine audit model, so their errors can agree.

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
| A figure that the answer computes | Digits | The statement is left out | The backend cannot tell a right sum from a wrong one. |
| A claim that a guide or build is current | Fixed phrases in the answer | A sentence that only sounds like one is left out | No page can settle it, so no model may. |
| Spoiler limits in a guide | Not words: the review says whether each statement belongs to the answer | A sentence that it calls unasked is left out | A later turn of the story is true and still unwanted. |

## Known limitations

- **No live measurement.** The present prompts, formats and rules have never
  been answered by the live audit model. The two live runs measured the
  previous contract and failed its gates. What their replies give under the
  present rules is a replay, not a result.
- **One model behind three requests.** The requests differ, and their errors
  can still agree. Two of the 98 unsupported benchmark answers pass the present
  rules on the old replies.
- A statement can be delivered beside the words of the page that restrict it,
  where one review finds the restriction in it and the other finds it
  needless, or where the page gives the restriction in another paragraph. The
  answer as written is not accepted.
- Steps in plain bullets, without a number or a word of order, are not known as
  steps. One of them can be left out, with a notice.
- A restriction or a conflict that only the reading reports is printed in the
  words of the page, also when both reviews find it needless.
- Hybrid v1 and the direct route have no field for a partial answer. Only the
  notices in the text say that something is missing.
- Of the 245 wording rules of the ledger that could act on hybrid v2 at the
  previous head, 220 no longer refuse a supported answer, 12 are deliberate
  controls, 4 wait for the operator's decision and 9 remain. The table above
  describes them. The direct route, hybrid v1 and `legacy` keep their rules.
- Tables and labelled values of two pages that contradict each other end the
  request before an answer is written. They are not reported as a disagreement.
- A stored page that shares no word with the question is not found.
- A table whose cells have no certain place, or whose section, caption or
  headings do not fit beside its rows, is not laid out. Its facts are missing.
- A page that names its game nowhere near its beginning is rejected.
- A phrase such as "reveal the secret" rejects a whole page. This is a security
  control and was not changed.
- A sum that the answer computes from two stated numbers is left out.
- A bracketed number in a sentence ("Press [1]") is taken for a citation.
- Without a word about spoilers, a true sentence that was not asked for is
  delivered in a guide, also one about a later event.

## Shared contract

`src/shared/evidence/` holds the parts that are not about games.

| File | Holds |
| --- | --- |
| `semanticReading.ts` | The inventory of lines, the evidence reading and its checks |
| `semanticEvidence.ts` | The units, the answer review, and the reading of its reply |
| `semanticCounterReview.ts` | The clauses, the counter-review, and the reading of its reply |
| `semanticDecision.ts` | The decision about every statement, condition, part and conflict |
| `semanticControls.ts` | The items whose right reply the backend knows |
| `semanticFigures.ts`, `semanticText.ts` | Numbers and versions as values, and text split on structure |

They import nothing from Gaming and could serve another module. Only Gaming
uses them. Core, Tutor and Backstage Booker do not. What is delivered of a
decision is composed by `src/services/gamingAnswerDelivery.ts`.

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
| `tests/semantic-reading.test.ts`, `tests/semantic-evidence.test.ts`, `tests/semantic-counter-review.test.ts`, `tests/semantic-decision.test.ts` | The shared contract |
| `tests/gaming-evidence-judge.test.ts`, `tests/gaming-judge-pipeline.test.ts` | The Gaming checks, proofs and pipeline |
| `tests/gaming-answer-delivery.test.ts` | What is delivered, and a seeded search for a text that holds anything else |
| `tests/gaming-paraphrase-invariance.test.ts` | One fact in many forms gets one decision, and a changed fact in the same form another |
| `tests/gaming-claim-binding.adversarial.test.ts`, `tests/gaming-reviewer-subject-binding.test.ts` | Facts given to the wrong thing, joined, stripped of a condition or taken from another page, in well-formed replies of two models that agree |
| `tests/gaming-freshness-policy.test.ts` | Each state of old guidance, from acquisition to the delivered text |
| `tests/gaming-evidence-admission.test.ts` | Pending pages, records and labels, and that none is stored |
| `tests/gaming-wording-*.test.ts` | Each wording cause with the page or answer that it was there to stop |
| `tests/gaming-semantic-invariance.integration.test.ts` | 405 cases in six games. `ARCANOS_SEMANTIC_CORPUS_SET` selects another set: `holdout` has 119 cases in eight others, `blind-a` and `blind-b` are the halves of the sealed holdout with 72 each, and `wording` has 116 requests that wording rules stopped, each beside one they let through |
| `tests/testUtils/semanticBlindHoldout/` | The sealed holdout, its protocol and its digests |
| `scripts/evaluation/gaming-semantic-corpus.mjs` | Compares corpus receipts. Accepted answers and partial deliveries are counted apart. |
| `scripts/live-validation-semantic-evidence.mjs` | The live plan and its provider-free rehearsal |
