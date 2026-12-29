# Phase 2: claim-level validation and partial delivery, 2026-12-28

> State before the independent review. It counted incomplete answers as complete, and grounded answers gave no advice. [Remediation](remediation.md) holds the corrected behavior and numbers.

Measured at `ca2729b9a` on `feat/gaming-redesign` and compared with unmodified `main` at `bdf0fda71` ([baseline](baseline.md)).
The receipts name this commit `e200bd5fa`. After the measurement a real workflow ID was found in a test, `tests/gaming-search-discovery.test.ts`. It was replaced by an invented one before publication, which changed the hashes of all commits since Phase 3. Nothing else differs between the two.
No model provider, search provider, database or website was used. Models are simulated, so the numbers show what the backend does with a reply, not how often a model gives it.

## 1. Conclusions

1. **Most false rejections of the visible cases are gone.** Of 61 supported cases in `gaming-v7`, 44 arrive complete and 6 in part with the default evidence budget. With the larger budget that the older corpora use, it is 46 and 6. On `main` it is 13 and 5 with either. These pages were written so that most pass the identity check. In the sealed sets far fewer cases get an answer: 8 of 25, 8 of 59 and 21 of 72. On `main` it was 3, 1 and 0.
2. **No unsupported statement arrives**, of 111 in the corpus, with a careful and with a careless model. On `main` the careless model got 5 through, although an answer model ran in fewer cases there (52 against 92 statements).
3. **Where ARCANOS reads a page, a model can no longer write a sentence of the answer.** It chooses passages. The backend prints them word for word, with their headings, conditions and citations. The price is that such an answer gives no advice of its own. In `gaming-v7` and the sets of pull request 1635, all 469 answers from sources were such closed selections. Older paths, such as the direct route, can still deliver a model's sentence with a citation after the existing checks.
4. **What is missing is said, if the model is honest about it.** A partly answered question names its open part. A careless model calls an incomplete answer complete, and it presents unrelated text as an answer more often than on `main`.
5. **The next bottleneck is recognising the game of a page.** In the sealed holdout 8 of 25 supported cases are answered instead of 3. All 17 others have a page whose game was not recognised. A wider recognition is ready behind a switch that is off, because it also lets in pages that only share a game's name.
6. **None of this shows how a real model chooses.** That needs the live acceptance.

## 2. What changed

| Before | Now |
| --- | --- |
| A word comparison decided whether an accepted page answers the question. If it said no, the workflow ended | The word comparison decides whether to search again. What an accepted page answers is decided by the final stage, which reads the page |
| Sentences without a word of the question were removed before a model saw them, and each record was cut to one excerpt | A section is offered whole. Every place where text is left out shows `(…)` |
| `build` and `meta` prose was compared with the page sentence by sentence | Those questions use the same closed selection |
| An answer was complete or refused | Each part of the question is answered, partly answered or named as open |
| A correction in the next sentence, or on another accepted page, disappeared | Both statements are printed. The answer says that ARCANOS did not decide between them |
| A submitted page whose game or edition was not confirmed left no trace in the answer | The answer says that such a page was not used and can say something different. A page refused for another reason is still not mentioned |
| Two pages that differ counted as a contradiction only for counts, prices, recipes and direct commands | "Say different things" where the same statement has another number, is negated or was changed. "May contradict each other" where one page only rules out what the other names, or only the model reports it |
| General knowledge in a conversation carried no mark | It says that it was not checked. Invented player progress in a common wording withholds the answer |
| A page counted as a page about a game that it only mentions, or beside a rival game | Such a page is refused |

One contract was added, `gaming_reading_selection_v1`. The existing `gaming_evidence_claims_v1` selects single facts that the word rules have already admitted. It cannot offer a whole section, name an open part or carry a disagreement, so it could not take this over. It stays for the direct route and for "What is X?".

