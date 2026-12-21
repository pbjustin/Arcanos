# Block-text passage catalog: test expectation changes

Captured 20 December 2026 on the local preparation branch
`prep/1631-heading-extraction`. Extraction commit `c262063` keeps each acquired
heading, paragraph and list item on its own line (review finding R8). It was
merged onto #1631's head `0a047a9` as `df441eb`. Commit `c81a476` makes the
passage catalog read that block text:

- Each paragraph or list item that ends a sentence and answers a part of the
  question is its own passage. A line that does not end a sentence, such as a
  page title or a heading, is never offered or printed, and it is not read as
  a condition.
- The blocks that a passage depends on stay with it: explicit limits and
  dependent continuations, as before; a following limitation that answers no
  part of the question on its own and continues the passage's topic; the next
  block when only the two together answer a part of the question; and the
  route section that the article scope keeps as the continuation of the
  passage's last sentence.
- When a passage of a paragraph group cannot be printed, the group offers no
  passage. If a part of the question is then left without one, no catalog is
  offered and the existing prose validation applies.

This file records every test expectation that changed and why, and the tests
that pass without a change. "#1631" below means the runtime at `0a047a9`.
"First block catalog" means `df441eb` with the first uncommitted catalog
change, which made each block its own passage without the dependent-block
rules. Responses were captured by running the named test on each runtime.

## Changed expectations

| Test | Old expectation | New expectation | Why the old expectation became invalid | Evidence that facts, order and citations are preserved |
| --- | --- | --- | --- | --- |
| `tests/live-validation-gaming-adapter.test.ts` › `executes the checked-in Elite gaming-guide-positive profile with explicitly authored source bytes` | The printed passage matched `^Elite Dangerous system colonisation This independently authored synthetic fixture exercises deterministic validation\. Requirements and getting started In the game Elite Dangerous,`. The test comment called this a known R8 limitation that the expectation recorded until headings and paragraphs were kept apart. | The printed passage is exactly the fixture's authored answer followed by ` [1]`. The response contains neither heading nor the fixture's introduction. | The old pattern pinned the R8 defect: the page heading, the fixture's introduction and the section heading were fused into the first paragraph. Extraction now keeps them on separate lines, and the catalog prints no heading line and joins no unrelated paragraph, so the defect the pin recorded no longer occurs. | On #1631 the passage was the three fused lines followed by the five gameplay sentences and ` [1]`. On the candidate it is the same five sentences, in the same order, with the same ` [1]`: obtain a colonisation claim from a colonisation contact before beginning; select an uninhabited system and purchase the claim; travel to the system, deploy the ship and deliver the requested commodities; complete the deliveries before the deadline; check the project requirements before committing the claim. Only the page heading, the section heading and the fixture's statement about itself are gone, and none of them is gameplay. The response, sources (`[{ index: 1, url: https://www.elitedangerous.com/news/system-colonisation-guide }]`), notices and binding assertions are unchanged. The first block catalog dropped the fifth sentence, a dependent limitation of committing the claim. The candidate keeps it with its passage because it limits the passage's action, answers no part of the question on its own and shares the passage's topic. |

No other test expectation changed.

## Tests that pass without a change

The first block catalog failed 23 tests in the signed suite
`tests/gaming-guide-answer-delivery.integration.test.ts`. All 23 pass on the
candidate with their original expectations. The signed suite, its evidence
selection model and the evaluation scripts are unchanged, so the replay
adapter digest is unchanged.

| Tests | Why the first block catalog failed them | What the candidate delivers | Evidence that facts, order and citations are preserved |
| --- | --- | --- | --- |
| `GTA IV opening mission controls`, the 15 cases of `delivers the next step from the adjoining route section …` and `prints the server citation for the opening passage …` | The selected article scope is the lead, the route heading "To The Apartment" and the route section. Only the lead was offered. The route section answers the question only as the continuation of the lead, and nothing joined it across the heading. The simulated draft restates the route, so it matched no passage and the answer was withheld. The single #1631 passage spanned the two blocks only because the heading was fused into it. | One passage: the lead and the route section that the article scope verified as its continuation, without the heading line. | #1631 printed "After watching the introduction where Niko and his fellow passengers step off the cargo ship at Liberty City, Roman has arrived to collect you. Once you're in his car, you'll need to drive him back to his apartment. To The Apartment Follow the yellow marker on the radar. This is your GPS indicator for the apartment. [1]". The candidate prints the same text without "To The Apartment". The checkpoint, the prerequisite (get into Roman's car), the action order (drive him to his apartment, following the yellow marker) and the single citation to the supplied guide are unchanged. |
| `citation binding for the broad Ventures overview`, 7 cases | The broad documented overview can quote a passage only when all of it is attributable topical gameplay. The answering paragraph begins "In the game Star Wars: The Old Republic," and fails that check, as the whole record did on #1631. With block text, the announcement line "New features are coming to SWTOR in Game Update 8.0: difficulty modes and two new Ventures." passed alone and became the whole catalog. The question moved to the closed contract with nothing that answers it, and the answer was withheld. | No catalog: the paragraph group whose answering passage cannot be printed offers none. The question keeps the prose route with checked citation associations, as on #1631. | On both runtimes the final stage uses `gaming_prose_citations_v1`. For `delivers authored entry, progression, and rewards as asked …` the delivered response is identical, byte for byte: the version 8.0 notice, then "Classic Ventures have five stages. [1]", "Players join Ventures by creating a new Venture character. [1]" and "Players earn Origin Story gear for completing Venture stages. [1]". The withheld cases stay withheld for the same reasons. |
| `authored adversarial procedure facts through authenticated MCP` › `binds materials and their acquisition locations through ordinary them anaphora` | "Where can I find them" is answered by the shop paragraph only together with the paragraph that names the materials, because "them" are the materials that paragraph lists. No single block answered that part, so no catalog was offered, and on the prose route the draft was withheld with `INVALID_GENERATED_ANSWER`. That was the actual cause. | One passage: the materials paragraph and the shop paragraph that completes the answer to the second part. It covers both parts. | #1631 printed "Elite Dangerous system colonisation guide In the game Elite Dangerous, system colonisation uses settlement projects and construction deliveries. Inspect the settlement manifest to plan construction deliveries for an existing colony. For system colonisation, the required materials are palladium and water. Buy palladium at the refinery market and collect water at the extraction market. [1]". The candidate prints "For system colonisation, the required materials are palladium and water. Buy palladium at the refinery market and collect water at the extraction market. [1]". Both materials, both locations, their pairing and the citation are unchanged. The title line and the unrelated introductory paragraph are no longer printed. |

## Added tests

`tests/gaming-block-passage-catalog.test.ts` adds 18 focused tests. They show
that headings are never offered or printed; that each dependent-block rule
joins its block (a following limitation, a block that completes a part, the
verified route section) and leaves out another instruction about a subject
the passage never names, other materials, and a section that is not the
verified route;
that a paragraph group with an unprintable passage offers none while another
group in the same record keeps its passages; that a heading is not read as
the condition of a conditioned action while a sentence still is; and the
route continuation rules shared with the article scope. Four of them fail
with the first block catalog, one for each dependent-block rule and the
group rule. Ten fail with the #1631 paragraph catalog.

## Six frozen corpora

The six corpora and their freezes, expectations and earlier receipts are
unchanged. Replayed on the candidate, every one of the 100 provider-free rows
has the same outcome, stop, reason, candidate shape, final-candidate
observation and checks as on #1631. Only timings and per-run fingerprints
differ. The [replay receipts](receipts/README.md) record this for `main`,
#1631 and the candidate with one replay adapter.
