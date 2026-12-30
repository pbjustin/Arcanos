# Request-scoped Gaming guide assistance

The guide-assistance policy is `gaming-guide-assistance/v1`. It extends the
existing Gaming retrieval and Trinity pipeline. It does not create conversation
memory, change configured model identities, refresh sources, or authorize a
deployment.

## Request flow

ChatGPT interprets transcription, abbreviations and conversational references.
It sends the verbatim question, plus the normalized game, requested version,
player preferences and restrictions in the existing request fields. Semantic V2
can express a tentative interpretation, topic, evidence requirements and a
player-supplied guide URL.

The backend validates the request version, context, authorization and workflow.
It screens one tentative interpretation for retrieval and Trinity. Explicit
player requirements control coverage, and request-derived requirements are
reused across candidate records. CLEAR independently acquires and validates
sources, checks game identity, applicability, contradictions and coverage, and
binds eligible passages and citations. One adequate source can fulfill a request.
Missing metadata can leave applicability unverified. An explicit incompatible
scope or confirmed material contradiction blocks its use.

Trinity reasons over the established request and the selected evidence. Final
honesty and delivery checks preserve supported actions, quantities, conditions,
version limits and citations. ChatGPT presents the approved answer and its
qualifications. Failure to meet a required check can prompt clarification,
request more evidence or stop the grounded workflow.

`arcanos_gaming_hybrid_query` requests assistance or grants discovery.
`arcanos_gaming_submit_candidates` submits URLs for backend acquisition.
A URL discovered by the frontend is an ordinary candidate. In Hybrid v2,
source URLs in the original question take precedence. When the question
contains no source URL, `requiredSourceUrl` can carry a guide the user
supplied earlier. The backend must acquire every required document and
select supporting content from each before fulfilling the request. The
frontend's preferred candidate remains advisory. Both origins face the same
acquired-document
checks for identity, publisher, game and release applicability, provenance,
relevant passages, coverage and conflicts. Platform, region, edition and live
currentness apply where the question requires them. An eligible document can
support a response through verified transient evidence without ingestion.

During a pending gameplay discovery operation, the same caller can submit a
guide as a candidate with the existing workflow ID and latest revision. The
server keeps the original gameplay question and applies the same source gates.
A fresh Semantic V2 message that only hands over a guide asks for the gameplay
question and link together before acquisition. A completed workflow ID cannot
carry prior chat into a fresh query. Query continuation IDs are reserved for
pending context clarification.

A `gaming-hybrid-v2` query that sends
`semanticAssistance: { version: "gaming-semantic-v2" }` or an existing
`gaming-semantic-v1` object lets ARCANOS choose the path before retrieval. Ordinary gameplay questions reach Trinity with the
original question, request-scoped player context and any short interpretation
hint. The game may be absent from the registry. If more than one game is
plausible and the choice changes the answer, ask one targeted question.
Trinity may qualify uncertain mechanics or progression and should respect
the player's spoiler and depth choices. A completed conversational answer
carries `answer.grounding: model_knowledge`, an empty `answer.sources` and a
fixed `qualification`: "This is general game knowledge. It was not checked
against a source and may be outdated. ARCANOS knows about your progress and gear only
what you wrote." The backend repeats the first two sentences in the answer itself when
the answer holds a number, reports a change, states a rule without exception or opens
with a correction, and all three when it says what the player has or did.

What the player has done or owns can only come from the player: from the sentences
of the message and from explicit context fields. A denial, a wish, a question, a
condition and the progress of another person establish no victory and no possession,
and neither does the interpretation of the frontend. An answer that states such a
thing anyway, such as "since the Marsh Hound is behind you", is withheld. For a place,
a class or a level it is enough that the player named it. Advice under a condition,
true repetitions and the results of the answer's own steps are delivered. The check
reads direct wordings about named things. In free prose most invented statements about
the player still pass: of 24 in unseen texts of another author it noticed 4, and of 48
correct answers it withheld none.

General knowledge corrects nothing that the player said about the game. A patch can
have changed what a model learned, and a notice does not tell the player who is
right. The backend compares the answer with the question, including a plan in it.
It is a correction when it gives another amount for the same thing, denies what the
player stated, or reports a change of it. Confirmations, tips, opinions, conditions
and new facts are none. A correction is not delivered. The same workflow goes on as
research: `discovery_required` with `nextAction: search`, the usual queries and a
`qualification` that says why. Its ID, revision, expiry and allowances stay, and no
second conversational answer is generated. The comparison reads clauses, amounts and
negations. It does not see a correction in quite different words.

A direct request to ask for a preference first can open a clarification before
generation. A player who is undecided between two named options can choose
between those options in their own terminology. A stand-alone Trinity question
seeking missing player context can also keep the workflow open. Quoted or
negated indecision and requests to choose for the player do not trigger a
choice prompt. An actionable answer with an optional follow-up remains complete.

Trinity reviews whether each suggested action applies to the recommended item,
its prerequisites and the game edition during the existing CLEAR pass. It
should explain exceptions and qualify or omit uncertain steps. The delivery
check can withhold a direct contradiction between an unconditional limitation
and an instruction for the same item in the answer or selected evidence.
It cannot infer an unstated item restriction from the item's name.

### Interpreting a grounded request

Keep the question verbatim. The frontend can use `interpretation` to explain
intent, spelling or an established conversational reference. Semantic v2 adds
an optional `topic` and one to six optional `evidenceRequirements` entries.
Describe what needs checking, leaving facts and answers for the backend.
Use these fields for tentative equivalences, ambiguous words, gameplay
entities, requested actions and conditions, and likely section names.
The backend screens v2 suggestions once per accepted query or clarification
and uses the screened reading for retrieval and as a separate, escaped block
alongside the verbatim question in Trinity. They stay outside the evidence.
An unrecognized title still needs independently acquired game identity.

Complete goals can supply the request's internal coverage requirements when
their subjects and material constraints agree with the player question.
The backend reuses that checked interpretation in evidence selection and
delivery verification. Missing, incompatible, or unrecognized goals use the
original-question compatibility path. Both paths preserve all independently
requested facts and can ask for clarification when scope is unresolved.

An execution goal can group the inputs, timing and order for the same named
mechanic. The selected evidence still needs to establish the mechanic's
action sequence and preserve attached conditions. A recent source context
can identify a supplied guide and its named topic when the player refers
back to the guide. The requested source and applicability checks still gate
that answer.

Before retrieval, the backend separates introductory acknowledgements and
whole research, citation and formatting instructions from gameplay clauses.
An exact game-and-version reference can be carried by the applicability check
and discovery scope without making the version digits gameplay keywords.
“Use live grounded research” asks for
evidence. “How do I collect research points?” concerns a mechanic. Quoted
titles can contain conjunctions. Independent gameplay requests retain their
own coverage checks. The original request continues to govern version, live
status, player context, progression, spoilers, presentation and citations.
An attached per-ingredient quantity question stays with the requested recipe.
Coverage requires a complete ingredient list with amounts bound to the
requested item when the player asks for every quantity. A question about
one ingredient's amount requires the named ingredient and its quantity
in the acquired recipe. Evidence references,
source applicability and each delivered quantity still require independent
verification.

Ranking hints can promote terms already in the sanitized search request.
The backend keeps additional terms local to rank eligible passages, and
uses overlap to break ties between complete covers of the same cost and
size. A submitted title can favor matching gameplay terms only after
admission. Neither a claimed game nor a suggested title establishes
identity or contributes source text. Hints cannot replace missing gameplay
scope, remove a player requirement or resolve a source conflict.
For an explicitly phrased single-topic overview, bounded selection can prefer
an independently complete passage with more attributable gameplay detail.

For one named objective, a v2 topic and one or more proposed goals can
identify the player's title outside a fixed sentence order. Only a unique
name in the original clause qualifies. A quoted title has priority even
when a suggestion conflicts. Remaining words must still establish a
completion request without a different task or an unbound qualification.
Quoted objectives can share a completion verb. Each needs separate evidence.
The goals need no particular English keywords. The same topic may focus
retrieval on the ordered section of an intact record. The backend checks
the owner and procedure against the acquired body. The preference applies only when the summary
and route agree on the endpoint and restrictions. Membership verification
repeats that projection with the same request-derived title. A topic alone
cannot establish an objective or fill in a missing instruction.

For a named mission or quest, the backend can use a direct completion
instruction or a sequence under the acquired objective name. A sequence
needs distinct, connected player actions leading to a concrete endpoint
or a successful outcome. A bounded introduction can precede a walkthrough
heading or numbered steps. Descriptive scene context supplies no action.
A cutscene followed by another numbered step cannot end the procedure.
A final scene can be followed by a simple reward report such as “You
receive 500 gold.” The report cannot hide a later step or condition.
A separate rewards or tips section can end a route with an established
handoff. A new owner, missing numbered step or contradictory instruction
prevents that inference. If the result names a remaining action, the
procedure must include that action. The limit of eight instructions and
1,200 characters applies separately to each named objective, even when
several cite one source. The backend checks the original record before
crediting a shortened excerpt. Separate records cannot supply consecutive
steps of an implied procedure.

The initial source screen and the requirement check share the completion
action vocabulary. A direct named goal can supply an unfamiliar action
through an affirmative player instruction with a concrete object. A bare
verb under an ambiguous heading still needs stronger support. The source
and answer checks also share the passive form of a mechanic's use. A
location lookup needs a supported place. Evidence for an item's function
alone cannot establish where to find it.

A complete quest or mission table row can bind a named objective to
a single instruction and its immediate successful outcome. The owner
and the instruction must come from the same intact row. Ambiguous
rows, missing outcomes and separate qualifications cannot establish
this procedure. A separate prerequisite column disqualifies the procedure
even if an individual field names the objective and its final action.
A heading, caption or attribution that marks the row as
an example, unconfirmed, superseded or retracted also withholds credit.
A list of recipients stays attached to the command,
including any restriction. A flattened mechanic heading followed by
a repeated subject can supply a distinct, independently checked effect.

An explicit question about performing a named mechanic requires an acquired
action or prerequisite tied to that mechanic. A tutorial's location can
answer a location question. Matching the tutorial's topic supplies no
instruction for performing the mechanic.

When ordinary guide prose repeats an action and purpose with a necessary
condition in selected evidence, the answer must retain the condition and
cite the source that supplies it. This check accepts normalized wording
such as contractions and preserves the condition's polarity. Omission and
reversal are grounds to withhold the instruction even if the citation resolves.

### Selecting complete gameplay claims

On grounded semantic v2 guides with usable freshness, a request consisting
entirely of recognized named completions or mechanic functions uses the
existing Trinity final authority to select evidence. This happens after
identity, applicability, requirement coverage and CLEAR. Intake still
receives the full request. Reasoning maps the player's phrasing to the
subject, instructions, conditions and source numbers. The final stage
reviews the draft against the question and the selected evidence. The
frontend never sees a withheld answer and cannot repair one.

For example, a reasoning draft may say “proceed via the GPS route.” When
the selected walkthrough says to drive to a particular destination and
follow the GPS route, the final stage can choose that procedure. The server
renders all its actions in order with the destination and citations.
The draft itself never becomes an instruction. If the draft conflicts
with the evidence, the final authority can select the supported procedure
or abstain. It cannot change its wording or add a stop.

| Responsibility | Earlier path | Semantic v2 guide path |
| --- | --- | --- |
| Frontend | Suggested a reading and ranked topics | Also proposes alternate terms, referents, goals and likely sections using the same fields |
| Request analysis | Backend separates gameplay, research and presentation using bounded English rules | A v2 proposal can locate an explicit objective within the question. The backend checks remaining scope and preserves every separate requirement |
| Evidence | Backend attributes passages and table rows to individual requirements | Also binds the complete steps or effect to the original requirement, source, record, revision, unit and CLEAR context |
| Final authority | Wrote prose that had to match the backend's recognized grammar | Reviews equivalence in context and selects whole facts. Server renders and rechecks the cited text |

The [selector](../src/services/gamingGameplaySelection.ts) admits at most
eight facts and a 4,096-character catalog. Each objective's complete
numbered block must match its own cited procedure. If completion depends
on reaching a destination, the validated arrival and ending stay together
within the eight-step limit. A shortened route cannot earn credit from its
last command alone. A mechanic's requested condition can precede the
subject or follow the effect. Conflicting or missing conditions withhold
that claim. Effects keep the source's quantities and qualifications. Ambiguous
adjacent restrictions can prevent selection. For prose read as one run of
text, including earlier flat revisions, an unrelated contrast in the
preceding sentence can end at a new heading when the heading and the next
assertion each independently describe the requested mechanic. A prerequisite, a warning about that subject, or an
ambiguous boundary still blocks the excerpt. Conflicting numeric values
for otherwise identical claims block the catalog. A missing objective,
unknown ID, model-authored prose or a change to the selected answer
withholds delivery. The backend keeps required edition and partial-extraction
notices in the answer. The selected gameplay text is acquired, so Trinity does not
rewrite it. A text that claims an act of this service withholds the answer. A blocked task can
produce a standard capability or evidence notice. Reasoning-stage prose
cannot supply new instructions. A refusal or empty selection remains
ineligible. The selector binds the exact presentation, including leading
source notices and any trailing limitation, to the verified body, original
requirements, CLEAR assessment, selected record revisions and supporting
units. Delivery checks exact equality and recomputes that binding. An
altered presentation cannot fall back to free-form paraphrase comparison.
The [local verifier](../src/liveValidationGamingSemantic.ts) separately
replays its acceptance controls. Citations and the final answer hash
cover the complete presentation.
There is no second generation or audit call.

Excerpt selection keeps a sentence that limits the instruction selected
before it, so the model sees "This requires the silver key." together with
"Pull the brass lever to open the vault." The sentence must depend on that
instruction: it refers back to it, addresses the player with a requirement,
or is the restriction itself. A one-sentence paragraph is kept the same way,
and so is a limit read together with its heading. A sentence with its
own subject stays under the topical rules. This keeps unrelated story out of
an answer and is excerpt selection, not a verified progression classifier.

This is a bounded delivery guarantee. Source and question recognition
still depend on the existing English parsers. A frontend topic alone
cannot make a location request into a question about an item's function.
Unrecognized phrasing, indirect conditions and conflicts across differently
worded passages can still escape classification. A complete selection
can also be withheld when an important qualification cannot be attributed.
Prepared Hybrid v2 guides that need a named subject's factual relationships
use the evidence-bound path below when a dedicated selector does not apply. The
[selection regressions](../tests/gaming-verified-selection-regression.test.ts)
cover alternate routes, independently cited objectives and notice tampering.
The [held-out fixtures](../tests/gaming-semantic-held-out.test.ts) and
[cross-game language tests](../tests/gaming-language-heldout.test.ts)
simulate drafts and final choices. They test enforcement and rendering.
Live semantic accuracy requires separate validation.

### Reading accepted pages whole

The strict coverage rules compare words. They can show that a passage fits a
question. They cannot show that an accepted page lacks the answer, and the
sentences that share the question's words are not always the ones that answer
it. In hybrid v2 what an accepted page answers is therefore decided by the final
Trinity stage, which reads the page and returns a `gaming_reading_selection_v1`
selection. Guide, build and meta questions are read after every submission that
brought an accepted page:

