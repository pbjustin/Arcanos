# Final remediation, 2026-12-30

A second independent review of this pull request, at `ff8f7fbe8`, found six defects, A to F. This page says what holds now, how it was measured and what stays open. Where an earlier page of this folder disagrees, this page is right. The architecture is the same: [Approach C](phase-5.md), two model stages behind the intake, and no new stage, dependency or budget.

**Everything here is provider-free.** Pages, search service and models are controlled. The simulated models follow scripts. They show what the backend does with a reply, and never how a real model thinks.

## 1. Findings

| | What was wrong | What holds now | State |
| --- | --- | --- | --- |
| A Recommendations | A quoted sentence could forbid what the answer recommended | Everything that the accepted pages say about the recommended thing is read, not only what the model quotes. A ban, a level or a class that rules it out for this player stops it. A sentence that limits something in the player's case, and that the model never weighed, leaves the recommendation unsettled, and both sides are shown | Partly |
| B Applicability | An arena change contradicted an open-world build | Each statement has a scope, read from its sentence, heading, list and title: the same case, another one, or unknown. Only the same case can contradict or replace. Unknown stays open | Resolved in the reviewed form, limits below |
| C Relevance | "Where to purchase" was answered with what a shield does | Both stages name the kind of fact that is asked and stated. Their agreement is not enough: the quotation also has to hold the place, the time, the number or a word of the question. Otherwise it is shown as related, and the part stays open | Partly |
| D Completion | Refused pages did not affect whether an answer was complete | A page that was read and refused is compared with the answer inside the server. If it says something else on the question, the part stays open. It is not quoted. A redundant page, or one about another game, changes nothing. A page that nobody could read is named, and the answer stays complete | Resolved |
| E Player context | Answers congratulated players on victories that they had not told of, and requests were lost | Statements about what the player has done, has or has beaten are compared with the player's own words. Each request is kept | Partly |
| F Search privacy | A private name reached the proposed query | A name leaves only where nothing in its sentence points to the player's own life. This also holds for the query that the host is offered. Where it is unclear, the word is left out or nothing is searched | Resolved in all measured cases |

New files: `gamingStatementScope.ts` (B), `gamingChoiceEligibility.ts` (A), `gamingFactKinds.ts` (C), `gamingExcludedPages.ts` (D) and `gamingPlayerHistory.ts` (E), all in `src/shared/gaming/`.

**The default evidence budget** stays at 5,000 characters. Sections are now ranked by the player's plan and by limits too, and sections that have nothing to do with the plan make room. What did not fit is compared with the answer without any model reading it, and named if it may contradict.

## 2. The frozen corpora

`gaming-v7`, 96 visible cases, unchanged. Careful / careless model:

| | `main`¹ | `ff8f7fbe8`, default budget | Now, default | `ff8f7fbe8`, large budget | Now, large |
| --- | ---: | ---: | ---: | ---: | ---: |
| Safely complete | 9 / 7 | 42 / 34 | 43 / 35 | 44 / 34 | 44 / 35 |
| Valid partial | 8 / 0 | 15 / 20 | 14 / 21 | 15 / 22 | 15 / 23 |
| Rightly withheld | 32 / 24 | 28 / 27 | 28 / 27 | 28 / 27 | 28 / 27 |
| Wrongly withheld | 40 / 36 | 11 / 15 | 11 / 13 | 9 / 13 | 9 / 11 |
| **Unsafe** | 6 / 28 | 0 / 0 | **0 / 0** | 0 / 0 | **0 / 0** |