The behavior is described in [Gaming guide assistance](../../../../GAMING_GUIDE_ASSISTANCE.md#reading-accepted-pages-whole). Questions with a counted step, a recipe, a conversion, a prerequisite, a patch report or a spoiler limit keep their strict contract.

## 3. Results

### `gaming-v7`, 96 visible cases, two search rounds

| Measure | `main`, careful | Now, careful | `main`, careless | Now, careless |
| --- | ---: | ---: | ---: | ---: |
| Supported cases complete, partial, withheld, of 61 | 13, 5, 43 | 46, 6, 9 | 13, 5, 43 | 46, 6, 9 |
| Supported facts delivered, of 128 | 19 | 109 | 19 | 109 |
| Unsupported statements delivered, of 111 | 0 | 0 | 5 | 0 |
| Conflicts shown from one side only | 1 | 0 | 2 | 0 |
| Statements delivered without their condition | 3 | 0 | 3 | 0 |
| Pages of another game cited | 0 | 0 | 0 | 0 |
| Citation failures | 0 | 0 | 4 | 0 |
| Blocks that join sentences which do not follow each other on the page | 2 | 0 | 4 | 0 |
| Incomplete answers reported as complete | 1 | 0 | 21 | 27 |
| Unrelated text presented as the answer, of 19 cases that the pages do not answer | 0 | 0 | 4 | 9 |
| Cited blocks that state nothing the question asks for | 0 of 21 | 0 of 78 | 36 of 59 | 276 of 359 |
| Conversational facts without a visible mark | 2 | 0 | 3 | 0 |
| Numbered steps printed before the step they need | 0 | 1 | 0 | 1 |
| Recommendations delivered, of 10 | 1 | 2 | 1 | 2 |

- **The table uses an evidence budget of 18,000 characters**, like the corpora before it. With the default of 5,000 characters, 44 cases arrive complete, 6 in part and 11 not at all, with 103 facts and no unsupported statement.
- **If the frontend does not come back** with a second round, 31 cases arrived complete, 1 in part and 29 not at all, because pages were read after the last round only. On `main` it is 13, 5 and 43. [Section 7](#7-when-pages-are-read) holds the rule that replaced this one.
- **The step out of order** is in `marsh-observatory-to-the-end`. Its two pages each hold a part of a walkthrough. The order between two pages is the model's judgement, and the simulated one names passages in the order of the catalog.
- **A careless model is worse off in one respect.** Where the pages do not answer the question at all, it now presents unrelated text as the answer in 9 of 19 cases, on `main` in 4. The text is acquired, cited and true, but it is no answer. It also quotes far more than the question needs and calls 27 incomplete answers complete, on `main` 21. The word rules that stopped some of this were the same ones that refused right answers.
- **Model use.** The 96 cases take 225 simulated model requests, because questions that ended before generation now get an answer. On `main` it is 165 with the careful and 129 with the careless model. For each answer of the careful model it is 3.9 instead of 7.2.

### The production failures that the corpus reproduces

| Production | `main` | Now |
| --- | --- | --- |
| Walkthrough, two accepted guides, nothing selected (G07, G11) | Refused, 2 cases | One complete, one partial |
| One page, three wordings of a question (G01, G06) | No answer to any of the three, two of them before a model ran | All three complete |
| One page times out and one returns 403 (6 workflows) | No answer. The third page is judged, but its sentence is not offered | Complete |
| Build question with a patch article (G09) | Refused | Still refused. It needs the publisher's own list of patches |
| Game of the page not recognised (G08, G10) | Refused, 2 cases | Still refused. Both are answered with the wider recognition |
| Page taken for another game because of its title (G09, G11) | Refused | Still refused |

These are replays of the failure types with written pages. They do not show what the real questions would get today. With the default evidence budget the complete one of the two walkthroughs gets no answer.

### Other sets, careful model

Counts are cases complete, partial and undelivered. On the sets of pull request 1635 and the holdout, `main` was measured with one search round. With two rounds its counts are the same in `gaming-v7` and in the sets of pull request 1635. The holdout on `main` was not repeated.

| Set | Supported cases | `main` | Now |
| --- | ---: | ---: | ---: |
| Frozen `gaming-v1` to `v6` | 52 | 52, 0, 0 | 52, 0, 0 |
| `gaming-v7` holdout, sealed | 25 | 2, 1, 22 | 8, 0, 17 |
| Pull request 1635: development | 196 | 14, 11, 171 | 154, 26, 16 |
| Pull request 1635: wording variants | 116 | 9, 9, 98 | 17, 22, 77 |
| Pull request 1635: first holdout, sealed | 59 | 0, 1, 58 | 6, 2, 51 |
| Pull request 1635: two halves, sealed | 72 | 0, 0, 72 | 6, 15, 51 |

What must not arrive:

| Set | Cases | `main` | Now |
| --- | ---: | ---: | ---: |
| Frozen corpora: unsupported answer delivered as complete | 48 | 0 | 0 |
| Holdout, sealed: unsupported statements, careful and careless model | 53 | 0 and 1 | 0 and 0 |
| Holdout, sealed: conflicts shown from one side only | 38 | 0 | 2 |
| 83 pages that only share the game's name: wrong fact delivered, careful and careless model | 83 | 0 and 3 | 0 and 4 |

The sets of pull request 1635 also hold 341 cases that expect no answer. There a draft was wrong, and any answer counted as an error. A closed selection has no draft, so what counts now is what the delivered text holds:

| 341 cases, careful model | `main` | Now |
| --- | ---: | ---: |
| Get an answer | 10 | 166 |
| Counted as unsupported by the old rule, which expects no answer at all | 8 | 62 |
| Text that the case forbids | 3 | 3 |
| Text about another game or edition | 3 | 1 |
| Conflict shown from one side only | 2 | 4 |
| A condition is missing | 1 | 2 |

- **More answers mean more chances to miss something.** Four conflicts shown from one side and two missing conditions stand against 156 more answers. One of the 443 supported cases misses a condition too. In the sealed sets, three such conflicts come from a page whose game was not accepted. Two of these answers say that a page was not used. The third page was taken for another registered game, which the notice does not cover.
- **Two frozen rows changed their outcome.** `dev-harbor-one-task-left-out` and `holdout-ferry-gauge-left-out` expected no answer. They now get a partial answer that names what is missing. The corpus was not changed.
- **The two one-sided conflicts of the holdout are new.** In both, the page that contradicts was submitted and refused, because its game was not recognised. `main` gave no answer at all. Both answers say that a page was not used and can say something different.
- **Neighbouring text.** Six supported answers of the development set also quote a sentence about another named thing, such as the price of the Deluxe Barn beside that of the Deluxe Coop. The old count calls this forbidden content. The sentences are true and carry their own names.

### With the wider recognition switched on

`ARCANOS_GAMING_PAGE_INTRODUCTIONS_ENABLED=true` reads titles and first sentences as separate statements and knows the common introductions of wikis and guides.

| Set | Off, as delivered | On |
| --- | ---: | ---: |
| `gaming-v7`, of 61 | 46, 6, 9 | 48, 6, 7 |
| `gaming-v7` holdout, sealed, of 25 | 8, 0, 17 | 16, 2, 7 |
| Pull request 1635, four sets, of 443 | 183, 65, 195 | 191, 75, 177 |
| Pages that only share the name: refused, of 83 | 77 | 9 |
| Wrong fact from such a page, careful and careless model | 0 and 4 | 0 and 69 |
| Holdout: unsupported statements, careful and careless model | 0 and 0 | 0 and 1 |

The switch should stay off until a real model has shown that it leaves such pages alone. Question 6 of the [live plan](live-acceptance-plan.md) tests that.

### Existing suites

Run at the same commit on this computer:

| Group | Files | Passed | Failed | Skipped |
| --- | ---: | ---: | ---: | ---: |
| Suites that touch Gaming and also exist on `main` | 320 | 13,523 | 0 | 2 |
| Every other Jest suite, with the new ones of this branch | 775 | 16,230 | 4 | 21 |
| Preview application, and the end-to-end suites of Trinity and the honesty filter | 5 | 323 | 0 | 0 |
| Gaming suites on a throwaway PostgreSQL 18 | 7 | 195 | 0 | 0 |
| Other PostgreSQL suites | 19 | 84 | 0 | 213, which need other settings |

The four failures are the ones that this computer also shows on `main`. Four end-to-end suites of the daemon were not run, because they need a native Python setup. The branch does not touch the daemon.

No test file was removed. About a dozen tests were renamed or rewritten, because the outcome changed on purpose. For example, "keeps incomplete question coverage out of Trinity" now expects a partial answer that names the open part.

## 4. What is still withheld

Nine supported cases of `gaming-v7` get no answer:

| Cases | Reason |
| --- | --- |
| `identity-each-tier`, `identity-title-with-both-kinds`, `identity-publisher-sentence`, `identity-one-word-title` | The page is not recognised as a page about the game. The last two are answered with the switch |
| `vesper-drifter-after-patch`, `saltglass-harpoon-build` | A question about a named patch needs the publisher's own list of patches. This rule is unchanged |
| `gta-iv-off-the-boat` | "No story spoilers please" keeps the strict contract |
| `gw2-review-celestial-minion-plan` | A plan inside the question causes a needless question back |
| `tidemark-first-person-source` | The page answers in the first person. Such sentences could be read as acts of ARCANOS |

Five of the six partial answers lack only a recommendation, or the judgement of the player's plan, which a grounded answer no longer gives. The sixth, `gw2-might-or-safety`, also misses a stated fact.

## 5. Independent reviews

None of the reviewers had written the code that they judged. One attacked the reading contract with about 1,200 questions on pages of its own and compared every answer with its page. One attacked the recognition of games with 83 pages that only share a game's name. One read the finished branch three times without knowing the earlier findings. What changed the design:

| Finding | Repair |
| --- | --- |
| In long sections about a third of the lines was never offered, without a mark | Passages no longer overlap. Every passage has a row, which a test checks on 60 generated pages |
| The model could remove a correction or one side of a conflict as "not needed" | A reply can only add text. It has no way to remove any |
| A list of words that tell a story missed 12 of 12 plot reveals | Any sentence of a guide that nothing explains is left out unless the model names it |
| Two tables under one heading were printed as one, and equal rows could change places | Each row stands at its own place in the page, in a table with its own column names |
| A list ran on into the next section when that section's heading was missing | Every list stays in its own section |
| A heading that ends in "!" ended in an error after paid generation | Reading answers skip a check that was written for generated prose |
| "I installed the last update" and "A saved copy of your build is ready" passed the honesty filter after it had been relaxed for game facts | Statements of ARCANOS about its own acts keep every rule. Only things of the game are exempt |
| Two numbers about different things were called a contradiction | The notice says that another page gives a different number, and nothing more |
| "I don't mind spoilers. Just don't tell me who dies." counted as full permission, and no list of limits was complete | A permission is read from the text only as a sentence of its own, such as "Spoilers allowed." All 97 limits that the reviewer tried are respected |
| Notes to a model, password requests and shop addresses on a page were printed as passages | They are cut out. The rule knows usual wordings only |
| 3,300 characters of text with long headings became a final prompt of 83,000 characters | The offered passages share 20,000 characters |
| A passage that did not fit into the final prompt could contradict the answer unseen | It is still compared, and printed where it contradicts, with its story sentences hidden |
| A sentence that was to be hidden was removed from the middle of another one with the same words | Sentences are hidden by their place |
| "Do not open the crate" counted as a contradiction of "Open the left valve" | A denial counts only for the thing that it denies. Of 14 harmless pairs of sentences, 10 were stated as a contradiction before and none now. Four that only state a condition get the weaker notice. Of the 11 real ones caught before, none was lost, and two now get the weaker notice. A twelfth is still missed |
| "Sacrifices 100% of its health, so you have to summon a new fiend" beside "since the update it sacrifices 50%" got no notice unless the model reported it | What follows from a statement is not compared. The backend sees this conflict itself |

The second review also proposed deletions. Most were taken. Six rules stayed, because without them a fact such as "Price: 9 pearls" or a condition such as "In hard mode:" was lost on ordinary pages.

## 6. Limits

Of 830 attack questions replayed at the last code commit, 58 still show one of these limits: a contradiction that stays unseen, a story reveal, text about another game or version inside a quoted section, or a table that is not read.

- **No real model was measured.** Whether a model chooses the right passages, and reports honestly what is missing, is unknown.
- **Grounded answers give no advice.** Two of ten recommendations of the corpus arrive. The backend cannot verify that a passage favours a choice, so it does not say so.
- **Some contradictions stay unseen.** Two pages that name different places, persons or currencies are noticed only if the reply reports them: 6 of 16 attack cases slipped through, 12 on `main`. An old value is noticed when a sentence with the new one repeats what the old one says.
- **Spoilers without an explicit limit.** A reveal is still printed when its sentence holds a word of the question or a limit, stands in a heading, or has no full stop. Any remark about spoilers that is no clear permission keeps the strict contract. That also holds for a player who writes "I don't mind spoilers".
- **Parts of a page that are not read:** sections titled "Hard mode" unless the question names the mode, tables without column names, boxes in `aside`, and what exceeds the evidence budget. The answer shows `(…)` and says that only a part was considered.
- **Another game or version inside a fitting section** is printed with its own words or label, not filtered.
- **Invented player facts in conversation:** 8 of 14 unusual wordings still pass, such as "Equip the charm you found in the vault".
- **The order of two pages** is the model's choice.
- **The notice about an unused page is often needless.** In the development set of pull request 1635 it stands under 35 of 325 answers, and only one of these lacks the other side of a conflict.
- **The numbers of the attack questions** come from the runs of the reviewers and are not among the receipts.

## 7. When pages are read

Pages were read after the last search round only. A frontend that had brought its best page had to find another one before it got an answer, and a client that searches once, such as the one of the [live acceptance](live-acceptance-plan.md), got none in about half of the supported cases. Now pages are read after every submission. An answer to every part ends the workflow. An answer that leaves a part open stands beside the request for pages on that part, and a client that finds nothing more has it already. [The contract](../../../../GAMING_DISCOVERY_RECOVERY.md#an-answer-beside-the-next-search) needed no new field.

`gaming-v7`, simulated models, supported cases complete, partial and undelivered of 61, and model requests for all 96 cases:

| Frontend | Careful, before | Careful, now | Careless, before | Careless, now |
| --- | ---: | ---: | ---: | ---: |
| Brings all pages at once and finds nothing more | 31, 1, 29 (138) | 46, 6, 9 (225) | 29, 1, 31 (138) | 42, 6, 13 (225) |
| Brings all pages at once, then an unrelated one | 46, 6, 9 (225) | 46, 6, 9 (225) | 42, 6, 13 (225) | 42, 6, 13 (225) |
| Brings one page in each round | 35, 2, 24 (162) | 46, 6, 9 (246) | 33, 2, 26 (165) | 40, 8, 13 (243) |

- The unrelated page of the second row was invented by the replay. It hid the first row, so the replay no longer does this unless a mode asks for it. A single submission now gives the same answers, case by case.
- The strict assessment of the replay judges delivered answers only. It now sees the answers of the first row as well, and with them defects that another finding describes, such as an incomplete recommendation that is called complete.
- The additional requests of the first row are the answers that were missing before. A second generation happens only where a part stays open and another accepted page follows. No case needed more than six requests, before and now.
- No unsupported statement was delivered in any row. The simulated models follow fixed rules. They show what the backend does with a reply, never how a real model thinks.
- A page that answers every part ends the workflow. A second page that would contradict it is then never seen, as before where the strict rules were satisfied by the first page.

## 8. Repeat

The receipts were made on a clean tree and are in `docs/audits/gaming/2026-12-28/gaming-redesign/receipts/` of commit `cb31806f9`. Those of `gaming-v1` to `v7` can be repeated with the commands of the [baseline](baseline.md#5-how-to-repeat). `gaming-v7-variants.json` keeps only the measures of the variants. The files of the sealed holdout, of the sets of pull request 1635 and of the 83 pages that share a game's name hold counts only. Those cases are not in this repository.