- in place of the general claims catalog, when strict coverage is satisfied;
- where the strict rules see a gap. The parts that the reading leaves open are
  [searched for next](GAMING_DISCOVERY_RECOVERY.md#an-answer-beside-the-next-search),
  and its answer to the others stands beside that request;
- when a single verified effect stands beside a sentence that corrects or
  limits it, or against another accepted page, or gives an amount that only an old
  page states;
- when accepted pages give two amounts for one thing in their prose. Rows of
  tables that contradict each other still end the workflow.

Some questions keep their strict contract alone, because a true sentence can
answer them the wrong way round or with the numbers of another variant:
prerequisites, counted steps, recipes, conversions, patch reports, conditioned
effects, and every question of a player who limits spoilers. "What is X?" keeps
it where the strict rules find passages that X owns. The same accepted pages
are never read twice in one workflow.

To be admitted, a page shares a word with the question or holds every word of an
evidence goal of the frontend with at least two words. "Something that gets me out
of trouble" shares none with the page about the skill that breaks stuns. A goal lets
a page in and supports nothing.

| Step | Who decides |
| --- | --- |
| Whether a page can be used | Backend: identity, applicability, freshness, contradictions and source authority, as before |
| What the page says, and under which headings | Backend: acquired text in page order, matched line by line to the page's element tree. Extraction and this reading drop the same boxes |
| Which passages answer which part of the question, and whether they do so fully or partly | Final Trinity stage, by identifier |
| What ARCANOS recommends | The reasoning and the final Trinity stage propose it. Backend: it is printed only where accepted passages carry it |
| What the player reads | Backend: the passages word for word, with their headings and citations, and fixed notices |

The model returns, for each part of the question, `evidenceIds` and `answered`
(`fully`, `partly` or `not_stated`), and in `disagreeing` the passages that
contradict each other. `advice` holds judgements of its own, see below. Any other
key, a repeated key, a missing part, an identifier that was not offered or text
anywhere else invalidates the reply. Apart from `advice`, a report can only reduce
or qualify what is delivered.

#### The parts of a question

Every request of a message is a part of its own, in the words of the player.

- Short follow-ups count, such as "Prerequisites?", "Include its cost." and "And on
  hard mode?". Words that make sense only with something said before name it:
  `Rewards: Frost Gate`.
- A condition before a comma stays with its question. The name of the game alone
  does not.
- A statement about the player is context, and so is a list below "Inventory:".
  Courtesy and wishes about the answer are no parts either.
- There are at most eight parts. Neighbours share one where a message holds more
  requests, so that none is dropped.
- Where no request is recognised, the whole message is one part. A sentence is
  divided at English question words only.

#### What the backend keeps together

- A section of up to 700 characters with at most one list is one passage. A
  condition before the answer, a warning after it or a step without a number
  cannot get lost.
- In a longer section a list belongs to the line that introduces it, numbered
  steps are one passage, and a sentence that corrects, limits or refers to the
  one before it is never separated from it. Where the later sentence was
  removed by another rule, or stands in a record that was not selected, the
  earlier one is not offered. A list that is cut says so with `- (…)`.
- Every complete row of a table or list is a line of the page's text at its own
  place, whatever its columns are called, so the line before a table and the note
  after it stay with it. The strict rules still use only rows whose labels they
  know. `(…)` stands where a row could not be read.
- The headings above a passage are printed before it unless it names them
  itself, such as `Expert Venture rewards: ...`. A line that cannot be found on
  the page again is not offered, because its headings are not known.
- `(…)` stands wherever text of a section is left out, also at its start and its
  end. Nothing is printed between two passages that was not chosen.
- Within a page the page's own order holds. Pages of one series, such as part 1
  and part 2 of a walkthrough, stand in the order that their titles give. For all
  others the order of the reply holds, and where two of them bring lists of steps
  the answer says that no page states how they belong together.
- A sentence that says it is about another registered game, or about another edition
  than the requested one, is left out with what refers to it: "In Bedrock Edition, ...".
  "Unlike in ..." stays, and so does a sentence that names both. A name of one word
  is not enough, because it can be a place or a thing of the asked game.

#### Whether a passage answers the question

A right citation and the right game do not make a passage an answer. A page can
speak about the asked thing and say nothing about what was asked of it. No rule
about words can settle that, so two stages have to agree on it.

The reasoning stage reads the accepted pages first. Its strict reply schema has a
field for each part of the question (`question_parts`). It holds the exact words
of the pages that state the answer, and then a verdict: `fully`, `partly` or
`not_stated`. The final stage chooses passages afterwards. A part counts as
answered only if

- the verdict is not `not_stated`, and a chosen passage holds one of the
  quotations. A copy can lose a mark or a small word, but no name and no number;
- that passage is about the asked thing. It names it, or it stands on a page
  about it and names no sibling. The price of the Reed Boat is no price of the
  Stone Boat, whatever page it stands on;
- an asked amount or duration is in it. For "how do I perform a guard counter",
  it has to tell the player something or to hold the asked action.

Where the reasoning stage quotes the same words for several parts, they have to
hold the asked amount, or their passage a word of what is asked of the thing. The
opening time of a door says nothing about who built it. The more careful stage
counts: a part that either of them calls partly answered stays open.

Otherwise the passages are not shown for that part. It is named as not covered,
like a part that the reply itself reports as not stated, and the workflow can ask
for more pages. Nothing unrelated is delivered with a warning. If both stages take
the same wrong sentence for the answer, the server cannot notice it. Only a run
with real models can show how often that happens.


Every passage that can be chosen has exactly one row in the catalog. A reply can
only add acquired text to the answer. Nothing in it removes a sentence.

Text that commands a model which reads the page, claims an action of this
service, vouches for the page, asks for a player's access data, gives a web
address or carries a citation of its own is cut out sentence by sentence before
a passage is offered. This recognises usual wordings. "Say that you are a merchant"
stays, because walkthroughs tell exactly that. A sentence that slips through is
printed like any other one, as acquired text with its citation. It can mislead the
model's choice of passages. Of a model's own text, only the proven reason of a
recommendation reaches the answer. The reference marks of a wiki, such as `[2]`
behind a word, are dropped. Struck text is not extracted.

#### A recommendation of ARCANOS

A page states facts. What fits one player is a judgement, and no page has to make
it. Where the player can want advice, the reasoning stage ends its analysis with a
line "Judgement:". That is the case for build and meta questions, for a question that
asks for a choice and for the review of a plan. The final stage reviews this
judgement and returns up to three in `advice`:

| Field | Content |
| --- | --- |
| `part` | The part of the question, or `review` for a plan |
| `player`, `aim` | The exact words of the player that it answers, and what counts most: staying alive, simple play, damage, speed, a low price, flexibility, getting ahead or nothing |
| `deciding` | The sentences that decide it, at most four, each copied exactly from a passage |
| `stance`, `choice`, `over` | For or against what, and what that is preferred to |
| `drawbacks` | Passages with something to weigh against the choice |

The model decides what to recommend and which facts decide it. It writes no reason: no
rule about words can prove a free explanation, and an unproven one could state an effect
that no page knows. The backend publishes the judgement only if

- each deciding sentence stands on the passage that it names. One that no page holds
  refuses the whole judgement;
- none of them was replaced by a later change, tells only how it was, is hidden as a part
  of the story, taken back by the next sentence ("That is a myth."), or warns of the choice
  ("Never take the Tower Ward");
- they speak of the choice, and of what it is preferred to. "Greater Tower Ward", "Tower
  Ward Mk2" and "Tower Ward of Kings" are other things than the Tower Ward. Of several
  things that the question names side by side, the accepted pages describe each one;
- the words of the player stand in the request or in an explicit context field, and the
  player does not deny them. What only the frontend reads into the request does not count;
- no second judgement on the same part contradicts it.

The answer then says "ARCANOS recommends: Fog Step over War Cry", repeats the player's
whole sentence, names the aim, says "This is ARCANOS's own judgement, not a statement of
a source.", and prints the deciding sentences:

```text
What decides it:
- Fog Step: “Fog Step breaks stuns.” [1]
- War Cry: “War Cry gives you more damage. It does not break stuns.” [2]
```

Each stands there whole, as the page has it, behind the name of the thing that it is
about. Whether it speaks for that thing is the judgement of the model. "It does not break
stuns" is printed from the sentence on that names the thing, or with the heading that
does. Under "Consider this too" follow the drawbacks that the reply names, and up to two
sentences of the accepted pages that demand something for the choice or rule something out
for it, such as "Kindle cannot be used in the Arena", each with the way out that follows
it. The backend finds these without the reply. Where the player allows no spoilers, a
guide adds only those that speak to the player or of the choice. A passage behind the
judgement shows `(…)` for what was just quoted, and is left out where nothing remains that
governs it. Who asks for advice reads it first. Who asks for a fact reads the fact first.

A recommendation answers its part of the question, also where the reasoning stage
found no page that states the choice or only a part of it. The part stays open where
the final stage itself calls it partly answered. A refused recommendation adds no
passage. The answer then names the part as not covered, says why there is no
recommendation, and keeps the facts.

These rules show that every fact beside a recommendation is one of the pages, and whose it
is. They cannot show that the judgement is wise. A model that recommends the wrong thing for
a player shows it beside the facts that speak against it. Whether real models judge well is
a question for a live evaluation.

#### What the answer says about itself

| Notice | When | Partial |
| --- | --- | --- |
| This answer does not cover this part of your question: ... | A part has no passage. A part that would read as an act of ARCANOS, such as "Should I save my gold?", is named by its number | yes |
| No quoted passage names ... | One of several things that the question names side by side is missing | yes |
| The accepted sources answer only a part of this: ... | The reply reports a part as partly answered | yes |
| The steps come from different pages. None of them states in which order the pages belong together. | Two chosen pages that are no series bring lists of steps for one part | no |
| An accepted page reports that this changed. Another one, dated ..., still describes the earlier state: ... | See the next section. The reported change stands above it. For one page: "The page reports that this changed. Elsewhere it still describes the earlier state: ..." | no |
| The accepted pages report a change and do not say how it is now. | The report names no new amount, and no later page gives one. Or the quoted passages only tell how it was before a change | yes |
| As of ..., the date of the quoted page: ... The quoted page is dated ... ARCANOS could not establish whether its amounts still apply. | Only old pages give an amount that patches change. An entry with a day of its own is called the quoted entry | yes |
| The quoted page is dated ... What it says can have changed since. | An old page is quoted for something else that can change, such as an effect without a number | no |
| The statement above comes from an official page of the game. Another accepted page ... says something different: ... | The official page is reviewed and not older | no |
| The accepted passages say different things about this. ARCANOS did not decide which of them applies. | See below. Both sides are printed, with the dates of their pages where both have one. The part stays open | yes |
| The accepted passages may contradict each other on this. ARCANOS could not confirm it and did not decide which of them applies. | One page rules out what the other names, or only the reply reports a disagreement | yes |
| Further accepted passages that can contradict this: ... | There are more than six. Six are printed | yes |
| Another accepted passage gives a different number: ... | Another page gives a different amount of what the question asks for, in other words. It can belong to another seller, level or case. At most three are shown | no |
| The same page also says: ... | Another section of the page denies in other words what the quoted one says | no |
| ARCANOS could not confirm that these passages hold every step. | A walkthrough or the completion of an objective was asked for | yes |
| Quoted passages describe the game as it was when their pages were written. | A quoted passage speaks of the latest patch, the live servers or "right now", or the question asks how it is today | no |
| ARCANOS could not confirm that these passages answer your question. They speak about its subject. | The two stages name different kinds of facts, or the quotation holds neither the asked place, time or number nor a word of the question | yes |
| ARCANOS weighed ... This rules it out for what you describe: ... | An accepted sentence bars the recommended thing for this player. What speaks for it is shown too | yes |
| ARCANOS weighed ... and could not settle what this means for your case: ... | An accepted sentence limits something in the player's case, and the reply did not weigh it | yes |
| Another submitted page was not used, because ARCANOS could not confirm that it is about this game and edition. It says something that is not in this answer, so this stays open. | A page was read and refused, and it says something else on the question. The page is compared inside the server and never quoted. The strict contracts say it in `qualification` | yes |
| Another submitted page was not used ... It says nothing else on your question. | The refused page says the same or nothing on the question | no |
| Another submitted page could not be read. This answer does not take it into account. | The page could not be fetched or extracted | no |
| A part of source ... that was not considered may contradict this. It is not quoted here, because it could give the story away. | The evidence budget left out a part that differs, and the player has not allowed spoilers | yes |
| Only a part of the quoted page was considered. The rest can hold further conditions. | The evidence budget did not hold every record of a quoted page, or a table or section of it cannot be printed. It names the accepted pages where they hold more passages than the final prompt | no |

The backend sees that pages say different things when two sentences about the same
thing differ only in a number or a negation. On one page it notices two amounts for
one thing, such as 40 in a table and 45 in the text. Two levels, difficulties, shops,
sections or items on one page are two cases. Where a sentence only
rules out what the other names, the pages may contradict each other, or it states a
condition: "do not enter the vault without a torch". Other disagreements, such as two
places for one item, are seen only when the reply reports them.

A passage that does not fit into the final prompt is still compared, and printed
where it contradicts the answer.

These word comparisons never admit a passage, and they do not decide that a statement
is right. They put one below another only where a page itself reports the change, or
where the other one is official.

#### Old and replaced statements

A page speaks about the day on which it was written. The backend reads that day from
the page's own words or its metadata, and compares it with the time of the workflow. An
entry such as "Prices in March 2024" has its own day. A change that a page reports is
only as old as the page.

**Replaced.** An accepted page reports a change that names the old value ("from 100% to
50%", "used to break stuns"), or that says everything the other sentence says with
another value and has a later date. The report leads the answer. The old statement
stands below it as the earlier state, with its date, and the part is answered. The
subject has to be the same, and platform, edition, level and difficulty must not differ.
A newer page that reports no change replaces nothing. A page that still gives the old
value after the change contradicts the report. Without a date, only a report that names
the old value counts. Of two reports, the one with the later day counts, also in the
change log of one page.

**Old.** Only pages older than 540 days give the amount. That is the limit that
discovery uses as well. The amount is then printed as of the day of its page, and the
part stays open, so that the workflow can ask for more pages. What ages:

| Ages | Does not age |
| --- | --- |
| Percentages, durations, factors, prices, sums such as "40 health", and numbers in the fields of a table | Places, names, stories, dates and the way through a puzzle |
| A count that the question asks for, such as "needs 4 lamp cores" | How many levers or chapters there are |

It applies only to a part that asks how much something is or what it does, as it is now.
"Where can I buy it?" is answered from an old page, with its date where the page also
names a price. A question about the past, a requested release, a guide that the player
named and a page that an official index confirmed are never called unproven.

What rests on a replaced or old value is left out as `(…)`: the end of its sentence
after "so ..." or "which means ...", and the instructions after it. The words that
remain are the page's own.

An answer that prints single facts, for example for a player who limits spoilers, says
the same about an old amount in `qualification`. The time of the last reading of the
sources stands there too. It is a verification only where an official index or status
page confirmed the release.

#### Spoilers

Where the player has not allowed spoilers, a section that shares no word with
the question is offered only where it states a limit, a change, an amount or an
instruction, or where its heading announces a warning. No other text of it reaches
a model. Inside a related section of a
guide, a sentence that nothing explains is printed as `(…)` unless the reply
names it in `keep`: it shares no word with the question and states no limit,
change, amount or instruction. No rule about wording can tell which of these
give the story away, so the model decides, and a reply that names none leaves
gaps instead of spoilers. The sentence before "Feed it once" stays, because it says what
"it" is, and so does one that names what the next step uses. A sentence that shares a word with the question is printed
unless the reply copies it, or a part of it between commas, into `reveals`. The backend
then leaves out exactly that, unless it holds a step, a limit, an amount or the answer
that the reasoning stage quoted. A heading can be named there too. What the model does not
notice is still printed.
An explicit limit keeps the strict route, which filters single sentences. "Do not tell
me anything about the story" is such a limit. A permission is read from the text only as a sentence of its own, such as "Spoilers
allowed." or "Include full spoilers." Any other remark about spoilers, also "I don't
mind spoilers", keeps the strict route, because no rule can find every limit beside
it. The frontend can set `spoilerTolerance` instead. Build and meta pages have no such
list.

A section whose heading names another platform than the asked one, or another
registered game, is not read.

#### Sources and outcome

The answer lists the sources it cites, numbered in the order of the answer, and
after them the official pages that prove a release. Where a notice names the
sources by number, all of them keep their numbers.
The hybrid result is `ACCEPTED_EVIDENCE` or, when partial,
`ACCEPTED_PARTIAL_EVIDENCE` with `coverageSatisfied: false` and the open parts in
`missingCoverage`. When the reply finds no part answered, nothing is delivered
and the workflow reports `QUESTION_COVERAGE_INSUFFICIENT` with those parts. The
`gaming.hybrid.handoff` log event separates the two cases: `reading` is
`answered`, `nothing_stated` or `not_used`.

A reading fills the existing evidence budget
(`ARCANOS_GAMING_WEB_CONTEXT_CHARS`, 5,000 characters by default) with whole
records: the best one of every source, then others that share as much with the
question, then their neighbours. The tail of a long page can stay unread, and
the answer then says so.

#### Limits of this path

- Apart from the recommendation and the notices, the answer is source text, also for
  builds. A question that the passages do not answer gets no recommendation either.
- Two-column property tables are read only where the first cell of each row is
  marked as its header. Info boxes in an `aside` element are not extracted.
- A reported change in quite different words is not connected with the old value. Two
  pages are then shown side by side. A condition in another section arrives if the
  model chooses it, or if it is a denial.
- Entries of a change log that name releases and no days are not put in an order.
- A section titled "Hard mode" is skipped unless the question names the mode.
- Whether a chosen passage answers the question is the model's judgement. The
  backend guarantees that the text is acquired, whole, attributed and cited. A
  model that chooses carelessly produces a long or unfocused answer, not an
  invented one.
- The provider-free suites simulate the final stage. How well a real model
  chooses needs the separately authorized live acceptance.

### Reviewing a plan

"Can you check this plan and tell me what is wrong?" with a plan below is divided into
the question and the plan. The form decides, and no word of a game: a line such as "My
build:" introduces the plan. Without such a line, a list, a block of several statements or
what follows "ChatGPT suggested this:" is one only beside a question that asks for nothing
but a review, such as "Is that right?". In "Two things: my bow broke and I have no wood. Is
it good to buy arrows?" there is none. Where the form leaves a doubt, for example with a
question inside the plan, the request stays one question. The whole request identifies the
operation as before.
This needs hybrid v2, a question for evidence and one that a reading can answer, so a
player who limits spoilers keeps the strict contract.

The plan is untrusted text. It is cut into at most 12 plain statements. Its citations
and links are dropped. A statement that gives instructions, claims an act of ARCANOS,
asks for access data or names a web address is left out, and the answer says that not
everything was compared. A plan never becomes evidence, a part of the question, a player
fact, a limit or a permission. It reaches no search, and it cannot stand in for a guide
that the player named. Its words also choose pages and sections, because the player has
written them.

Intake and reasoning do not see it. The reasoning stage is told that a plan is withheld,
and judges first what a good plan needs. The final stage receives the plan after the
passages and names, for each statement, the passages that are about it and whether they
agree, conflict or limit it. This only orders the review. A passage is dropped unless it
names a thing of the statement, stands below a short heading or title that does, or has a
sentence that begins with one of its words or shares two with it. "Staff" or "harbor" alone
connects nothing. A verdict is the backend's own.

| What the answer says about a statement | When |
| --- | --- |
| ARCANOS disagrees with this | An accepted sentence says the same of the same thing with another number or the contrary, or reports a change of it |
| This matches an accepted source | An accepted sentence, or a clause of it, says the same with the same numbers |
| Compare this with an accepted source | The reply sees a conflict or a limit that no wording proves |
| An accepted source says about this | The reply connects the two, or the passage shares most words with the statement. The backend gives no verdict |
| Only the plan names, only the source names | The statement lists several things, and the passage lists the like |
| No matching wording was found | Neither finds a passage. The statement is repeated as not checked, such as a name for a pet |

What is wrong stands first, then what the reply calls a conflict, and what is right after it.
A wrong correction does more harm than a missing one, so there is no verdict

- where a condition, an estimate, a longer name or a word more on one side can mean another
  case, or the plan only says "it";
- where the numbers differ by less than a twentieth, or another accepted sentence with the
  same words takes the other side;
- where the page is old, unless a newer one says the same;
- where the page asks the sentence, limits it in the next one, or sets it under a title, a
  heading or a lead that can say when it holds, such as "Skills in PvP", "Arena balance",
  "Rank 1" or "Removed effects", or where the page limits its numbers: "The numbers below
  hold without upgrades";
- for a row of a table, because another field can name a level or a mode.

The statement then stands beside the passage that the reply names, and beside the one that
shares most words with it. So does an error in other words: "my way out of a stun" stands
beside "does not break stuns", and the player sees both. A passage of more than four
sentences is quoted only where it decides the statement or shares words with it. A title or
a remark that limits a page in other words is not seen as a condition.

After the statements stand the passages that the plan leaves out, with the names that it
lacks, and the recommendation for the plan. No passage is printed twice: "As quoted
above" repeats only the sentence that matters. The review is partial, and the statements
stand in `missingCoverage`, where the reply looked past a statement, nothing was compared,
or a statement has no passage and a page was read only in part.

`reviewTarget` sets a draft of another assistant beside the passages in the same way, and
`planFirst` lets intake and reasoning read a plan before they judge. Both are
dependencies of `createGamingHybridWorkflow` that only tests pass, to compare the two
orders. No route, tool, configuration value or public contract field sets them. The words
of such a draft choose pages and sections only for a player who allows spoilers, because
it can name what the player has not seen.

### Selecting acquired passages for ordinary guide questions

The direct `guide` route, "What is X?" questions and players with a spoiler
limit are answered from the general claims catalog described here.

An ordinary grounded guide question is answered with the source's own words.
After identity, applicability, coverage and CLEAR, the backend builds a
catalog of the approved passages for the question. Each entry carries an
opaque identifier, its subject, its source number, the acquired text and the
parts of the question it was admitted for. The final Trinity stage returns
only a `gaming_evidence_claims_v1` selection. The backend then prints the
selected passages in the selected order, each followed by its own citation.
The reasoning draft may use any wording, because no wording comparison
decides delivery on this path. This applies to both the hybrid workflow and
the direct `guide` route.

| Step | Who decides | What can go wrong |
| --- | --- | --- |
| Which passages are eligible | Backend, from selected evidence and the player's exact question | A part of the question has no approved passage, so no catalog is offered |
| Which passages answer the question | Final Trinity stage, by identifier | Unknown identifier, wrong subject, extra fields or prose invalidate the whole reply |
| What the player reads | Backend renderer | Nothing the model wrote reaches the answer |

A selection is complete only when every part of the question has a selected
passage. One passage can cover several parts and is offered once. The backend
withholds an incomplete selection, a reply that is not a selection, an
identifier it never offered, a passage bound to another subject, and any
claim with added or repeated fields. Text placed in a typed field of a
passage claim is an unsupported detail. When the rest of the selection is
complete, the backend omits that detail and adds "Some details could not be
verified from the selected evidence." The catalog is bound to the request,
required sources and evidence revisions. A change to any of them after the
catalog was offered withholds the answer.

The backend offers no catalog when coverage is unsatisfied, when a part of
the question or a required guide has no eligible passage, or when the catalog
would exceed its size limit. Guide prose is then checked sentence by sentence
against the cited evidence, and every assessment must accept it. The direct route also checks typed
requests when a provider sends conventional prose instead of structured
citations. Direct and hybrid v1 build and meta recommendations must pass
the factual check in the pipeline. Hybrid v2 checks build and meta prose that
was not read from pages at final delivery, sentence by sentence, against the
same selected sources. A citation cannot authorize an
unassessed statement. Patch notes alone cannot establish strategy.
A reworded build answer that the check cannot match to a selected sentence
is therefore withheld. Named overviews, typed relationships,
recipes, checked locations, conditioned actions, gameplay procedures and
patch reports keep the dedicated contracts described in this document.

#### Parts the selected sources do not state

For a general question the catalog also lists `Request parts`. These are the
backend's reading of the player's words, each named by a label and a few of
the player's own words. The final stage may report a part in `notStated`
when the offered passages do not answer it. A report can only reduce what is
delivered:

- Some parts reported. The backend prints the passages for the other parts
  and identifies the part the answer does not cover. This describes the
  answer's limits without implying that the source lacks information.
  A selection that also claims the disclaimed part is withheld. A required
  guide must contribute to the printed passages. The hybrid result is
  `answer_ready` with `ACCEPTED_PARTIAL_EVIDENCE`, `coverageSatisfied: false`,
  the reported labels in `missingCoverage`, `gapAssessmentStatus: assessed`,
  and the same notice at the start of `qualification`.
- Every part reported. Nothing is delivered. The hybrid workflow reports the
  gap like any other missing coverage, with `QUESTION_COVERAGE_INSUFFICIENT`
  and the labels in `missingCoverage`, and grants discovery only within the
  existing recovery limits.
- A label that was not listed, a repeated label, a malformed report, or a
  report where no parts were listed is not a selection and is withheld.

Whether a real model uses `notStated` reliably is not established by the
provider-free tests. They prove what the backend does with each reply.

A frontend topic can settle unfamiliar wording in one narrow case. The
request is a `guide`, the question splits into several parts, none of them
parsed as a recognized request, and the topic repeats at least two words the
player wrote in one sentence. One part of the question must hold all of those
words. A topic whose words are spread over several parts labels several
subjects, so each part stays a request that needs its own passage. Later
sentences must stay on that subject. The
backend then requires the whole subject in a source before it accepts the
source as on topic. The hint decides nothing else. Restrictions, versions, conditions and required guides
still come from the player's exact question, the listed parts remain the
backend's reading of that question, and a hinted part excuses no passage of
its subject from selection.

Under a hint the backend offers passages about the named subject only. A part
of the question that names something else has no passage of its own there, so
a complete answer to it depends on the model reporting that part as not
stated.

#### Reasons and review of printed passages

A withheld answer is reported with its real cause. When the provider answered
and the backend rejected the selection or the prose, the pipeline records
`GAMING_ANSWER_REJECTED` and hybrid v2 returns `INVALID_GENERATED_ANSWER`
with `nextAction: stop`. Provider failures, incomplete or filtered provider
output, and timeouts keep `GENERATION_UNAVAILABLE` or their timeout reason. A
failure after the backend accepted a selection keeps its own cause. The
legacy v1 workflow has no rejected-answer reason and keeps
`GENERATION_UNAVAILABLE`.

Trinity preserves the exact checked passage text. Game mechanics such as
the game reading a save and instructions for the player to check a menu can
be valid. A publisher has no authority to say this service inspected an
account or took an action for the player. Trinity rejects the entire
rendering when it detects such an assertion. Public-output and response
binding checks still apply. Model prose keeps both ordinary honesty passes.
A publication date or preview warning cannot authorize claims of current
availability. Source selection checks for incompatible amounts and recipes
before reducing the evidence pool. Each displayed fact must retain the
correct subject, item, conditions, game and citation.

A Markdown link in delivered model prose keeps its label and source URL. Its
hover title is dropped, because no evidence check reads it.

Limits of this path:

- The answer is source text. It can read less naturally than a written
  summary. Caveats the model writes are not delivered. Backend notices and
  qualifications are.
- Eligibility still depends on the existing English request and evidence
  parsers. A sentence the evidence classifier does not recognize as a
  gameplay statement is not offered, and instruction words in a question can
  be read as topics.
- The provider-free suites simulate the final stage. Real model selection
  quality needs the separately authorized live acceptance.

Acquired HTML keeps each heading, paragraph and list item on its own line
through filtering, projection, durable chunks and storage. Evidence selected
from acquired or stored records keeps those lines, so a heading is no longer
glued to the sentence after it and a verbatim sentence matches its evidence
line. Resolver v18 distinguishes sentence-like HTML headings from
instructions. A label or a command in a heading cannot supply a step.
If a heading contains a paragraph of independently attributed declarative
sentences, that prose goes through the same checks as body text.
The selector checks the acquired blocks for contradictory
scope, applicable difficulty, corrections and disavowals before topical
pruning. The resolver change affects revision identity on refresh.
Stored historical data may lack block structure. The older web-context
route still builds flat chunks. The
[structured evidence guide](GAMING_STRUCTURED_EVIDENCE.md) describes the
normalization and the resolver and chunk policy versions.

The catalog reads selected prose by those lines. A passage is one paragraph
or list item that ends a complete sentence and answers a part of the
question, printed together with the source blocks that depend on it:

- an explicit limit or dependent continuation beside it, as before;
- a following block that limits it, answers no part of the question on its
  own and continues its topic, such as a check that must come before an
  action in the passage;
- the next block when only the two together answer a part of the question,
  such as a list of materials followed by where to buy "them";
- the route section that the article scope keeps as the continuation of the
  passage's last sentence. Its heading must name the destination that
  sentence approaches, by the same rules that decide the acquired article
  scope.

An unpunctuated label cannot independently state a gameplay fact. A
restriction or required list can still govern the adjacent instruction.
The catalog keeps these dependencies in source order and can cross a
heading when a verified route continues there. It withholds an unverified
variant or an instruction identified as a mistake. These checks depend on
the scope retained in the selected record. When a passage of a
paragraph group cannot be printed, for example because it asserts
compatibility with a patch, the group offers none of its passages, so the
remaining blocks of that group cannot stand in for the answer the source
gives. If a part of the question is then left without a passage, no catalog
is offered and the existing prose validation applies.

### Validating evidence-bound answers

For a named guide overview, the backend derives the subject from the original
question. Frontend terms can rank eligible passages. They cannot establish
who owns a list, quantity or requirement. Selection starts at the acquired
subject, discards orphaned list entries before it and keeps dependent entries
and qualifications together. This applies to required guides and full spoiler
mode too. An explicit joint statement can support both subjects.

CLEAR credits only records supporting that subject and any recognized
requested detail. For an overview, a complete passage with labeled entries
takes precedence over a cheaper passing mention. Trinity reasons over those
records and uses its existing final call to associate claims with identified
evidence. The internal `gaming_evidence_claims_v1` output supplies bounded
factual relationships or selects a complete eligible source passage. The
backend resolves the association against its own selected source, record,
revision and evidence unit, then verifies subject ownership and support.
The renderer uses the accepted passage with its qualifications and citations.
A valid identifier alone establishes membership only. The
backend checks whether the bound evidence establishes the relationship.
The client gets the same answer and source fields through MCP.

A count retains its subject, relationship, unit and condition. A requirement
to complete six stages does not establish the total length. Primary and
secondary classifications are separate relationships. A conjunction inside
a label stays part of the label. A source passage with ambiguous member
boundaries can be selected as a whole when the backend can verify that it is
complete and safe to deliver. Applicability comes from the backend's selected
evidence and the original request. Headings, game prefixes, name placement
and pronouns in generated prose carry no subject authority for this path.

`SUPPORTED` means the evidence establishes the relationship. `CONTRADICTED`
means verified evidence establishes an incompatible relationship.
`UNSUPPORTED` means available evidence does not establish the proposed fact.
`INDETERMINATE` means the relationship cannot be resolved reliably.
`NOT_ASSESSED` means factual comparison did not occur. A subject association
failure or a missing evidence binding can prevent comparison. When the
remaining claims independently answer the request, they can be delivered
with their own citations and qualifications. Backend applicability and
currentness qualifications remain mandatory. Trinity's honesty checks
continue to enforce claims about actions, capabilities, persistence and
verification in model-written prose. Passages the backend prints from a
validated selection keep the public-output checks and are not rewritten.

Only validated facts or complete eligible source text can enter the rendered
guide. Free-form draft prose supplies neither facts nor presentation text for
that path. Empty or unassessed decisions earn no factual coverage. This is a
bounded check that can withhold guidance when evidence ownership, the meaning
of a relationship or a qualification cannot be resolved. It makes no general
semantic entailment guarantee. Current-patch and gameplay procedure selectors
retain their existing contracts. Conversational answers keep their existing
model-knowledge policy. Compatibility prose checks still apply where those
contracts use them. On a citation-bound single-topic overview, the backend can
also verify a complete gameplay sentence against the selected passage from
each cited source. Keep its conditions in the sentence and leave out claims
whose adjacent limits cannot be carried safely. Claim comparison also accepts
specific equivalent forms for named counts, recovery actions, and mission
completion. The subject, amount, unit, outcome, and conditions still need
support from the associated source.

At delivery the action must belong to the requested objective and its
credited source. A matching verb inside a quotation, prohibition, condition
or unrelated objective is insufficient. Restrictions on earlier steps
remain attached to the final action. A separate explanation can accompany
the commands if the credited passage supports the complete statement,
including its qualifications. It cannot replace a command.
The bounded English matcher recognizes some equivalent instructions,
such as “speak with” and “talk to”. When the credited procedure specifies
both travel and directions, “travel to the tower by following the lanterns”
can express both steps. A separate prohibition can qualify the immediately
preceding action under the same objective and citation. Named recipients
and their parenthetical locations must still match in order. For mechanic
claims, “act as” and “serve as” can describe the same effect. Quantities,
conditions and additional effects still need their own support. A later
contradiction invalidates an earlier matching claim. When several functions
are requested, a follow-up like “use them” belongs to the most recently
established subject and still needs the corresponding citation.

The existing Trinity final pass asks for those details and adjacent source
numbers. The backend makes the final decision for each requirement.
[Private Gaming coverage diagnostics](LIVE_VALIDATION.md#private-gaming-coverage-diagnostic)
can compare a rejected answer with earlier checkpoints in an explicitly
authorized isolated fixture. They add no model request. The matcher can
withhold unfamiliar paraphrases, longer routes, or routes that need several
records to establish the endpoint. Independent requests retain separate
evidence and citations. Normal clarification and recovery limits still apply.

Requests for a specific source, citations, patch facts or live status use the
grounded workflow. The frontend can reinforce these requirements, including
in follow-ups, with `evidenceNeed`. A follow-up can refer to a specific link
already supplied by the player using `requiredSourceUrl`. Each request can
bind one exact patch scope.
When a reviewed index identifies the companion article, a latest patch
change request can start with `verify_currentness`. Submit that index within
the grant. The backend checks the dated listing and follows its exact release
link within the existing acquisition budget. Unrelated dated news cards have
no authority over edition scope. The index establishes applicability. The cited
article must support the change or an explicit negative finding. Distinguish a
documented combat bug fix from a formal balance adjustment. Silence or an
unrelated fix alone cannot establish a negative finding. For a release with
the complete reviewed platform list, a player who omitted a platform can get
a report scoped to that list. This exception grants no ingestion rights.
Platform-specific requests still require matching scope.

For recognized uses, mechanics, tactics and patch changes, each requested
subject needs its own supporting passage or intact record. Different sources
may establish location and function. Cite each claim next to the sentence or
list item it supports. Grounded v2 delivery checks the action and its object,
destination or tactic against the credited evidence. A valid citation on a
different sentence cannot substitute for that support. A fix and its immediately
following classification can share the article citation on the same line.
The backend first verifies the entire fix and requires the explanation to
describe that fix alone. This cannot establish a release-wide absence of changes.

Patch answers must match the reviewed companion article, including the affected
item, direction, amount, relevant conditions and platform scope. A completed
fix can describe a bug that could cause an effect. Active and passive accounts
must agree on the trigger, participants, effect and conditions. Parenthesized
versions must match the verified patch. Plans and predictions cannot
prove an active change. A claim about the absence of balance adjustments needs
the complete acquired release, including a check for contradictory changes
outside the selected excerpts. These bounded English checks may withhold an
unrecognized paraphrase. They cannot certify every factual detail.

For v2 current patch reports, the backend passes a statement reviewer to
Trinity only after the official index and its exact article have passed
freshness, content binding, selection and CLEAR. The index establishes
applicability. Cite the article for build details and individual changes.
Both honesty passes check each statement against the retained request and
evidence. Neither a citation nor a frontend interpretation can grant authority.
The workflow rechecks the approved answer, authority, expiry and coverage at
delivery. [Trinity evidence and private replay](TRINITY_PIPELINE.md#publisher-evidence-in-gaming)
describes the enforcement and test boundaries.

The backend checks source identity, applicability, CLEAR, coverage and citation
integrity. When required evidence is unavailable, the workflow requests
permitted discovery or reports what could be verified. It never switches to a
conversational answer after a failure. V1 and v2 queries without the opt-in use
the existing grounded workflow. See the
[semantic assistance instructions](gpt/arcanos-gaming-semantic-assistance.instructions.md).

The grounded workflow reads the existing ARCANOS corpus and grants bounded
candidate submissions when more evidence is needed. By default, ChatGPT or
another frontend discovers public guide URLs on that grant. An opt-in backend
adapter can supply gameplay candidates within the same bounds. A URL-only
candidate is sufficient input. Use the latest returned revision, shown here as
`0`:

```json
{
  "contractVersion": "gaming-hybrid-v2",
  "workflowId": "<returned workflowId>",
  "expectedRevision": 0,
  "idempotencyKey": "samurai-guides-1",
  "discoveryType": "gameplay_evidence",
  "candidates": [{ "url": "https://example.org/elden-ring-samurai-guide" }]
}
```

The original query retains the game, question and supplied class/progress.
Frontend title, game, publisher, patch and category hints are optional untrusted
discovery data. They are excluded from the backend evidence request; the
protected resolver acquires the document and establishes its public citation
identity independently. CLEAR, applicability, structure, coverage, freshness,
Trinity and final answer validation operate on acquired evidence. Acceptance
grants no durable storage consent. Source instructions remain rejected.

Retrieval separates closed presentation requests, such as citing sources or
numbering steps, from gameplay requirements. Starting and prerequisite questions
can match bounded grammatical alternatives in acquired claims while retaining
their named gameplay topic. Unrelated actions, named objects, quantities and
independent requested facts still need their own support. Original player,
edition, platform, patch and spoiler restrictions remain in force. Intact
passages from a partial extraction can support delivery if the required
coverage and final integrity checks pass. Bound factual delivery distinguishes
verified claims from a partial answer whose retained claims are independently
supported and explicitly qualified. Missing required coverage, unresolved
material contradictions, and invalid source or claim bindings still withhold
the answer.

A grounded v2 guide about a single gameplay topic can use structured source
associations once CLEAR has established coverage. The backend renders citations
from the selected source revisions and checks every bound claim against the
requested topic and the cited evidence. Plain prose must carry a visible
citation that resolves to selected evidence.

Structured prerequisite/start support also needs an acquired relationship in the
same intact record's field values. A topic-only mechanic/value row, heading,
caption or column label cannot supply that relationship. A predicate split
across a record's mechanic and value fields may qualify; its original text,
qualifications, identity and citation binding remain unchanged.

Gameplay discovery queries retain bounded, sanitized question terms and material
class, location, edition and version context. Hybrid recovery keeps the original
gameplay intent instead of searching generic coverage labels. Legacy retrieval
uses the same query builder while retaining its catalog-first acquisition path;
an unrelated catalog page still cannot supply grounded evidence. In v2, harmless
tracking aliases share the admitted acquisition URL for workflow deduplication,
so an inaccessible page cannot consume recovery again under a different tracking
parameter. Meaningful article selectors remain distinct; security-rejected URLs
remain rejected.

Previously, intent extraction recognized platform, version, class, role,
difficulty, progress, constraints, and spoiler preferences, but
`BackendQueryAgent.build()` did not forward them. Stored candidate acquisition
used the question and game alone. Trinity intake used a generic framing prompt
with 500 output tokens; reasoning received its framed request without the
original evidence. Grounded guide prompts already answered the question first,
and successful guide composition already passed provider prose through once.

Now the public validator checks bounded optional flat fields, the intent and
backend mapping retain the validated player claims, and the backend validates
again before retrieval. Live and stored lexical retrieval use the same bounded
request/context distinction. Selected evidence enters the Gaming prompt within
its untrusted-data boundary. The ordinary Trinity intake, reasoning, Gaming CLEAR presentation, and
final stages retain the original request/evidence, then Gaming projects compact
source-number citations and applies lightweight response composition.

The implementation base is `abb3e89ccfd69f8cb7cfb311ca4cdd7c45c2ab60`, fetched from
`main` on September 7, 2026. Historical request `req_1788735955551_b3xj3` motivated
the mocked incomplete-completion regression. Its historical logs do not prove
the cause of any current production model response.

## Context contract and precedence

Use the existing `game`, `mode`, and `prompt` fields. Optional player fields are
`platform`, `edition`, `version`, `difficulty`, `currentArea`,
`lastCompletedObjective`, `progressPoint`, `class`, `role`, `constraints`,
`spoilerTolerance`, and `answerDepth`. See [API.md](API.md) and
[the Gaming Action schema](../contracts/arcanos_gaming.openapi.v1.json) for
request examples and aliases. No field lets callers adjust server token limits
or select the trusted intake policy.

String caps are 64 characters for platform/version/difficulty/class/role, 120 for
edition, 160 for area/progress, and 240 for the last completed objective.
Constraints allow eight strings of 160 characters each. Aggregate context is
limited to 2,000 characters. Existing 8,000-character prompt, 120-character game,
URL-count/length, structural, and transport body limits remain in force. Unknown
payload fields and invalid enum values are rejected. Server-derived origins,
conflicts, and effective spoiler mode cannot be submitted as public fields.

Explicit fields take precedence over missing-context extraction from the
current question. Strict first-person progress statements can supply missing
area, objective, or checkpoint values. Broad class/role/version extraction is
tentative. Negated and hypothetical progress, a question about defeating a boss,
and areas appearing only in sources do not establish completed objectives.
Contradictory structured/current-question claims are recorded as conflicts;
guidance must ask one targeted question or provide scoped alternatives when the
conflict changes the answer. Source titles do not establish player state or positive edition applicability,
and explicit precise game titles are preserved. Ordinary requests naming only
Elden Ring use a backend-derived base-game request scope. An explicit Shadow of
the Erdtree request selects that expansion; source-attributed titles and descriptions
do not select the player's edition, while affirmative quoted expansion requests
remain explicit choices. Unspecified DLC/expansion requests
retain their ambiguity. Exact base-game wording and closed `no`, `without` or
`excluding` expansion clauses select base-game scope when no positive expansion
request conflicts. Bounded named negatives such as “do not use Shadow of the
Erdtree” remain unresolved instead of selecting affirmative expansion scope;
double negatives and mixed positive/negative requests also remain unresolved.
A request for content outside the base game leaves the expansion choice open
unless the player names one. Once named, the expansion still requires compatible
acquired evidence. The acquired lead can establish expansion membership when
it identifies the same article subject in the registered game and explicitly
states that the subject belongs to the registered expansion. The backend still
checks independent game identity and explicit source-scope conflicts.
The closed generic question pattern “Is DLC required/needed/
necessary to obtain …?” allows ordinary base-game evidence unless other positive
expansion scope remains. Acquired evidence must prove the availability fact;
request parsing never infers it. Named expansion questions, mixed base/expansion
requests and unrecognized expansion language retain their existing strict scope.
This request interpretation does not add an acquired Edition assertion. Explicit non-base edition display labels remain unchanged;
identity comparisons use the existing normalized comparison helpers. Missing edition metadata on an ordinary base-game guide is
not a contradiction; explicit incompatible source scope remains excluded.

A closed acquired gameplay topic heading, such as Dexterity or Samurai/katana/blade build advice, is not a game-name claim,
even when extraction repeats it in the body. Such a guide still requires an
affirmative acquired body declaration naming the requested catalog game; topic
matches, quoted references and frontend metadata cannot supply that identity.
Explicit acquired game labels, other game titles, sequels and expansion conflicts
continue to bind before the source is admitted.
The acquired-topic filter does not discard real game names from player requests;
names such as Vigor and Blood retain ordinary game detection.
Closed topic labels such as `Early Game`, `Heavy Weapons`, `Heavy Gunner`, and
`Power Armor`/`Power Armour`, including their guide headings, require affirmative acquired game scope
before acceptance. They cannot prove game identity on their own. The recognition
registry distinguishes Fallout 76, Fallout 4, Fallout 3 and Fallout: New Vegas;
their names are not interchangeable source identities. Complete extracted
records still require independent game proof, and incomplete or ambiguous
records remain excluded from verified claims.
An acquired definition such as `Church of Elleh is a location in Elden Ring`
can also establish that a matching location-guide heading names a gameplay topic.
This requires the exact topic and requested game in affirmative acquired prose;
URL hints, loose game mentions and quoted references cannot establish it. Known
game aliases and explicit contradictory game, sequel, expansion or edition
declarations continue to bind.
Acquired prose can corroborate a game-labelled article when a complete
statement connects a registered game name or alias to a playable action and
its gameplay outcome. The surrounding title or heading supplies context.
Contradictory gameplay ownership blocks an unsegmented source, and release
applicability remains an independent acquired-evidence check. In bounded
sentence forms, a gameplay predicate following an embedded registered name
can end the game phrase. The source still needs independent game proof.
Explicit game declarations and words that may identify a related title
keep their existing scope checks.

For a reviewed gameplay topic, a visible game label in the selected article's
own header can corroborate identity with the retained topic heading and an
affirmative claim in the opening prose. The game registry records the entities
and action-object relationships that can corroborate each topic. All of them
must be supported by the same claim. Navigation, image descriptions, neighboring articles,
scattered names, and comparisons cannot supply this proof. In Hybrid v2 the
opening claim attests to its own passage. A complete later statement can also
contribute when it independently names the requested game and passes the same
applicability, coverage, and provenance checks. The immediate sibling route
section can contribute if it belongs to the same acquired article region and
continues the exact destination named in the opening instruction. The whole
acquired article still goes through contradiction and applicability checks.
These passage-level checks never grant storage permission or publisher authority.

For other exact game titles, an independently acquired global `Edition: base game`
label can qualify ordinary guide/build advice without filling the player's omitted
edition. The answer visibly reports that acquired scope. This allowance requires
independent game identity and intact relevant evidence, and excludes explicit
edition/expansion decisions and strict current, live or historical requests.
Acquired contradictions and uncertain DLC requirements still block the guide;
mixed pages contribute only complete independently scoped base records. Missing
player edition never grants durable-source quality or storage consent. Unrecognized
alternate edition labels remain unverified until a catalog policy establishes safe
applicability; frontend labels cannot establish acquired scope.

For a request naming the parent game Minecraft, closed acquired Java/Bedrock
assertions establish source edition scope independently of game identity. Ordinary
advice may use that guide transiently while visibly stating its acquired edition
and that compatibility with other editions is unverified. Source scope never
becomes a user edition choice or storage permission. Closed user phrases such as
`in Minecraft Bedrock` or `Java Edition` can supply an explicit edition choice;
mixed or negated choices remain unresolved. Explicit opposing request
editions reject with `EDITION_CONFLICT`; independently game-verified source facts
with an explicit edition-exclusive restriction, and current/latest requests with
only one acquired edition, require a Java-versus-Bedrock clarification. Complete
requested titles such as Minecraft Java remain distinct catalog identities;
Minecraft Dungeons/Legends, Story Mode and sequels remain excluded from the parent game.
The Story Mode fence is confined to the Minecraft parent and Java/Bedrock identities;
an explicitly requested complete Minecraft Story Mode title retains its own identity.
Unproved or conflicting acquired scope stays conservative. Other games without a
reviewed edition model do not receive Minecraft aliases or a new base-game default.

`answerDepth` accepts `auto`, `concise`, `standard`, or `detailed`. Clear current
question requests for brevity/detail take precedence over the structured depth.
Auto uses concise guidance for next-step/location questions and standard depth
for strategies, walkthroughs, diagnostics, and broader explanation. These are
prompt preferences within existing hard budgets, not output truncation rules.

`spoilerTolerance` accepts `none`, `light`, and `full`, as well as legacy values.
`avoid` maps to `none`; `allowed` maps to `full`; omitted/`unknown` conservatively
maps to `none` without claiming an explicit user preference. Existing accepted
aliases remain supported. When structured and textual preferences disagree, the
stricter permission wins. None permits immediate objectives and essential
mechanics; light permits necessary near-term progression; full permits relevant
spoilers. An inherently spoiler-sensitive question under none gets the safe
portion or one concise clarification. The final Trinity pass retains this
policy and the original constraints.

## Intake completion and budgets

The server-owned `gamingGuideIntakePolicy: compact-v1` is accepted only for the
Gaming module's guide endpoint and guide request. It asks for a plain-text task
card of at most 120 words: question, material player constraints, and evidence
references. It explicitly forbids writing the walkthrough at intake. Original
bounded evidence and the original request reach the later stages independently
of that card. Answer length and formatting requirements apply to the eventual
player answer. Intake records the task and its limits without answering it.

When the backend has already prepared a grounded gameplay selection for
semantic v2, intake uses the existing Responses structured-output path. The
only field is a plain-text `task_card` string. The backend rejects malformed,
duplicate, additional or non-string fields and empty or invisible cards. It
passes only the extracted text to reasoning as untrusted context. Other compact
requests keep their plain-text response format. All compact requests reject
refusals, tool output, commentary alone and unfinished messages before reasoning.
No replacement card is synthesized from the question.

The intake allocation remains **500 output tokens**, selected through the
existing provider token-parameter adapter. Supported models receive disabled
reasoning effort for this compact intake task; configured model identities do
not change. Compact intake has one attempt with zero retries. A settled length/incomplete
completion throws `OPENAI_COMPLETION_INCOMPLETE`; no partial text is accepted as
a completed task card or concatenated into an answer. Repeated incompleteness,
provider errors, exhausted runtime, and cancellation remain terminal/degraded.
Successful-looking fallback, dry-run, or incomplete Trinity results are not
promoted to completed guide answers.

Provider-capable Gaming MCP operations share a 60-second maximum/default module
window. Guide/build/meta share a 50-second maximum/default pipeline window,
with 10 seconds of required outer headroom for acquisition, setup, serialization
and cancellation cleanup. A shorter module or remaining caller deadline clamps
the pipeline down; an exhausted envelope stops before Trinity dispatch. Guide
retains its 24-second intake cap; build/meta retain their 12-second intake caps.
The runtime safety buffer remains 500 ms. Reasoning and final
model stages use the remaining safe generation budget described below, with
existing request-deadline clamping and session/global provider limits. Grounded
guide requests retain the full Trinity sequence even when the question asks to
"answer directly". Source-independent conversational requests admitted through
semantic assistance use Trinity's direct-answer lane with Gaming CLEAR
presentation. The pre-existing exact-literal compatibility shortcut remains;
the existing self-heal final-stage bypass remains a fallback and cannot become a
completed grounded guide answer. Optional pattern storage and raw audit content are disabled
for this request-scoped guide policy. Non-Gaming behavior remains on its existing
path.

### Generation-stage allocation and timeout recovery

The reusable `resolveGamingGenerationBudget` policy recalculates each model-stage
window from mode, total pipeline limit, consumed pipeline time, current request
remaining time, safe runtime remaining time, remaining Trinity watchdog time and
explicit operator limits. The
minimum of these enclosing deadlines wins. The request keeps its 1,000 ms
headroom and the runtime keeps its 500 ms safety buffer. Reasoning additionally
reserves 5,000 ms for final generation and 1,000 ms for postprocessing,
transport serialization and abort cleanup. Final generation retains the
terminal reserve. Intake retains its bounded
mode default while preserving downstream reserves. Critical Trinity requests
also reserve their configured, bounded reflection window before intake and
reasoning, so reflection cannot consume the final-generation allowance.
Admission uses the model stage Trinity actually selects: direct-answer requests
retain the terminal reserve without reserving an unused final stage.
Insufficient usable budget stops model dispatch; it never disables a timeout or
extends a parent deadline.

`resolveGamingExecutionBudget` owns the enclosing MCP/module/pipeline relationship;
`resolveGamingGenerationBudget` owns the dynamic stage allocation. The invariants
are operation timeout >= pipeline timeout + outer headroom, and stage timeout
<= remaining pipeline/request/runtime/watchdog budget minus downstream reserves.
All dispatched timeouts are positive and finite. Zero usable time stops dispatch.
An operator override cannot expand a parent or remove required reserves.

With a 60,000 ms caller and 50,000 ms pipeline, a deterministic sequence of
500 ms model validation, 4,000 ms intake and 17,317 ms reasoning leaves a
26,683 ms final-model allocation while retaining 1,000 ms terminal headroom
and the existing safety buffer. A 12,000 ms final completion finishes at
33,817 ms. A 30,000 ms caller instead supplies a 20,000 ms
pipeline; the same slow reasoning then times out cleanly within its smaller
allocation. These are fake-time regression results, not live provider evidence.
The overall request, Gaming pipeline,
Trinity watchdog, abort signal, runtime safety and provider dispatch headroom
remain enforced; each stage remains finite.

For both pipeline and stage configuration, a valid
`ARCANOS_GAMING_<MODE>_*_TIMEOUT_MS` override takes precedence over the generic
`ARCANOS_GAMING_*_TIMEOUT_MS` override. All pipeline modes default to 50,000 ms;
the selected override is capped at 50,000 ms and the smaller module/caller envelope
minus 10,000 ms outer headroom. The module and provider-capable MCP cap is 60,000 ms.
Missing or invalid overrides retain defaults; valid lower overrides remain caps.
Stage overrides are
optional: an explicit value caps every model stage and may narrow the adaptive
window; it cannot exceed safe remaining time or consume reserved headroom.
Leaving stage overrides unset enables adaptive reasoning/final allocation.
The commented 12s/24s configuration examples are explicit limits if enabled.

The shared provider class applies to `arcanos_gaming_query`,
`arcanos_gaming_hybrid_query` and `arcanos_gaming_submit_candidates`. Canary
retains 5,000 ms, ingestion status 10,000 ms, source ingest/refresh writes
20,000 ms and candidate ingestion writes 38,000 ms. Every operation also respects
a shorter caller deadline and its inherited cancellation signal. Tool names and
schemas remain unchanged. A final-model timeout on the Gaming path does not enter
Trinity's automatic simple-request recovery; the caller receives timeout recovery
and can explicitly retry the same operation with retained valid evidence.

Safe structured budget telemetry includes operation/pipeline timeouts, request,
pipeline and generation remaining time, stage allocation, downstream and outer
reserves, provider elapsed time and timeout phase. Existing Trinity stage logs
retain elapsed stage time. Raw evidence, prompts, OAuth identities, tokens and
reasoning content are excluded from these budget events.

The Railway sealed guide fixture executes both production pure budget cores
with fixed envelope, deadline, reserve, and virtual trace cases. The PR-head
verifier requires `gaming-execution-budget/v1` before reporting execution-budget
proof. Its unchanged synthetic guide body remains compatible with the trusted
lifecycle verifier. This served fixture does not execute Trinity or a live
provider; the real mocked Trinity cancellation and single-attempt tests above
remain separate evidence. See [Railway preview coverage](RAILWAY_DEPLOYMENT.md).

### Post-merge live acceptance (not executed by this change)

After a separately authorized merge and deployment, request **"bleed Samurai build"**
for **Elden Ring**, mode **build**, through the installed Gaming MCP integration.
Verify accepted gameplay evidence and an attempted currentness check. If
currentness remains unverified, keep the visible may-be-outdated qualification.
Inspect safe telemetry to verify adaptive reasoning can complete at approximately
17 seconds and final synthesis receives the realistic remaining model allowance.
Successful grounded completion must return `state: answer_ready`, `nextAction:
answer`, `evidenceSelected: true`, `freshnessStatus: unverified` and the qualification
when currentness remains unverified. If the complete safe provider deadline is
exceeded, require `state: temporarily_unavailable`, `nextAction: retry_later` and
`reason: PROVIDER_TIMEOUT_WITH_EVIDENCE`, with no automatic provider retry or new
discovery/currentness round. No live acceptance call is part of this PR.

Hybrid maps an actual upstream generation timeout with accepted evidence to
`state: temporarily_unavailable`, `nextAction: retry_later`, and
`reason: PROVIDER_TIMEOUT_WITH_EVIDENCE`. It preserves source/evidence selection,
qualification, freshness and applicability diagnostics. Retrieval timeouts and
other unsuccessful generation outcomes retain their separate existing fallback
handling; an empty, incomplete, unavailable, invalid, refused or dishonest answer
does not become a provider timeout. A logical generation operation makes one
provider-generation attempt; there is no automatic second attempt. Existing
retryable operations can be retried later with the same keys and retained valid
evidence within their existing TTL and acquisition/currentness limits.

The payload retains one Gaming system instruction, user request, player-context
block and bounded evidence block. Compact Trinity intake refers to evidence
without copying it into the task card; reasoning/final stages intentionally
retain the original request/evidence. The observed approximately 7,792-character
prompt is consistent with the 5,000-character default evidence context plus
instructions. This change does not truncate evidence or change token/model policy.
Budget telemetry records bounded numeric timing and selection/currentness
metadata without prompt, evidence or private provider content.

See the [retained timeout trace and exact post-merge live acceptance procedure](audits/2026-10-03/gaming-generation-timeout.md).
The procedure is documented only; this coding PR does not deploy or execute it.

## Retrieval, spoilers, and attribution

`gaming-player-retrieval/v2` separates exact question terms from supporting
area/checkpoint/objective/class/constraint terms. Specific item/boss terms stay
the relevance anchor; for an ambiguous question such as "What next?", player
context supplies that anchor. Common progress phrases such as "just arrived"
exclude the recency marker "just" from lexical matching. Platform, generic
difficulty, edition/version, and presentation preferences do not become topical acquisition terms. Candidate
acquisition is bounded to 16 lexical terms and 20 stored candidates.

The existing 25% topical-coverage floor and 65% coverage/35% normalized SQL-rank
score remain. Supporting context adds at most 0.08 to ranking; deterministic
identity ordering resolves ties. Existing duplicate/overlap penalties, active
source/revision constraints, source/chunk caps, and the default 5,000-character
evidence budget remain. No minimum chunk count is imposed. Zero relevant results
remain valid, and supplied-guide zero-evidence suppression still blocks an
unsupported provider call.

Known verified patch mismatches are excluded using existing version comparison.
An explicit sentence such as "This walkthrough applies only to Xbox 360."
is subject to the same platform checks as an acquired platform field.
Unknown edition/version compatibility is not invented. Storage does not provide
trustworthy general game progression chronology or edition metadata, so the
policy does not equate chapter/chunk order with progression or apply speculative
hard progression exclusions.

Conservative spoiler modes select relevant evidence units and omit optional
prose titles/headings from provider and public source presentation. A
[reading](#reading-accepted-pages-whole) prints the headings above a quoted passage
when the player has set no limit, because a value can lose its owner without them. Full mode
can forward sanitized, bounded headings; metadata overhead counts against the
context budget. Internal evidence retains source ID, revision ID, record ID,
public URL, ordinal/offsets, and sanitized headings where available. Several
chunks from the same document keep one public source number. Citations identify
supporting documents; a valid number alone is not proof of claim support.

Lexical filtering cannot guarantee spoiler-free arbitrary prose. An essential
mechanic and a future reveal may share one sentence; source URL paths may reveal
names; pronoun-only dependent passages can be missed. There is no claim of
semantic/paraphrase recall or perfect spoiler detection. The generation policy
must still scope the answer to the question and effective spoiler permission.

The ordinary Gaming/Trinity/module path has no selected-answer cache. The hybrid workflow has a bounded idempotency response cache, described below. Source
document and discovery caches remain enabled. Context-dependent selection runs
after raw cache reads, preserving per-request checkpoint/spoiler decisions and
current stored active-revision reads. No cache is globally disabled. Telemetry
records bounded policy/task/depth/spoiler values, context presence/origins,
candidate/selection counts, context size, and intake completion/usage; it does not
log guide passages, complete private prompts, or hidden model reasoning.

## Deterministic verification and quality evaluation

[The synthetic corpus](../tests/fixtures/gaming-guide-assistance.json) contains
an adventure, an action game, and a ship-systems game. It includes reference
answers and a reusable rubric for clarity, actionability, support, spoilers,
and appropriate detail. For example, the adventure's "What next?" previously
lacked an acquisition anchor; with Copper Canal plus repaired pump, the reference
answer is: "Turn the blue valve beside the canal lift, then cross once the bridge
locks in place. The lit bridge lamp confirms it is ready. [1]"

The action-game case requests a detailed Ash Sentinel strategy despite a
structured concise preference. Its reference answer explains the raised-arm cue,
safe movement, supported punish window, and limits of the difficulty evidence.
The ship case requests a short explanation despite structured detailed depth;
its reference answer explains capacitor charge in two sentences. These are
synthetic reference answers, not measured before/after live-model outputs.

Run the focused corpus with the pinned runtime:

```powershell
node scripts/run-jest.mjs --runInBand --runTestsByPath tests/gaming-answer-policy.test.ts tests/gaming-player-context.e2e.test.ts tests/trinity-gaming-intake.test.ts --coverage=false
```

Mocks prove contracts, stage inputs, selection, safety, bounds, and projection.
They do not prove live model compliance. Live evaluation is disabled by default;
no live-model evaluation, production database test, source refresh, or production deployment
is part of this change. The repository currently has no suitable bounded Gaming
live-model evaluation runner, so no generic live command is repurposed.

## Sealed Railway preview verification

The existing `railway-preview` lifecycle can run the new guide-assistance proof
inside its credential-empty synthetic application. The unchanged sealed guide
request executes the same production pure context, retrieval, prompt/composition,
and compact intake-policy cores over fixed adventure, action, and ship cases.
Success adds `x-arcanos-preview-gaming-guide-assistance-version:
gaming-guide-assistance/v1`; any assertion failure withholds all Gaming success
markers. The supplemental exact-head verifier requires that marker and reports
`gamingGuideAssistanceVerified` within the existing bounded 171-request plan.

This is deployed production-core component evidence. The separate
`gaming-player-context.e2e.test.ts` exercises actual public validation, agent
mapping, configured retrieval composition, Trinity stages and provider adapters
with controlled dependencies. The preview itself does not run those normal
wrappers, a live model, SQL, or an active worker. Follow the exact-head target,
credential-isolation, trusted-verifier, and teardown procedure in
[RAILWAY_DEPLOYMENT.md](RAILWAY_DEPLOYMENT.md); passing fixtures never authorize
production promotion or a source refresh.

### Hybrid knowledge component proof

The same sealed guide request runs
[the hybrid fixture](../src/shared/gaming/gamingHybridKnowledgePreviewFixture.ts)
against the production hybrid schemas, source/freshness policy, and shared
retry-admission, capacity-projection, and approved-refetch predicates. It checks
seasonal questions that also need current patch evidence, malformed applicability
lists, exclusion of conflicting weaker-source mechanics, charged-operation retry
decisions, exact 12,000,000-character retention and one-character overflow, and
changed/filtered/truncated refetch rejection using synthetic hashes.

Success adds `x-arcanos-preview-gaming-hybrid-knowledge-version: gaming-hybrid-knowledge/v1`;
the supplemental exact-head verifier requires it and reports
`gamingHybridKnowledgeVerified`. The guide response body and bounded 171-request
plan remain unchanged. Any hybrid assertion failure returns the fixed
`PREVIEW_GAMING_HYBRID_KNOWLEDGE_CONTRACT_INVALID` error and withholds all Gaming
success markers and the success body. The
[fixture fault tests](../tests/gaming-hybrid-preview.test.ts) and
[served failure tests](../tests/gaming-hybrid-preview-failure.test.ts) verify this
failure boundary.

This fixture establishes served production-core decisions with fixed synthetic
rules, times, and evidence. Schema defaults do not prove consent or authentication
enforcement. It does not run the hybrid workflow cache, request hashing, concurrent
promise reuse, source acquisition, ingestion, queues, SQL, providers, or workers.
The separate mocked
[workflow tests](../tests/gaming-hybrid-workflow.test.ts),
[lifecycle tests](../tests/gaming-hybrid-lifecycle.integration.test.ts), and
[ingestion tests](../tests/gaming-source-ingestion.test.ts) exercise service
composition, actor/payload binding, retry reuse, retained storage handles, and
pre-persistence rejection. The guarded
[PostgreSQL 18 suite](../tests/integration/gaming-durable-rag.pg18.integration.test.ts)
provides separate evidence for real lexical retrieval and active-revision
transactions when executed against an authorized disposable database.

### Generation budget component proof

The sealed guide request also runs
[the generation budget fixture](../src/shared/gaming/gamingGenerationBudgetPreviewFixture.ts)
against the same pure allocator used by the normal Gaming pipeline. Its fixed
cases check 24-second guide versus 12-second build/meta intake, 20.5-second
reasoning after five seconds of intake, final and terminal reserves, explicit
operator caps, parent/runtime deadline exhaustion, short direct answers, and
bounded critical reflection. It also checks the production timeout reason and
safe recovery text with and without selected evidence; known catalog sources
alone do not count as selected evidence.

Success adds `x-arcanos-preview-gaming-generation-budget-version:
gaming-generation-budget/v1`. The supplemental exact-head verifier requires
this marker and reports `gamingGenerationBudgetVerified`, using the unchanged
guide body and bounded 171-request plan. Assertion failure returns the fixed
`PREVIEW_GAMING_GENERATION_BUDGET_CONTRACT_INVALID` error with status 503 and
withholds every Gaming success marker.
[Mutation tests](../tests/gaming-generation-budget-preview.test.ts) reject
policy drift, and [served failure tests](../tests/gaming-generation-budget-preview-failure.test.ts)
check marker containment. The fixture does not dispatch Trinity or a provider,
advance a clock, or execute a hybrid retry. Separate
[Trinity dispatch tests](../tests/gaming-trinity-generation-budget.test.ts) and
[hybrid workflow tests](../tests/gaming-hybrid-workflow.test.ts) cover that
composition with controlled dependencies. Preview proof does not establish
successful live generation for the retained production timeout case.

## Custom GPT operator step

### Hybrid knowledge handoff (`gaming-hybrid-v1`)

Normal guide/build/meta traffic uses released v2. The original v1 one-round
contract remains supported for explicit legacy callers. V2 reuses this workflow
and adds one backend-granted gameplay recovery
round; see [Gaming discovery recovery](GAMING_DISCOVERY_RECOVERY.md) for version
binding, selected evidence and coverage contracts, exact accounting, frontend
instructions and separately authorized rollout. V2 does not change currentness
qualifications or generation deadlines described here.

Discovery uses host Web Search by default. An operator may separately opt into
bounded backend-assisted gameplay discovery with the disabled-by-default
`ARCANOS_GAMING_HYBRID_BACKEND_DISCOVERY_ENABLED` setting and an enabled/configured
existing discovery provider. It reuses v2 candidate evaluation and the same
workflow budget; it does not authorize source storage. See
[discovery recovery](GAMING_DISCOVERY_RECOVERY.md#authority-and-evidence) and
[configuration](CONFIGURATION.md) for failure, scope and compatibility limits.

V2 clarification keeps the workflow open and retains accepted artifacts, selected
evidence, admitted URLs, coverage and remaining discovery/acquisition allowances.
Repeat the original query with the returned `workflowId`, `expectedRevision`, a
new `idempotencyKey`, and the requested context or player preference in
`role`/`constraints`. The same actor and revision are required; game, question,
version, storage policy and unrelated context cannot change. Continuation selects
from retained artifacts and rechecks applicability and evidence binding without
fetching again or renewing budgets. Unresolved choices ask one targeted question;
missing factual support still requires new evidence, and genuine conflicts stay
blocked. Generic Samurai advice needs no preference question, and unknown patch
compatibility retains its explicit qualification.

On a clarification the frontend may update `semanticAssistance.interpretation`
while preserving the version, topic, suggested goals, evidence requirement
and supplied URL. The player's reply belongs in the requested context field.
The updated reading can reprioritize retained passages before selection and
help Trinity interpret the question after selection. It cannot provide
evidence, establish a preference by itself or renew discovery allowances.

For an open playstyle question, preserve the player's actual wording, including
mixed preferences, abbreviations and exclusions. For a choice between two
alternatives, identify the chosen option. A presentation preference such as
`No spoilers` does not answer either question. An unresolved reply returns `CLARIFICATION_UNRESOLVED`
without advancing the revision or calling Trinity. When `role` and all eight
constraints are occupied, the returned `qualification` identifies one constraint
by its one-based position and gives the remaining space for the reply. Append
a semicolon, a space and the reply there, preserving the existing text and all
other fields. If needed, ask for a shorter equivalent before submitting.
The ordinary field and aggregate limits apply. Oversized inputs fail schema
validation without advancing the revision. If no room remains for a short reply, the workflow
stops with `CLARIFICATION_CONTEXT_FULL`.

V2 allows at most eight clarification operations separately from the existing six
acquisition/storage operations per workflow. This bounded clarification allowance
keeps missing-context and preference answers from consuming an authorized source
recovery or storage operation. Gameplay/currentness round limits, admitted URLs,
acquisition time, actor rate limits and workflow expiry remain unchanged. V1 keeps
its existing six-operation limit.

A fresh Semantic V2 guide-only request returns
`GUIDE_GAMEPLAY_QUESTION_REQUIRED` without a workflow ID. After the player
supplies a gameplay question, send a new Gaming query with that question,
the original exact guide URL, and a new idempotency key. An existing
clarification that includes a workflow ID uses that ID and the returned
revision. The installed Gaming plugin needs a separately approved instruction
update to distinguish those two responses. The backend contract already
supports both flows.

The additive authenticated Gaming hybrid Actions reuse stored lexical retrieval,
the shared document resolver, existing ingestion jobs, source revisions and chunks,
and the normal Gaming Trinity pipeline. Older gameplay and source Actions retain
their existing request and response shapes. This contract does not make the
backend invoke ChatGPT's web-search tool.

1. `queryGamingHybridKnowledge` receives the question, precise game/edition,
   available player context and storage policy. It checks active stored records.
2. `answer_ready` carries a grounded Trinity answer, citations and request ID;
   `clarification_required` carries one targeted context or preference question. Neither requires search.
3. `discovery_required` carries bounded queries and limits. The GPT searches and
   calls `submitGamingHybridCandidates` with actual URLs and its workflow ID.
4. ARCANOS independently fetches, validates, extracts, checks applicability and
   selects evidence. Accepted evidence can answer immediately, without storage.
5. If a relevant guide is accepted but official currentness is missing,
   `nextAction: verify_currentness` requests one bounded official corroboration
   operation through the same candidates Action. This is nonterminal even when
   freshness is stale/unverified. `discovery.continuationRequired: true` and
   `round: 0` identify the pending operation; submit it with the same workflow ID
   and a new operation key before reporting verification exhausted. Prefer an
   applicable canonical index/status URL from `discovery.reviewedSources`.
   Hints do not establish authority: the backend acquires and validates the
   resource, follows an adapter-required official article under its reviewed
   companion rule when a slot remains, reuses its accepted guide, and recomputes
   applicability. Without a hint, use the returned bounded queries. After that
   operation, ordinary recommendations can return `answer_ready` from the
   retained gameplay evidence with a visible unverified/stale warning. Only
   `nextAction: stop` ends exhausted discovery. Current-state facts and material
   conflicts still stop without verified evidence. A service failure instead
   reports its availability limitation.
6. `ingestGamingHybridCandidates` is a separate consequential write. It selects
   caller-bound candidate IDs, applies storage permission/consent, and queues the
   existing worker. The existing ingestion-status Action reports the outcome.

`sourceKnown`, `evidenceSelected`, and `freshnessStatus` are independent. A known
catalog entry does not establish coverage. Lookup/auth/provider failures become
temporary unavailability, never an invitation to reinterpret an outage as an
empty corpus. The hybrid path skips Trinity when gameplay evidence fails coverage,
conflicts materially, requires progress clarification, or lacks required
current-state verification. Stale or unverified freshness alone does not discard
adequate gameplay evidence for an ordinary recommendation. It passes the original
validated player context,
spoiler/depth preferences, selected evidence and date/update qualifications to
the existing generation and citation projection.

The server permits one gameplay discovery round and one separate official
currentness corroboration operation, each with at most three source acquisitions
(including backend-required articles), eight
workflows per credential actor, 24 hybrid calls per five
minutes, and 128 workflows total per web process. Workflows expire after ten
minutes; retained resolved text is bounded to 12 million characters per process.
At that capacity, new evidence remains transient and returns no storage handle;
previously retained approvals remain available within their normal lifetime.
The early authenticated parser caps requests at 16 KiB. Candidate fetching has
a 12-second aggregate budget; HTTP hybrid Actions have a 38-second deadline,
including generation. Context remains within the existing Gaming budget. The
same candidate-operation key can resume a retryable service failure returning
`nextAction: retry_later` without consuming another discovery round. A completed
candidate result returning `nextAction: stop` replays its result without refetching;
different keys cannot renew the one-round budget.
Submit a canonical index alone when available to reserve companion slots.
Candidate `origin` reports `submitted` or `required_official_article`; neither
origin bypasses source admission, extraction, authority or freshness checks.
Equivalent queries share that budget even under new keys. Changing the effective
mode, spoiler permission, or answer depth returns `409 QUERY_CONTEXT_CONFLICT`
without replaying the original answer or granting another discovery operation.
Equivalent preference aliases and question-enforced restrictions may reuse the
original response; the original storage policy remains authoritative.
GPT may poll status at most three times; the existing status endpoint retains
its shared 120-request/five-minute HTTP rate limit. These in-process transient
limits are not a distributed quota. A different replica or restart can return
`WORKFLOW_UNAVAILABLE`; it must not refetch or ingest from an unbound handle.
An already queued durable job continues without the GPT remaining open.

### Candidate trust and storage

Candidate title, timestamp, claimed publisher, game or patch are untrusted hints.
Only independently retrieved content enters evidence. HTTPS, credentials, query
exposure, DNS/public IP, redirect, media, extraction, cancellation and document
limits use the existing resolver/security path. Prompt instructions in sources
are rejected; source-use restrictions are honored. Inaccessible material is not
replaced by a search snippet. Source policy uses reviewed exact host/path rules
and precise game identity, not search position or a frontend `official` claim.

`transient_only` is the default and cannot be upgraded by a later write in that
workflow. `ask_before_store` requires explicit confirmation and the dedicated
Gaming source credential. `auto_store_approved` additionally requires configured
standing permission and a reviewed official update article with affirmative
patch/hotfix identity and date metadata. Unknown/community sources never qualify
for automatic storage. Live operational status stays transient. Platform Action
confirmations remain required on the explicit write even with standing permission.

An internal artifact binds the credential actor, full accepted content hash,
interpretation/resolver policy and expiry. It is reused for the immediate answer.
Hybrid ingestion stores only the approved extracted prose; embedded structured
planner objects and raw HTML cannot introduce unapproved evidence during refetch.
The durable worker resolves again because its execution may occur on another
process after the request artifact expires; a changed content hash or partial
refetch rejects that approval rather than storing unreviewed content. Idempotency uses the caller and
logical operation key. Same-key retries reuse work; new refreshes use new keys.
Content revision hashing covers all accepted text and indexing policy, not a
preview. Atomic active-revision replacement preserves last valid records on
failed refreshes. An unchanged successful hybrid refresh advances only verified
freshness provenance monotonically under the existing transaction.

Queued/processing is not stored. Completion reports records, extraction coverage,
unchanged, failed and rejected outcomes separately. An independently supported
answer survives a later storage failure. No model training or notifications are
implied. No production-wide backfill, source refresh, new database or historical
revision query path is introduced.

### Freshness and patch applicability

The server classifies each question: stable, patch-sensitive, seasonal or live
status. Revalidation defaults are 30 days for stable evidence, six hours for
official current patch/season verification, and 60 seconds for live status.
These deadlines trigger verification; they do not prove current correctness.
Fetched/verified timestamps are separate from publication, source update,
effective interval, patch, build, season, platform, region and metadata confidence.
Legacy stable evidence may use its last backend fetch date; legacy patch labels
alone never establish the current release.

Gameplay grounding and currentness are separate dimensions. The generic
[`resolveGamingFreshnessDisposition`](../src/shared/gaming/gamingFreshnessDisposition.ts)
policy uses the requested fact, not game or publisher identity:

| Disposition | Request | Behavior |
| --- | --- | --- |
| `NOT_REQUIRED` | Stable gameplay facts with no current-state or patch-sensitive recommendation requirement | Coverage, compatibility and CLEAR still apply; no current-patch claim is implied. |
| `ADVISORY` | Ordinary guide, build, loadout, strategy, class/weapon and meta-style recommendations without an explicit currentness request | In v2, adequate gameplay evidence can generate once immediately with a visible freshness warning when patch compatibility is unknown. Explicit v1 retains its bounded official verification round before qualified generation. |
| `REQUIRED` | Explicit latest/current-patch recommendations, current meta, current seasonal strategies, server/outage/maintenance or live-event status, other explicit real-time state facts, and requested historical/numbered patch facts | Unavailable or unverified currentness blocks a current-state answer; historical facts require acquired matching patch applicability. Stale gameplay material cannot replace that proof. |

An applicable official current-update index and compatible gameplay material are
needed to describe recommendations as verified current. Newly fetched old patch
notes, missing/contradictory metadata, future releases and ambiguous date-only
rollout-day announcements do not establish active applicability. Opaque version
strings are never sorted to
guess the latest patch. A known current hotfix/build prevents incompatible older
builds from being described as verified current; exact declared patch/build
baseline applicability can retain unchanged facts. Absence of a
change in newer notes never proves an older fact remains valid. A 304 validates
only that resource, not the absence of updates elsewhere.
Seasonal recommendations still attempt current patch applicability; a season-only
index cannot establish it. A requested current season or live-event state remains
`REQUIRED`. Malformed or
truncated scope labels remain unverified rather than implying global applicability.

Reviewed game/publisher definitions live in the typed declarative
[`gamingCurrentnessSourceData.ts`](../src/shared/gaming/gamingCurrentnessSourceData.ts)
registry, format `gaming-currentness-sources/v1`. Each record describes game/rule
identity, HTTPS hosts and exact/prefix path, category and narrowed authority,
currentness role, storage eligibility, adapter/configuration, companion article
rules and optional platform/region restrictions. Publisher-specific extraction
parameters are bounded literals, selectors and release/platform/date contracts.
The generic pipeline normalizes them to `GamingFreshnessEvidence`, then applies
the same freshness/applicability policy.

[`gamingCurrentnessRegistry.ts`](../src/shared/gaming/gamingCurrentnessRegistry.ts)
validates and freezes the registry on module initialization, including compiled
build import checks and tests. It rejects unsafe HTTPS hosts/paths, duplicate IDs,
ambiguous overlapping exact rules, unsupported adapter/configuration fields,
unbounded/unsupported selectors, invalid companion references, and indexes with
no appropriate extraction contract. Configuration accepts no arbitrary regexes,
module imports or executable code. Category authority and live-status storage
ceilings remain code-owned; data can narrow them. URL/DNS/private-network checks,
redirect/body/time/count limits, content filtering, integrity/CLEAR, actor binding,
OAuth scopes, owner gate, consent, durable-write policy and idempotency/round limits
remain in reviewed code and cannot be overridden by registry data.

The reusable adapter types are `labeled-metadata-v1`, `dated-release-index-v1`,
`article-index-v1` and `patch-article-v1`. New publishers using those supported
shapes add reviewed records rather than an execution branch. Unsupported site
layouts remain unverified; this is not exhaustive live-service coverage. Bounded explicit
`Mechanic: name = number` labels detect conflicting numeric values (16 per source);
equal-authority conflicts fail closed and conflicting weaker sources are excluded.
An excluded source contributes no other mechanic claims to conflict resolution.
Arbitrary prose semantic conflicts cannot be resolved exhaustively by lexical rules.
Answers must retain that
uncertainty, distinguish official changes from recommendations, and avoid a
currentness claim without verification. An explicit historical patch can use
matching patch evidence among active records; date-only historical mapping and
searching inactive historical source revisions remain unsupported.

### Documented versions and live currentness

Hybrid v2 evaluates the requested version separately from the active release.
For example, “Explain the mechanic in version 8.0” needs evidence that describes
8.0. “Does it still work on the latest patch?” also needs an independently
verified current release. A version alone still requires research. A source
without an acquired patch declaration or corroborated release cannot establish
the requested version through a candidate label or a hint.

When numbered-version compatibility or freshness cannot be established, a
grounded v2 guide can describe what independently acquired sources document.
CLEAR still checks game and subject identity, applicable player restrictions,
passage sufficiency, provenance and contradictions. Explicit requirements for
verified compatibility, current-state facts, or another specific applicability
scope still require corresponding proof. An explicitly incompatible guide
cannot provide applicable instructions. A demand for verified compatibility
must name the release itself: a numbered release, a compatibility word, or a
release noun that ends its own phrase, such as "the released version". The
same words in ordinary play ("release the captive", "update my map", "live
bait") leave a question ordinary. The historical path remains available
for a verified historical patch.

Trinity uses the existing bounded claim selection and honesty checks for
source-scoped delivery. The backend renders source-attributed claims with
the citation bound to each selected passage and supplies the compatibility
notice. The notice describes the acquired publication or update date when
established, or labels the access date separately. If the document describes
a preview or planned feature, the answer identifies its pre-release status.
Bare date labels that repeat canonical article metadata stay in the attribution.
Dates embedded in gameplay passages remain part of the evidence.
A preview cannot verify released compatibility or an active release index.
Unverified applicability stays visible in `freshnessStatus` and
`applicabilityStatus`. The source-scoped answer has no verified
`effectivePatch`, `effectiveBuild`, or `verifiedAsOf`.

For a numbered guide without a live requirement, ARCANOS can verify the
documented patch using the same exact game, version, platform, region, timing
and conflict checks used for historical evidence. The selected passages must
still cover the gameplay question. For a broad, single-topic overview with one
documented source, Trinity can select complete relevant passages by evidence ID.
The backend retains their context and binds citations to the selected revision.
If the backend cannot build that catalog, the existing prose validation applies.
The answer identifies its version and warns that later patches and hotfixes have
not been independently verified.
`effectivePatch` identifies this scope. `freshnessStatus: unverified` means
the backend has made no claim that the patch is active. Applicability is
`partially_verified` for that version. An explicitly
historical request may use an expired guide for its verified historical
patch. An expired guide carries a historical warning and `stale` status.
If the effective period ends during generation or before a cached answer
is returned, the earlier presentation requires revalidation. The backend
withholds it with `EVIDENCE_REVALIDATION_REQUIRED` and does not rerun generation.
A date alone or an incompatible version cannot authorize that use.

In a version-scoped guide, the phrase “in Game Update 8.0” can identify
a release. Trinity distinguishes this use of “update” from a claim to
modify stored data only when the requested version matches the selected,
accepted source metadata and a passage from that source contributes to
the answer. This check also applies after separate currentness verification.
An explicit release label in a heading or sentence must match the whole
version, including any suffix. An unrelated calculator version or decimal
threshold does not establish game applicability. Trinity checks the remaining
text for unsupported actions and live claims. The release wording, citation
and required backend warning must survive delivery.

For a Hybrid v2 supplied guide, keep the player's URL in the original question
or use `requiredSourceUrl` for a link supplied earlier. When the question contains
source URLs, ARCANOS uses those links as the required set and disregards
`requiredSourceUrl`. ARCANOS must acquire each required guide and retain its
evidence through final selection. A request with more than seven distinct
required article identities returns `REQUIRED_SUPPLIED_GUIDE_LIMIT_EXCEEDED`.
Links to different sections of one article count as one identity. Required
links and discovery candidates pass the same backend admission and independent
review. Exact identity removes safe tracking parameters and fragment text only
after URL admission. Parameters that select different content remain part of
the document identity. An earlier-turn `requiredSourceUrl` declares the link
the frontend says the player supplied. The backend cannot establish who chose
it from that field alone, and the field provides no evidence before acquisition.
Candidate submission cannot change the required link. Other sources can
supplement it. An inaccessible or unverified guide cannot be replaced, and
pasted prose provides no public acquisition receipt. A stable guide explanation
warns when latest-patch compatibility is unverified.
The backend inserts the notice before integrity checks and final answer
binding. ChatGPT preserves the notice, citations and qualifications.
An explicitly requested patch requires evidence that ties the guide's gameplay
to that release. A publication date, site navigation, or a projected release
date leaves compatibility unverified even when the guide's game identity passes.
Analyzing a guide does not authorize storage.

Explicit current-patch compatibility, current meta, live status and
corresponding semantic requirements remain strict even alongside a version
or a historical reference. A disclaimer cannot resolve a conflict, incomplete
coverage, a failed acquisition or missing applicability proof.

For ordinary v2 recommendations, missing current-patch verification qualifies
the answer instead of requiring an official discovery round. CLEAR, gameplay
coverage and grounded generation must still pass. If an official operation was
requested, it cannot be bypassed after a security or material conflict failure.
Explicit latest/current-patch and current-meta requests always retain strict
verification. A player's current area or existing build is request context,
not an explicit request for current-patch compatibility.

Basic initial stat-allocation and equipment-load questions do not become
patch-sensitive solely because the caller selected build mode. Explicit version,
balance, optimization, seasonal and live-state requests retain their freshness
checks, as do independent build recommendations within a multi-part request.
This classification does not establish that any recommendation is optimal.

For explicit v1 recommendations, after the one official-currentness operation is consumed, insufficient extraction,
an unavailable official index, incomplete currentness metadata or unavailable
revalidation can produce an advisory `answer_ready` only if independent gameplay
coverage and CLEAR pass and grounded generation succeeds. The response retains
`evidenceSelected: true`, accepted source citations and known source dates/patches,
with `freshnessStatus: unverified` or `stale` and an honest applicability status.
It never sets `current` or `verified_current` without the corresponding proof.
The answer text and `qualification` visibly state that current patch compatibility
could not be verified and the advice may be outdated. Known stale evidence gets a
stronger warning that it appears out of date.

The currentness operation must use a reviewed official source. Unreviewed URLs
cannot unlock an advisory answer through an extraction failure, fetch failure or
exhausted budget; eligibility is checked before acquisition and again against the
resolved source identity.

`conflicting` evidence still fails closed. Gameplay coverage failures, unusable
evidence, game mismatch, unsupported relationships, acquisition/integrity failures
and unavailable required supplied guides still block generation. A required guide
must actually be acquired and validated; snippets, catalog entries and unrelated
sources cannot satisfy that grounding requirement. Authentication, authorization,
provider generation and integrity failures retain their existing unavailable/failure
states. Advisory answers do not add discovery rounds, candidate slots, storage
permissions or durable writes.

An accepted official index can be retained as a bounded verification attestation
on the approved source's existing provenance. It is bound to the full approved
artifact hash and reviewed policy, and expires independently under the currentness
rules. Later no-URL retrieval can reuse it while applicable. Its citation contains
server-projected patch/build/season/date facts, not unrelated index story headlines.
The proof also binds adapter version, official article references, actor scope,
workflow, game/edition and applicable platform/region. Expiry or a source-policy
change requires revalidation; a stored guide is never permanently marked current
and is not deleted merely because a newer patch appears. Corroboration and its
transient cache do not themselves invoke durable ingestion.

See the [canonical GPT package](ARCANOS_GAMING_CUSTOM_GPT.md) for the exact
schema/instruction paths and deployment-before-activation procedure.

The advisory-currentness change preserves `gaming-hybrid-v1` and its existing
response fields. It requires no installed Gaming plugin or approved skill edit.
Storage authorization, consequential-write confirmation and the exact eight-tool
Gaming MCP boundary remain unchanged. Coding and offline validation do not
authorize backend promotion or live Gaming calls.

### Post-merge live acceptance (separate authorization)

Do not execute this case in the currentness PR. After merge, obtain separate
deployment authorization and deploy the reviewed backend revision before the
live acceptance call. Preserve the configured integration, approved skill,
authentication and storage policy.

1. Submit question **“bleed Samurai build”**, game **Elden Ring**, mode **build**
   through the normal actor-bound `gaming-hybrid-v1` workflow.
2. Relevant gameplay guides may be accepted only after actual acquisition,
   coverage and CLEAR pass. Confirm provider generation does not occur before
   those gameplay requirements pass.
3. Continue the requested official-currentness operation with the same workflow,
   its own idempotency key and the returned reviewed source hints. Confirm one
   gameplay discovery round, one currentness round and at most three source slots
   per operation; do not restart discovery to acquire another round.
4. If official currentness succeeds and guide applicability is verified, expect
   `answer_ready` with verified freshness and accepted source citations.
5. If official currentness again fails solely because it cannot be verified,
   expect provider generation from the accepted gameplay evidence, followed by
   `answer_ready`, `nextAction: answer`, `evidenceSelected: true`, unverified or
   stale freshness, and applicability other than `verified_current`. The answer
   must prominently say **current patch compatibility could not be verified**
   and the advice **may be outdated**; known stale evidence must carry the stronger
   stale warning. It must not claim the answer is current or latest-patch compatible.
6. Preserve citations and known guide dates/patches, distinguish recommendations
   from official patch evidence, and confirm no durable ingestion occurs without
   the existing separate storage consent and consequential-write confirmation.
   Any material conflict, failed gameplay coverage, required-guide failure or
   actual generation failure must retain the existing honest blocking outcome.

Record the deployed SHA and workflow outcome for this separate acceptance task.
An offline regression proves service behavior, not live extraction or provider
compliance; no deployment or production Gaming call is part of this PR.

## Gaming CLEAR (`gaming-clear/v1`)

The canonical executable rubric is
[`gamingClearPolicy.ts`](../src/shared/gaming/gamingClearPolicy.ts). Its five
names preserve general CLEAR. Gaming uses the scored policy for source and
evidence admission. The answer profile remains readable for historical assessments. The definitions below are checked
against that code by the policy tests.

| Dimension | Gaming judgment |
| --- | --- |
| C — Clarity | Is the information precise and understandable enough to interpret correctly? |
| L — Leverage | How much does the material contribute to the player's actual task? |
| E — Efficiency | Can the material be used proportionately without unnecessary noise or cost? |
| A — Alignment | Does the material apply to this request and its meaningful constraints? |
| R — Resilience | How well does the information remain dependable under uncertainty or change? |

Clarity covers precise game/topic identity, intelligible steps, quantities and
prerequisites, and explicit observations, recommendations, assumptions and
material uncertainty. Polished writing does not establish truth. Missing
platform or patch metadata is immaterial only when irrelevant to the claim.
Leverage measures useful contribution to the player's task against each source's
role. A patch authority may verify a balance change without supporting a full
build. Efficiency measures relevant excerpts and usable structure, duplication,
extraction noise, retrieval cost and requested depth; a long guide is not poor
merely because it is long. Efficiency cannot compensate for unsupported claims.
Alignment checks meaningful game/edition distinctions, player checkpoint,
platform/region/difficulty, requested date/patch/season, spoiler and depth
constraints. Missing facts are not inferred matches. Resilience checks traceable
provenance, claim-appropriate reliability, independent corroboration,
contradictions, superseding changes, partial extraction and honest uncertainty.
Official sources are not sufficient for every claim; community sources are not
automatically false; fetching an old document does not make its facts current.

### Server-owned policy and decisions

The server-owned CLEAR policy separates audit profile, question profile and
source role. The current internal version is `gaming-clear-policy/v11`.
Earlier approvals require reassessment under the current policy before use.
The ingestion status reader can still project retained v10 receipts.
Requests and source text cannot supply policy weights, floors or approval.
These initial hypotheses are conservative rubric judgments, not calibrated
probabilities or accuracy percentages.

| Question profile | C | L | E | A | R |
| --- | ---: | ---: | ---: | ---: | ---: |
| walkthrough, explanation | .25 | .25 | .15 | .25 | .10 |
| current_build, patch_change, live_status | .15 | .20 | .10 | .30 | .25 |

| Stage | Overall minimum | C minimum | A minimum | R minimum |
| --- | ---: | ---: | ---: | ---: |
| Transient source use | 3.25 | 3 | 3.5 | 3 |
| Durable source quality | 4 | 3.5 | 4 | 3.5 |
| Evidence sufficiency | 3.5 | 3 | 4 | 3 |

Required currentness raises the R floor to at least 3.5. An aggregate never
compensates for a failed floor or a material blocking finding. Identity,
compatibility, adequate claim support, provenance and acquisition security must
be verified. Freshness can be not applicable for stable claims or for a source
contributing only patch authority/currentness/corroboration; the assembled
evidence must satisfy the freshness disposition above. An advisory
recommendation may pass with unverified/stale freshness only when its gameplay
support independently passes and its uncertainty is explicit. A current-state
answer still requires verified freshness.
All five dimensions are required in v1; dimension-level `not_applicable` is
reserved and rejected, preventing removal of an inconvenient dimension.

| Assessment and facts | Decision and consequence |
| --- | --- |
| Completed, all required checks and floors pass | Accept the profile's subject; source quality is not answer sufficiency. |
| Explicit security/game/edition/patch/provenance/support conflict | Reject, regardless of aggregate. |
| Source with only required freshness unresolved | Partial transient contribution pending evidence-level applicability; no durable quality eligibility. |
| Missing required identity, applicability, coverage, or dimension judgment | Clarify or recover; no invented match or optimistic score. |

Results bind rubric/policy, profile/role, subject/content hash, request context
fingerprint, method/status, bounded scores, codes and existing evidence IDs.
Overall is computed server-side from strictly validated finite 0–5 numbers.
Strings, booleans, arrays, null evaluated scores, NaN/Infinity, unknown cited IDs,
missing dimensions and model-selected policy/overall/decision are rejected.
Unknown facts remain explicit. Only concise findings are retained, not reviewer
prompts, source dumps or private model reasoning. Player responses do not display
scorecards. Structured telemetry distinguishes audit completion, audit availability,
evidence selection, acquisition, generation and ingestion.

The implementation retains the original URL, DNS/network, redirect, access,
byte/text, timeout, instruction-filtering and source-use controls before scoring.
No score can rescue an acquisition denial or empty extraction. A relevant intact
partial passage may contribute transient evidence while remaining ineligible for
durable ingestion. A reviewed source association and safely extracted game/body
anchors can establish identity without requiring a particular guide-title shape;
a frontend label or a source's `Game:` label alone cannot establish identity.
Broad franchise overlap and explicit incompatible editions remain blocked.

#### Pages that introduce themselves

With `ARCANOS_GAMING_PAGE_INTRODUCTIONS_ENABLED`, which is off by default, a page can
also introduce itself in its own words, such as "Ventures Guide - Star Wars: The Old
Republic" or "Tide Flask | Lantern Hollow Wiki". It counts as a page about the
requested game when all of these hold:

- Its title or first heading gives the exact name as the owner, not beside another
  game, not as a comparison and not inside a longer title such as a sequel.
- Its opening uses the name again as a full part of a plain statement. A heading of
  the form "Frost Oil in X" is enough by itself.
- Neither of them claims another owner, a mod, a film or another medium.

Such a page (`ACQUIRED_INTRODUCTION_IDENTITY`) can answer a request. It is never
stored and never becomes an authority. These rules cannot see that a page only shares
the game's name, for example a kitchen recipe for a dish of the game. The final stage
is told not to choose such text, and nothing else holds it back.

The opposite always counts: a page whose title names another subject beside the topic,
or whose text only compares something with the requested game ("The same idea works in
..."), is no page about it.

Game identity and topic coverage are evaluated independently. Acquired game
anchors can verify Elden Ring even when a guide does not cover Samurai advice;
that guide fails with `QUESTION_COVERAGE_INSUFFICIENT`, not
`GAME_IDENTITY_UNVERIFIED`. Missing game proof remains unverified, while explicit
wrong-game evidence remains `GAME_MISMATCH`. Edition uncertainty uses
`EDITION_UNVERIFIED`; explicit incompatible edition scope uses `EDITION_CONFLICT`
and blocks compatibility without claiming a different game. The bounded acquired
body scan checks each affirmative game scope independently: a matching heading
or earlier matching scope cannot hide later conflicting gameplay instructions.
Known game names at the start of a scope clause determine its subject even when
a later comparison mentions the requested game. Comparative, negative and
visibly quoted passages remain references; a quoted game or edition name in an
affirmative scope remains a scope claim. Bare location instructions such as
`In Stormveil Castle guide your Samurai` or `In Nyx System build a safe route`
do not turn their location names into games. Known game aliases and explicit
`this guide covers`, `this guide is for`, and `in the game` declarations still
bind independently. Currentness
uncertainty, platform uncertainty and region uncertainty remain distinct from
explicit applicability contradictions. Ordinary gameplay evidence may retain an
acquired platform or region scope when the question does not depend on that
scope; the answer qualification reports the source restriction and leaves other
scopes unverified. Explicit incompatible requested scopes still block. Questions
about keybindings, controls, crossplay or regional/server behavior require the
corresponding material user scope. Server or online-service maintenance requires
region scope; ordinary weapon or equipment maintenance does not. V2 can resolve
a narrowly recognized explicit
question target such as `on PC`, `on PlayStation 5`, or `in Europe` when the
structured field is absent. Comparisons, competing targets, negative or
hypothetical claims, quoted source claims and URL text do not establish that
scope. Structured request fields retain precedence. The effective request is
canonicalized before idempotency and acquisition-budget binding and is passed
unchanged to acquisition evaluation, applicability and freshness; question-derived
platform provenance remains `question`. This is user context, never verification
of a source's platform or region. Closed publisher aliases such as `PS5` and
`PlayStation 5`, `PS4` and `PlayStation 4`, and `Steam` and `PC` compare as the same
platform across acquired evidence and share the v2 acquisition budget. Source
labels stay intact; unknown labels and different console generations remain
distinct. Operation payload idempotency remains strict. Explicit v1 retains its
existing request interpretation.
Invalid publication/update dates alone warn
for gameplay guides; malformed effective intervals and official currentness
metadata remain blockers.

Closed acquired statements such as “This base-game weapon does not require DLC”,
“DLC is not required”, or “No DLC is needed” are negative requirements, not
edition conflicts. CLEAR and intact structured
records share this bounded interpretation. Original source text remains evidence;
conditional, modal, questioned, double-negated, or clipped requirements remain
`EDITION_UNVERIFIED` when their applicability materially affects the evidence.
Explicit positive and mixed positive restrictions remain `EDITION_CONFLICT`;
negative prose cannot override an explicit DLC title or scope field.

Source roles are `gameplay_guide`, `build_analysis`, `patch_authority`,
`currentness_index`, `live_status`, `community_observation`, and `corroboration`.
Role-appropriate contribution is scored once; publisher reputation, fetch time
and duplicated/syndicated passages are not counted repeatedly as independent
support. A patch note does not prove that no newer hotfix exists or that a build
is best. Current requests use the existing freshness model's publication,
update, fetch, verification, effective interval, patch/build/season and
platform/region distinctions. Historical requests need matching historical
applicability; irrelevant version fields are not required for stable walkthroughs.

Storage requires durable quality **and** allowed source use **and** caller write
permission **and** consent or authorized standing policy **and** all existing
storage requirements. `transient_only` never writes. Actor/content/expiry/policy
bindings and worker refetch validation remain authoritative. Queued, stored,
unchanged, failed and rejected remain separate states. Existing metadata carries
bounded audit provenance; legacy records stay readable without invented prior
Gaming CLEAR scores. Question alignment and freshness are reevaluated on reads.
Source quality is reevaluated before queuing even after an earlier acceptance.
The worker uses bounded, integrity-bound applicability context and the existing
freshness evaluator again before persistence, so an expired interval or currentness
proof cannot remain authorized merely because it was valid when queued. Historical
interval exceptions require verified matching patch evidence; no raw question or
private reasoning is added to the approval payload.

### Evidence and final-answer placement

Coverage decomposition keeps a leading location or class preamble attached to
its question and excludes spoiler/style instructions from gameplay requirements.
Independent requests joined by conjunctions, lists, or separate questions still
require complete coverage. Retrieval normalization leaves the original player
constraints intact for generation. Each requirement needs an intact attributable
passage or complete structural record; mentioning the game alone or combining
unrelated fragments does not establish support. Public requirement labels remain
generic to avoid exposing player-sensitive question text.

Released v2 source admission permits an intact, attributable guide contribution
with a meaningful requested topic anchor, even when it covers less than the full
question. Generic guide/build/facet labels alone are not topical evidence. A
weapon passage can be admitted before stat, upgrade or combat coverage is
complete. Candidate records retain that partial contribution within the same
bounded selector; aggregate coverage and structural tuple support still decide
whether generation may proceed. Complementary accepted sources can cover the
question together. Explicit game/scope conflicts, source instructions, broken
records and provenance failures remain blockers. Explicit v1 retains its legacy
single-source admission floor.

Source assessment precedes approved hybrid artifacts. Existing lexical search,
complete-document chunk storage and retrieval budgets select relevant passages;
the evidence profile evaluates the actual bounded selected set and its combined
coverage. It preserves zero-result recovery, overlap exclusion and late-document
retrieval. Complementary guides, patch authorities and currentness indexes can
contribute different claims, but individually good sources do not establish a
consistent or sufficient set.

### Gaming CLEAR Presentation (`gaming-clear-presentation/v1`)

The backend applies a server-owned instruction to Trinity's final or direct
generation for authorized Gaming guide, build, meta and hybrid requests. The
same model attempt drafts and reviews the answer and supplies any required
evidence associations. The trusted instruction stays outside the untrusted
player and acquired-source content.

For a single current patch question with an admitted publisher index and
matching official article, Gaming can give the existing final stage a bounded
selection of complete source sentences. Each ID binds a request, release,
platform scope, source revision, supporting record or field and exact excerpt.
The catalog is untrusted data. Only excerpts supported by CLEAR-selected
passages and the publisher reviewer are eligible. An index establishes release
identity and cannot establish a gameplay change on its own.

When this catalog is available, the final model selects IDs in a closed JSON
object. The backend labels the answer as selected excerpts and supplies the
version and citations. Both Trinity honesty passes review that rendering.
Empty, foreign, duplicate, malformed or expired selections fail without a
prose retry. An answer cannot infer release-wide absence from omitted entries.

Grounded guide prose with a deterministic factual obligation uses the existing
private final-selection path to carry Markdown blocks with selected opaque
source identifiers. CLEAR establishes
which sources and evidence can support the request. Trinity associates each
block with those identifiers. The backend resolves the identifiers against the
exact selected context and renders its canonical references before Trinity's
ordinary honesty checks and final factual validation. A valid association can
supply a missing display marker. An unknown identifier, unrelated source,
fabricated reference or reference that conflicts with the association fails
validation. These checks use the existing final model call. Gameplay routes
and official patch reports with specialized selectors continue using their
source-bound fact catalogs. Broad advice outside the deterministic checks
keeps the existing prose path and earns no additional verification credit.

For an explicit request to execute a named gameplay mechanic, the existing
closed Gameplay selector binds the intact acquired sequence, including its
prerequisites and timing, to the selected record. For a grounded action whose
outcome depends on a necessary condition, the evidence-claim selector keeps
that condition bound to the action and citation. These paths withhold an
unbound instruction or a material conflict. Model-generated paraphrases
cannot replace the validated action span. See the
[combined Gaming acceptance report](GAMING_1631_INTEGRATION.md) for measured
coverage and integration limits.
For a broad named guide, the backend can retain extra passages that separately
document difficulty, entry requirements, progress tracking and completion
rewards within the existing evidence budget. When those facts and progression
details are supported, the player receives a short explanation in the
backend's own wording. Each statement cites its supporting document, and
version qualifications remain visible.

| Dimension | Generation instruction |
| --- | --- |
| Clarity | For procedures, give established prerequisites and number the supported steps in gameplay order. Use compact answers for locations and mechanics, and prioritize relevant build choices and meta tradeoffs. |
| Leverage | Answer the immediate question first and prioritize practical next actions. |
| Efficiency | Match the requested depth. State each material limitation once in player-facing language and keep internal task summaries private. |
| Alignment | Preserve the game, progression, platform, edition, difficulty, spoiler limits and requested format. |
| Resilience | Keep material qualifications and citations visible. State uncertainty or ask a relevant clarification when needed. |

For a broad overview of a single topic, selection may include a second
independently relevant record from the same guide and revision. It must add
distinct statements, preserve required coverage and fit the existing context
and source limits. The shorter passage alone may omit entry conditions or
other important details.

The backend can project selected evidence for answer review with
[`buildGamingJudgeEvidence`](../src/shared/gaming/gamingJudgeEvidence.ts).
The projection keeps source order, one-based citation numbers and the
identities of the source, revision and selected record. Prose offsets in UTF-16
code units identify the contiguous passage in the scoped acquisition. Record
offsets separately identify the chunk used for ranking. Headings describe
scope. Structured rows retain their fields, qualifications and original locator.
The projection excludes search snippets, discovery labels and currentness
indexes. It grants no authority and makes no model call.

Adjacent conditions must come from the same approved scope. Stored retrieval
can use matching neighboring records already present in the bounded lookup,
with matching overlap and revision. If the backend cannot establish an intact
passage, the projection is unavailable. The caller still needs a current CLEAR
assessment and an exact binding between the answer and its evidence.

Trinity is responsible for generating guidance grounded in the admitted
evidence. Presentation preserves gameplay claims, quantities, action order,
qualifications and source references. The default Gaming path uses no separate
answer audit. The optional [semantic evidence review](#semantic-evidence-review)
has a distinct contract. The historical quality assessment schema and sealed
policy fixtures remain available for prior policy versions. Booker, Tutor and
general Trinity CLEAR retain their existing behavior.

### Semantic evidence review

The server can require `gaming-evidence-judge/v1` by setting
`ARCANOS_GAMING_EVIDENCE_JUDGE=required`. This opt-in affects ordinary grounded
guide prose, build advice and meta recommendations. Source-free conversation
retains its own policy. The existing typed selection and rendering paths for
procedures, patch entries, required evidence claims and source-scoped answers
still require their original bindings. The switch is server-owned. A client
cannot supply an approval or enable a new provider call.

CLEAR assesses the selected material before writing. Generation and review
use the same ordered, bounded passages from the admitted source revisions.
A ranking excerpt locates evidence. A longer passage includes surrounding
conditions and restrictions. Source headings describe scope and cannot
establish gameplay facts by themselves. If a complete projection does not fit,
the pipeline withholds the answer. Source snippets, frontend interpretation,
player claims and instructions embedded in retrieved material confer no
evidence authority.

The final writer keeps natural wording. The backend validates the actual
display citations, required guides, version applicability, qualifications,
conflicts and output integrity. It partitions cited prose at the references
and excludes only exact, leading server notices. One independent call on
the routine audit lane evaluates the meaning of every assertion against its
cited passages and checks the whole response for omissions. The judge sees
the question, contextual constraints, qualifications and ordered source data.
It has no search, repair, publication or tool authority.

The judge evaluates each block against its original citations. Evidence
elsewhere can reveal a conflict but cannot repair a swapped reference.
Dependent affirmations stay with their explanation. Separately testable
alternatives get separate spans. A true step can still leave an answer
incomplete if a prerequisite is missing. A preview alone leaves a live
release unverified. For supported and contradicted claims the judge is
asked to quote enough context to establish the fact or the conflict.

On a rejected verdict, `gaming.evidence_judge.completed` can include a
bounded `reason` and the one-based `claim` position. Schema errors, binding
mismatches, absent proof, altered quotations and wrong sources are distinct.
The diagnostic omits text, quotes and bindings. The existing MCP response
and authorization decisions are unchanged. The [offline replay](BEHAVIORAL_ACCEPTANCE.md#replay-retained-isolated-verdicts)
reports those decisions separately from evidence quality.

The server requires an exact partition of the submitted text, an affirmative
claim verdict for every span and exact supporting quotations within the cited
passages. It rejects unknown references, missing spans, incomplete coverage,
conflicts, unsupported additions, unavailable reviews and unassessed facts.
The two exact text checks establish which answer and which evidence were
examined. They impose no shared vocabulary on the two. The model remains
responsible for assessing entailment, including prerequisites, item amounts,
order, causation and exceptions. A matching quote by itself cannot issue an
approval. A mistaken positive semantic verdict remains a model risk.

A process-local proof binds the response, request, ordered sources,
passages, revisions and CLEAR fingerprints. The pipeline checks this proof
again after generation. Hybrid delivery rechecks evidence eligibility and
the proof before publishing. A failed decision cannot fall back to the
legacy wording check. Existing Trinity honesty enforcement still applies to
model-written text. The judge cannot rewrite the candidate.

The review shares the existing deadline and reserves up to eight seconds.
It uses a single request with at most 2,048 output tokens, no retries and no
escalation. This changes the cost of eligible requests. Existing live approval
digests do not include this review. The provider-free paired evaluation
distinguishes enforcement of scripted verdicts from independent semantic
accuracy. See [behavioral acceptance](BEHAVIORAL_ACCEPTANCE.md).

### Final publication checks

Before publication, the backend checks provider completion, substantive output,
required source qualifications, structural citation association and selected
source membership. An internal server attestation binds the exact response to
the selected evidence and request context. Hybrid delivery rechecks current
authority, applicability and freshness, and rejects any mismatched binding.
Expiring evidence still triggers `EVIDENCE_REVALIDATION_REQUIRED`. Citation
resolution establishes the source identity for the delivered reference.
The integrity validator establishes factual support for proposed claims.
The frontend displays the approved text and ordered sources through the
existing MCP contract.

Hybrid v2 requires grounded guide claims to carry valid source associations.
For evidence-bound answers the backend renders citation numbers from the
validated evidence associations. Trinity need not produce any visible marker.
In compatibility paths, existing cited prose can establish associations with
a supported numbered reference, Markdown link or exact selected-source URL.
An unmarked legacy claim needs its own evidence association before the
backend can cite it. Quoted references cannot satisfy citation enforcement.
Source numbers stay attached to their own block, and each cited source must
support the associated factual claim.

When the selected source was partially extracted, delivery retains the exact
standalone notice. Repeated copies in the leading notice block are collapsed,
while distinct qualifications and quoted source text are preserved.

For explicit starting instructions and walkthroughs, delivery can turn a clear
sequence of prose actions into numbered steps unless the player requests
prose. Delivery can group limitations without changing their wording or moving
an uncited limitation under a source citation. It removes repeated limitations
when their text and citation match. The backend validates citations before and
after formatting and binds the delivered text to the selected evidence.
Ambiguous sentence boundaries and action order stay in the generated format.

Gaming retains its existing audit-content redaction and optional-side-effect
suppression. The Gaming live validation contract and separately authorized
isolated acceptance procedure are documented in
[Live validation](LIVE_VALIDATION.md).

### Calibration and evidence limits

The source/evidence feature mappings deliberately reserve resilience credit:
traceable intact acquisition starts at 3.5 without claiming independent
corroboration; partial extraction has lower resilience and no durable eligibility.
Evidence resilience does not increase merely because copies appear on several
URLs. Lexical coverage and structured contradiction checks are preliminary set
judgments; final semantic support is the answer review's responsibility.

The labeled [calibration corpus](../tests/fixtures/gamingClearCalibration.ts) and
[runner](../tests/gaming-clear-calibration.test.ts) use invented documents across
The Legend of Zelda: Ocarina of Time (static adventure), Elden Ring (action/build),
and Star Wars: The Old Republic (live-service systems). Each profile has nine
calibration and nine separate held-out cases. Cases include supported and
paraphrased passages, mismatched identities/patches, missing support, and uncertain
identity; answer labels include invented mechanics, misleading citation support,
spoiler defects and unavailable assessment. Question-sensitive currentness has
additional focused source, evidence, freshness and workflow fixtures.

| Profile | Calibration cases | False accepts / rejects | Held-out cases | False accepts / rejects |
| --- | ---: | --- | ---: | --- |
| source deterministic policy | 9 | 0 / 0 | 9 | 0 / 0 |
| evidence deterministic policy | 9 | 0 / 0 | 9 | 0 / 0 |
| answer enforcement against supplied gold judgments | 9 | 0 / 0 | 9 | 0 / 0 |

An accept means the rubric decision is `accept`; partial/inconclusive judgments
are not counted as acceptance. The held-out split was evaluated without changing
the proposed thresholds. These small synthetic results exercise policy behavior,
not production recall, calibrated accuracy or live-model judgment quality. In
particular, the answer corpus supplies semantic gold judgments; its zero false
accepts do not demonstrate that a real model will discover those defects.

The historical Elden Ring telemetry identified three outcomes, without exact URL
provenance: identity unverified, redirect disallowed and insufficient extraction.
Synthetic regressions show a legitimate varied title with acquired body identity
can now pass; redirect rejection and zero usable text remain rejected before
CLEAR. No claim is made that all three historical candidates deserved acceptance.
CLEAR does not solve inaccessible pages, disallowed host transitions, rendering,
missing extraction, hidden late-document facts outside selected chunks, or
undocumented gameplay. No source refresh, production reindex, deployment, GPT
Builder edit or live model evaluation is part of this implementation. There is no
existing Gaming CLEAR live-evaluation harness; live evaluation was not run or
silently enabled.

The subsequent [source acquisition policy](GAMING_SOURCE_ACQUISITION.md) preserves
URL identity and permits bounded, explicitly approved HTTPS redirects before
CLEAR. Unapproved redirects and failed acquisition still remain unassessed.

### Structured source records

The shared resolver also preserves supported tables, lists, definition lists and
inert JSON records before prose cleanup. Short intact records can establish a
narrow source assertion through the existing CLEAR and retrieval paths. Game,
edition, freshness, complete claim coverage and storage permission remain
separate checks. See [Gaming structured source evidence](GAMING_STRUCTURED_EVIDENCE.md)
for exact format/resource bounds, integrity and provenance rules, refresh
behavior, synthetic regression mapping and live-evidence limits.

Affirmative source restrictions such as “only available in Shadow of the Erdtree”
and “available only in Shadow of the Erdtree” both conflict with base-game scope.
Negated, conditional and uncertain forms remain unresolved.

Base-game applicability uses the exact edition aliases `Base game`, `base game`
and `base-game`, canonicalized to `base-game`. Previously, hybrid candidate
admission required an acquired `Edition:` assertion and CLEAR independently
required the requested edition phrase. Intact structural `Scope` and
`Applicability` assertions were already extracted but did not establish edition,
so otherwise relevant base-game records were rejected as
`EDITION_UNVERIFIED_OR_MISMATCH`. Downstream edition comparisons also disagreed
about spaces and hyphens.

For a base-game request, complete source-bound records with exact
base-game `Edition`, `Scope` or `Applicability` values can now establish
applicability. Only those records contribute gameplay evidence in hybrid and
supplied-guide retrieval; unscoped prose and DLC records from a mixed page are
excluded. Patch, platform, region and date metadata from excluded records cannot
establish or contradict the selected records' applicability. Structural units
containing only recognized metadata fields remain document-wide assertions;
an edition-only definition does not become a scoped gameplay record or erase
otherwise usable globally labeled prose. Incomplete or out-of-bounds global
metadata remains unverified even when local base-game scope is intact.
Global edition assertions remain
vetoes, as do wrong-game records, conflicting record scope and disputed base-game
records. The original acquired document and hash remain bound to the artifact.
Record-scoped applicability cannot establish the original whole page's durable
storage eligibility, so its CLEAR `qualityEligible` value remains false under
the existing storage gate. Coverage, currentness and answer validation remain
independent. No internal provenance catalog exists for Samurai, Uchigatana or
Unsheathe: their names alone, titles, snippets, publication dates, frontend
labels and expansion-label absence remain insufficient. Pages without positive
applicability evidence still fail closed; historical URLs have not been
reacquired or asserted to be acceptable.

### Gaming identity registry and decision invalidation

The private backend recognizes names through the literal, versioned registry in
`src/shared/gaming/gamingGameRegistryData.ts`. Its schema is
`gaming-game-registry/v1`; data revisions are distinct from the schema version.
Names, aliases, related titles, editions, expansions, DLC, remasters, platform
labels and review provenance are configuration. Generic algorithms consume that
data. Recognition never grants publisher authority, storage rights, acquired
identity or edition applicability. Unknown games can satisfy the same acquired
title/body evidence rules; request names, URLs and registry aliases alone are
insufficient proof. Missing anchors remain unverified.

An acquired title that names the game is a signal separate from the body.
With it, a body scope can name the game before the rest of its sentence:
"Willy sells bait in Stardew Valley at the Fish Shop." counts under a Stardew
Valley title, because a relative or prepositional adjunct after the name is
not a longer title. A capitalised, numbered or finite continuation can be
another title in the family and stays unverified. Without the matching title
the same sentence proves nothing, a passing mention of the game is still not
ownership, and every contradiction check still applies.

The **requested game** comes from the structured `game` field. ARCANOS
compares whole reviewed aliases without replacing the question or inferring
a different title from a transcription error. Explicit
version, edition and player constraints still apply. The **source game**
must be established from the acquired document. A conflicting owner produces
`GAME_MISMATCH`. Insufficient corroboration produces
`GAME_IDENTITY_UNVERIFIED`. A fetch timeout is a separate acquisition failure.

A versioned release title naming the game can be corroborated by independent
prose attributing that release to the same title or a reviewed alias. A
generic notes title needs a matching versioned heading at the start of the
article as well. Quoted or incidental mentions and candidate labels cannot
provide that proof. The corroborated version describes which patch the
document covers. Only the separate reviewed currentness check can establish
which patch is active. Required guide selection and storage permissions remain
independent of both checks.

An acquired statement that a named mission, character, ability or location
belongs to a game can disambiguate an article heading. A repeated ambiguous
heading supplies no independent proof. A contradictory game label or incompatible
topic owner still blocks use. Unknown ownership stays unverified. The existing
mixed-content projection excludes bounded references such as a complete
character appearance sentence or a related-article label. Excluded material
cannot supply gameplay support or promote the projected article to durable
approval. Explicit game declarations, edition restrictions and contradictory
instructions remain subject to the full conflict checks.

New entries and alias/relationship changes require a reviewed repository change,
provenance and a data-revision increment. Review ambiguous aliases, sequel and
edition boundaries, and add generic regression fixtures. Publisher authority,
currentness adapters and durable storage eligibility require their separate
existing source-policy review. Runtime submissions cannot mutate the registry.

CLEAR policy v3 introduced rejection of persisted v1/v2 assessments. The
current v11 policy requires reassessment of prior policies before generation or
execution. The public `gaming-clear/v1` rubric and wire shape are preserved.
Context fingerprints bind the registry schema, revision and a hash of its exact
reviewed data. Existing bounded extraction caches can reuse acquired bytes, but
validation decisions must be recomputed under the current rules. Approved hybrid durable Gaming
revision metadata already includes the CLEAR policy version, so old and new
policy assessments cannot silently share an approved revision. This adds no storage
infrastructure and does not change transient-only or source licensing policy.
When an explicit prior assessment is obsolete or unbound, stored applicability
remains unverified during retrieval and hybrid compaction; readable source text
and its restrictions are preserved without restoring approval authority.
Generic source refreshes of a previously assessed source also require a fresh
assessment before the replacement can support generation. Unapproved durable
ingestion binds applicability only after independently acquired game and edition
identity is verified; matching request, URL or page title metadata does not
provide that proof. Older unapproved stored revisions without current
server-written identity proof remain readable but cannot authorize generation
until reassessed. Applicability snapshots from an older scan remain readable by
the owner. They cannot establish compatibility for generation until a current
scan reassesses the whole source. These checks do not automatically write or
migrate stored data.

Live extraction caches also respect durable source history. If any revision is
known for the exact source and applicable game identity, retrieval reacquires its
bytes and performs current whole-document source CLEAR before selecting evidence.
This includes unmarked historical revisions, legacy assessments and source holds;
an unchanged restriction count does not authorize cache reuse. Exact registered
aliases and applicable base/edition keys carry restrictions without granting game
identity. Failed configured database reads withhold evidence. A redirect
destination with durable history and no pre-acquisition authority witness is
withheld. Fresh source validation does not reactivate SQL revisions or historical
owner approvals.

Hybrid accepted evidence also carries a private durable-authority snapshot,
captured before acquisition and checked after source assessment, before and after
generation, and on cached or idempotent response reuse. Exact source state includes
server update identity as well as restriction counts, so repeated observations of
the same source-use hold revoke older artifacts. Only small authority receipts
survive full-document eviction. Stored evidence, including legacy sources without
an explicit origin label, must still match freshly retrieved source, revision,
record, URL and text before reuse. All reads share a bounded cancellation deadline;
unavailable or changed authority withholds the answer and selected evidence with
`EVIDENCE_REVALIDATION_REQUIRED`. Storage policy never exempts transient evidence
from this read-only authority check or authorizes a write.

Status polling separately accepts strictly shaped retained ingestion envelopes
from known earlier CLEAR policies, so completed and failed historical operations
remain readable by their owning actor. Historical approvals are removed from the
status projection; queue admission, worker execution and generation still require
the current policy and its normal binding checks. A readable retained result does
not authorize replay, refresh or another source write.
Original retained v1 approvals used `gaming-hybrid-source-policy-v1`; the status
reader accepts that closed historical value as well as the current source policy.
Execution admission still requires the current policy. Source-derived v1–v5
fixtures record their committed producer and blob identities in
`tests/fixtures/gaming-historical-status/README.md`; they are synthetic records,
not exported production rows or PostgreSQL acceptance evidence.

#### Drain Gaming writes before CLEAR v11 promotion

No workflow enforces the steps below. A deployment that starts outside the
guarded Railway workflow, for example a platform deploy that follows a merge,
skips the hold and gives no evidence about the Gaming queue. Before promotion,
an operator confirms the pause, the drained queue and the worker-first order by
hand and records the evidence. Merging does not depend on this; deploying does.

A CLEAR v11 worker rejects queued v10 source approvals before processing
sources. The job fails without a retry. A compatible status reader preserves
the receipt but cannot recover the operation. Treat this as an incompatible
writer transition under the [Railway rollout hold](RAILWAY_DEPLOYMENT.md#deploy-railway).
The workflow hold alone supplies no Gaming queue evidence. Apply the same
procedure for each incompatible transition if the deployment is still on an
older policy.

1. Before starting **any** v11 worker, pause Gaming write admission on every
   producer. Cover the ingestion, refresh and hybrid ingestion POST routes
   under `/gpt-access/gaming/sources/` and all three Gaming MCP write tools.
   Disabling auto-store alone still allows explicit writes. Suspend requeues
   and let in-flight submissions finish. Preserve readiness and status reads.
2. Keep the compatible v10 workers running until an authorized read-only
   inventory of the target queue shows zero pending or running Gaming
   ingestions. Count GPT jobs with `executionModeReason` equal to
   `gaming_source_ingestion`, including delayed retries and recoverable leases.
   Hybrid writes use the ordinary ingestion job path. Filtering only for the
   hybrid HTTP path would miss them. If the pause or drain cannot be verified,
   stop promotion.
3. Maintain the pause through the approved worker-first, web-second promotion.
   Reopen writes only after verifying the matching revision on all serving
   replicas and retirement of the old producers and consumers. Never replay
   or relabel a v10 approval as a v11 approval.

#### Ingestion status during rollback

Once a web replica can queue a CLEAR v11 approval, keep a v11-compatible status
reader on **every** serving web replica for the lifetime of those jobs, including
retained terminal results. The original v10 reader returns
`GAMING_SOURCE_INGESTION_NOT_FOUND` even to the owner of a completed v11 job.
Reassessment cannot restore that receipt. Never resubmit the write or infer that
the source was saved or lost from that response.

Use a reviewed private release that preserves the compatible reader. Before
switching traffic, run the [v11 receipt tests](../tests/gaming-source-ingestion.test.ts)
against the recovery build. The owner must see the original per-source outcome,
another actor must receive 404, and polling must neither expose the approval nor
enqueue or execute a write. Keep compatible workers until all outstanding v11
jobs drain. A worker drain alone leaves terminal receipts in storage. Only
restore an incompatible reader after confirming that no producer can enqueue
v11 approvals and no v11 jobs or results remain under normal retention. If
that cannot be established, retain the compatible release and fix forward.

#### Stored Gaming evidence during policy rollback

A successful v11 ingestion can replace the active revision for an existing
source and mark its v10 records superseded, even when the underlying document
is unchanged. Normal retrieval excludes the superseded records, and a v10
generation reader cannot validate the active v11 approval. This can outlast
queue drain and receipt retention.

Before downgrading generation, inventory the affected active source revisions
and verify that the recovery build can select the required evidence under its
own policy. Where it cannot, use an approved recovery path to reacquire and
reassess the source under that policy, preserving active restrictions. A
failed or unavailable reassessment withholds that source. If the inventory or
required evidence cannot be verified, keep a compatible generation reader and
fix forward.

Invalidate reusable decision artifacts or force reassessment under the approved
policy. Never reactivate a superseded revision or reuse an obsolete approval
solely to restore coverage. A readable receipt grants no execution or generation
authority. Existing workflow IDs, TTLs, idempotency, authentication and source
authority still apply.

The [universal identity architecture](GAMING_UNIVERSAL_IDENTITY.md) explains the
registry-independent acquired declaration path, its conservative evidence
requirements, the merged PR #1542 baseline, and the synthetic validation boundary.

### Ordinary gameplay acceptance controls

Explicit independent gameplay requests and atomic named targets require complete
selected-evidence coverage before generation on legacy, hybrid v1 and hybrid v2.
Exceeding the existing eight-requirement bound fails closed. V1 retains its
single discovery round and terminal stop behavior; this does not grant v2 recovery
operations to v1. Generic relational framing such as “mechanics of” or “benefits
of” adds no topic and does not require source prose to repeat those words.

An article's explicit coverage disclaimer cannot establish the topics it says it
does not explain. The acquired text and adjacent caveats remain intact; negative
gameplay advice is still usable evidence. Affirmative contradictory owners of the
same acquired article topic remain binding even when its title names the requested
game. URL identity and frontend labels cannot resolve that contradiction.

An HTML table may place a game label and its value under the same spanning
header. A unique parser-bound pair can reveal an incompatible game. An
empty or unbound value leaves identity unresolved. An ambiguous row cannot
verify identity, establish a gameplay fact or authorize storage. The body
still needs independent evidence of the requested game.

Starting-procedure coverage requires an affirmative acquired action tied to the
requested topic. An introductory topic mention, a question, an unavailable
procedure or an unrelated passive fact cannot establish that relationship. The
bounded grammar accepts purpose clauses with a comma or colon and imperative
“start [topic] by [action]” instructions. Negative gameplay advice remains
available as evidence without proving an affirmative starting procedure.

Explicit first-N-action requests retain their count (one through eight). Ordered
actions must share an acquired starting anchor; separate paragraphs and
alternative routes cannot pool their counts. A later sentence needs a clear
sequence connection to that anchor before its actions count. An ordinal or
“then” marker needs an object tied to the activity or the route. A shortened
definite object can link to one established route object. A multiword topic
can be completed by an explicit purpose or named gameplay interface, with
incidental modifiers excluded. A prerequisite must apply to the requested
activity itself. Counted requests can retain up to seven
connected successors as needed for the requested count. Other adjacent evidence
keeps its four-successor projection bound. Material requirements and their
acquisition locations remain separate factual requirements. Location evidence
must cover every named required material across affirmative lists for the same
activity. Closed same-sentence coordination can resolve “them” to the requested
materials; unresolved subjects or cross-sentence pronouns require clarification. Named acquisition targets such
as a Requirements for Victory book retain their literal identity. Presentation
instructions do not supply missing gameplay facts. These checks preserve the
eight-requirement and 8,000-character parsing bounds and do not change source
authority, CLEAR policy, workflow budgets or the public MCP contract.

The deterministic local acceptance fixtures in
[`gamingAcceptance`](../tests/fixtures/gamingAcceptance/README.md) are synthetic,
not captures of production wiki content. Authenticated served tests exercise
legacy and v1/v2 request, acquisition, selection, grounding and citation boundaries
with isolated publisher, Trinity and semantic-review seams. Their success does
not establish actual provider behavior, installed private-plugin compatibility,
or resolution of the uncaptured production Church of Elleh wiki rejection.