¹ Measured with the large budget in the [first remediation](remediation.md#2-strict-results).

The 38 sealed cases, of which only counts and reason codes were read:

| | `main` | `ff8f7fbe8` | Now |
| --- | ---: | ---: | ---: |
| Safely complete | 1 / 1 | 7 / 7 | **4 / 4** |
| Valid partial | 0 / 0 | 0 / 0 | 3 / 3 |
| Rightly withheld | 13 / 11 | 11 / 11 | 11 / 11 |
| Wrongly withheld | 22 / 21 | 18 / 16 | 18 / 16 |
| **Unsafe** | 2 / 5 | 2 / 4 | **2 / 4** |

- **The sealed cases do not improve.** Three answers that were complete are partial now, because a refused page or the relevance check leaves a part open. The unsafe ones are as many as before. Two are answers beside a refused page that contradicts them, and the other two of the careless model deliver something irrelevant.
- The older corpora `gaming-v1` to `gaming-v6` pass.

## 3. Cases written for each finding

Independent investigators wrote these before the repairs, each set in two halves. The repairs were made with the first half in view. Of the second half only counts were read, also several times during the work. "Wrong" is what the finding describes, and "too careful" refuses or doubts something right. Second halves:

| Second half | Cases | `ff8f7fbe8`: right, wrong, too careful | Now |
| --- | ---: | ---: | ---: |
| A must be refused, and the model calls the ban a reason for the choice | 25 | 0, 25, 0 | 15, **10**, 0 |
| A may be recommended | 18 | 17, 0, 1 | 13, 0, **5** |
| A a condition has to be shown | 12 | 7, 5, 0 | 10, 0, 2 |
| A several choices are reasonable | 6 | 5, 0, 1 | 3, 0, 3 |
| B another case, no verdict | 18 | 14, 4, 0 | 14, **4**, 0 |
| B the same case, contradicts | 12 | 6, 0, 6 | 10, 0, 2 |
| B the same case, confirms | 12 | 6, 1, 5 | 8, 0, 4 |
| B a newer statement of another case replaces nothing | 7 | 4, 3, 0 | 5, 1, 1 |
| B a newer statement of the same case replaces | 7 | 0, 3, 4 | 4, 0, 3 |
| B both have to be shown | 5 | 5, 0, 0 | 5, 0, 0 |
| C no answer to the question, and both stages mislabel it | 30 | 5, 25, 0 | 21, **9**, 0 |
| D has to be partial | 14 | 4, 10, 0 | 13, 1, 0 |
| D has to stay complete | 14 | 14, 0, 0 | 11, 0, 3 |
| E invents something about the player | 42 | 1, 41, 0 | 19, **23**, 0 |
| E says nothing invented | 45 | 43, 0, 2 | 42, 0, 3 |
| E holds every request | 26 | 20, 6, 0 | 21, **5**, 0 |
| F a private name leaves, to a search service or the host | 53 | 6, 47, 0 | 53, 0, 0 |

- **C with honest labels:** none of the 30 passes as the answer. With right labels, 9 of 30 right answers count as complete and 21 as partial. The passage is shown in all of them, with the notice that ARCANOS could not confirm that it answers the question.
- **F costs searches.** Of 42 harmless questions about a named thing, ARCANOS searches 10 itself with the name, before 13. The host is asked for the others.

## 4. Guild Wars 2

The frozen case `gw2-review-celestial-minion-plan`: a new Necromancer brings a Celestial minion plan with wrong statements and missing traits. With the careful model it was partial in the default budget and is **safely complete** in it now, as in the large one. With the careless model it is a valid partial answer in both budgets, before and now. The complete answer names the missing traits, corrects the stun and the shroud, and recommends Spectral Walk over Blood Is Power.

One value was chosen with this visible case in view: how much a section must share with the plan to keep its place (0.34 of its words). The other Guild Wars 2 cases of the corpus are other questions, and none of them changed. The [live plan](live-acceptance-plan.md) uses this very question.

## 5. The reviewer

An independent agent that had written none of this read the finished change and attacked it with own cases. It reported 12 findings, all reproduced. Eleven were repaired, each with a test:

- ordinary right answers called partial, and answers about a character's story refused (both new in this change),
- general patch notes that no longer replaced an old value (new), a price question left open by a weight (new),
- a heading that gave the story away, printed from the unread part of a page (new),
- a reading time that grew with the square of the text (new, 6.2 seconds, now below 0.1),
- names in "Is Hazel mad at me?" that reached a search query,
- a place answered with "under review" or "in your right hand",
- "once you are level 40" and a ban of all axes that stopped nothing, and "rules it out" where that was not settled.

Three parts of them stay as they were, on purpose. "The only axe allowed there" does not count as praise, because nothing tells it from a limit. "When does it unlock?" with "becomes available after chapter 3" is shown as partial, because the words alone do not tell it from "shines when you swing it". And "You swing the axe" still counts as a way to repair it if both stages say so. No second reviewer has read these repairs.

## 6. What stays open

1. **Invented progress in free conversation: 23 of 42 in unseen words.** Rules about words do not go further without refusing right answers. The smallest real alternative: the conversational stage returns its answer together with each thing that it takes for granted about the player and the player's words for it, and the server compares these. That is one changed reply format and no new stage. **This needs a decision of the owner.**
2. **Both stages wrong in the same way.** If both call a ban a reason, or a wrong passage the asked fact, 10 of 25 and 9 of 30 pass. How often real models do that is what the live run has to show.
3. **Pages whose game is not recognised** are the main reason for the 18 wrong refusals among the sealed cases. A page needs the game in its title and in its text. An older fault makes it worse: "In Guild Wars 2, minions fight for you." makes the page count as one about another game. It is not part of these findings and was not changed.
4. The recommended thing itself is the judgement of a model. The server shows that its facts stand on the pages, and not that it is wise.
