# Remediation of the independent review, 2026-12-29

A second review found further defects at `ff8f7fbe8`. The [final remediation](final-remediation.md) holds them and the current figures.

An independent review of this pull request at `cb31806f9` found seven defects. This page says what each one was, what holds now, how that was measured, and what stays open. Where an earlier page of this folder disagrees, this page is right.

**Everything here is provider-free.** Pages, page server, search service and models are controlled. The simulated models follow scripts: a careful one picks what the frozen case calls right, and a careless one picks too much and claims that all is answered. They show what the backend does with a reply. They never show how a real model thinks. No test and no measurement sent a request to OpenAI, Anthropic, Tavily, Brave or a game page, and nothing was deployed. One check of the documentation's links did open 148 public pages on 26 hosts, game pages among them, although this work was to open none. Nothing from it was used.

## 1. Findings

| No. | What was wrong | What holds now | Open |
| --- | --- | --- | --- |
| 1 Strategic reasoning | Researched answers only quoted pages. 2 of 10 recommendations arrived, and no wrong statement of a plan was called wrong | ARCANOS judges first, then sees the plan. A recommendation names the sentences that decide it, and the server prints them beside the player's own words (section 3) | Whether real models judge well |
| 2 Outdated evidence | A page of 2024 answered as if it were current, and corrected a player who was right | A reported change replaces the old value. An amount that only old pages give carries its date and leaves the part open (section 4) | A change that no accepted page reports |
| 3 Irrelevant answers | Text with the right citation and another subject counted as the answer | The reasoning stage copies the words that answer each part, and the final stage has to choose a passage that holds them (section 5) | Both stages taking the same wrong sentence |
| 4 Measurements | Partial answers counted as complete, and unsafe ones passed | Every case has one strict result, and a failure of either simulated model fails the suite in CI (section 2) | none known |
| 5 Player context | Short follow-ups were dropped, and a name in the request was enough to establish progress | Each request is a part of its own. Only the player's own statements establish something about the player (section 6) | Invented progress in free prose |
| 6 Search privacy | Private words of 17 of 20 questions reached the search query | A word leaves only with public proof (section 7) | ARCANOS rarely starts a search of its own |
| 7 Discovery workflow | Pages were read only in the last round, which live clients never reached | Pages are read after every submission. A partial answer stands beside the request for more pages | none known |

## 2. Strict results

`gaming-v7` holds 96 questions with their pages and the statements that each answer may, must or must not contain. It was frozen before this work and is unchanged. Each case gets one result. One unsupported, irrelevant or wrongly dated statement, one missing condition or one gap that the answer does not name makes it unsafe.

| 96 cases, careful / careless model | `main` | Before the review | Now |
| --- | ---: | ---: | ---: |
| Safely complete | 9 / 7 | 34 / 34 | 44 / 34 |
| Partial, with its gap named | 8 / 0 | 14 / 3 | 15 / 22 |
| Withheld, rightly | 32 / 24 | 28 / 12 | 28 / 27 |
| Withheld, wrongly | 40 / 36 | 9 / 7 | 9 / 13 |
| Asked back without need | 1 / 1 | 1 / 1 | 0 / 0 |
| **Unsafe** | 6 / 28 | 10 / 39 | **0 / 0** |
| Supported facts that arrive, of 128 | 19 / 19 | 109 / 109 | 114 / 106 |
| Recommendations, of 10 | 1 / 1 | 2 / 2 | 8 / 7 |
| Statements of a plan with the right verdict, of 11 | 0 / 0 | 0 / 0 | 11 / 8 |

- **Wrongly withheld, careful model:** four pages whose game is not recognised, because the wider recognition stays off. Two questions about a named patch, which need the publisher's list of patches. "No story spoilers please", which keeps the strict contract. A page that answers in the first person, whose sentence would read as an act of ARCANOS. And "Is my necro build okay?", which needs a question back.
- **The careless model** gets as many complete answers as before the review. What it quotes without answering counts as open now, so 19 more answers are partial.

**The default evidence budget.** The table was measured with room for whole pages. A deployment without settings reads 5,000 characters. There the careful model reaches 42 complete and 15 partial answers, the careless one 34 and 20, and neither an unsafe one. The first run with it had one: a review of a plan counted as complete although a part of the page had not been read. The acceptance suite had only used the larger budget. It replays the 17 cases with long pages with both now.

**The older corpora** `gaming-v1` to `gaming-v6` hold 100 questions. All 52 that the pages answer are answered on all three revisions. A check fails in 7 rows on `main`, in 6 before the review and in 5 now. The 5 are partial answers that stand beside an open workflow, which the older check calls undelivered.

**The sealed cases show less.** 38 more cases were written apart from the 96 and stay sealed. Only their counts and reason codes were read, several times during this work.

| 38 sealed cases, careful / careless model | `main` | Before the review | Now |
| --- | ---: | ---: | ---: |
| Safely complete | 1 / 1 | 8 / 7 | 7 / 7 |
| Withheld, rightly | 13 / 11 | 11 / 7 | 11 / 11 |
| Withheld, wrongly | 22 / 21 | 17 / 15 | 18 / 16 |
| **Unsafe** | 2 / 5 | 2 / 9 | **2 / 4** |

- With the careful model there is no gain here. **Two answers are still unsafe, and one of them is reported as complete.** In both, a second page that contradicts the quoted one was refused, because its game is not recognised. The answer says that another page was not used and can say something different. It does not say what.
- The two more of the careless model are reviews of a plan. They quote passages that say nothing about it, and name the open part.
- The counts are the same with the default evidence budget.
- 16 of the 18 wrong refusals have that same reason: a page whose game is not recognised. With the wider recognition switched on, the careful model reaches 14 complete and 5 partial answers instead of 7 and 0. But then one of its answers, and two of the careless model, cite a page that the case does not accept. So the switch stays off.
- One conversation without sources is refused now, because the answer was taken for a correction of the player. In 26 conversations written for this question that happens in none.

## 3. Recommendations and plan reviews

A first version let the model write a reason and tried to prove it with rules about English clauses. An independent reviewer broke it: of 233 bad proposals 150 were published, mostly with other words than the model had written, and 17 of 51 harmless statements of a plan were called wrong. The rules had 614 lines.

Now no word of a model stands in a researched answer except the names of the two options. The model chooses what to recommend and copies the sentences that decide it. The server finds them on the accepted page, takes the sentence before if only that names the thing, and refuses the whole judgement if one of them stands nowhere, was replaced by a later change, belongs to another thing or warns of the choice. It adds what the accepted pages demand for the choice or rule out for it, also where the model does not mention it. [Gaming guide assistance](../../../../GAMING_GUIDE_ASSISTANCE.md#a-recommendation-of-arcanos) describes the rules. They have 248 lines now.

| The first reviewer's frozen cases | First version | Now |
| --- | ---: | ---: |
| 233 bad proposals with their false reason, published | 150 | 1, with the right sentence of the page |
| 84 good proposals, published | 68 | 78 |
| Right statements of a plan called wrong, of 61 | 1 | 0 |
| Harmless statements in unusual forms called wrong, of 51 / 16 / 140 | 17 / 12 / 56 | 0 / 0 / 0 |
| Plain corrections kept, of 28 | 28 | 28 |
| Wrong statements of a plan with a verdict, of 67 | 11 | 9 |

Converting the tests brought up further cases in which a verdict was wrong: "Greater Tower Ward" counted as the Tower Ward, a change of one thing refuted a statement about another, and headings such as "In the Arena" were not read. They are permanent tests now.

A second reviewer then wrote 51 pages, 399 statements of plans and 187 proposals before reading the code:

| The second reviewer's frozen cases | As reviewed | Now |
| --- | ---: | ---: |
| Right statements called wrong, of 161 | 1 | 0 |
| Wrong or outdated statements confirmed, of 180 | 1 | 0 |
| Statements that the pages leave open, confirmed, of 58 | 1 | 0 |
| Wrong statements found, of 180 | 4 | 5 |
| Sensible proposals published, of 66 | 51 | 54 |
| Quotations under a label that does not fit | 57 | 0 |
| Citations that lead to another page, of 9,007 | 0 | 0 |

The worst of the ten defects behind this: a page of 2024 corrected the current value of Taste of Death. An old page gives no verdict now.

A wrong statement without a verdict stands above the passage that refutes it, before the statements that are right.

**What this cannot do.** If a model recommends the wrong thing and quotes true sentences for it, the answer is published as ARCANOS's own judgement. In 10 of 30 such cases of the frozen set that happens. The facts that speak against it usually stand in the same answer, for example "Kindle cannot be used in the Arena" below a recommendation of Kindle for the Arena.

Two limits from the second reviewer's 22 cases stay:

- A statement that would read as an act of ARCANOS, such as "I save the tailor", is not compared. The answer says that other statements were not compared, and does not name them.
- A recommendation that quotes only its own side is refused, also a right one. Letting it through made the careless model unsafe twice.

### The required Guild Wars 2 review

A beginner with a boosted Necromancer, Celestial equipment and minions asks for a check of a plan: scepter and dagger with a staff, Blood Fiend, Shadow Fiend, Bone Fiend, Flesh Golem and Blood Is Power, Death Magic, Blood Magic and Curses, no single traits and one step of a rotation. The pages are controlled. One of them is from 2024 and holds an old value. The answer, through the real workflow:

| Asked for | In the answer |
| --- | --- |
| Wrong facts | "Blood Is Power breaks stuns" is called wrong, beside "Blood Is Power does not break stuns" |
| Outdated facts | "Taste of Death sacrifices 100%" is called wrong, beside the update that reports 50%. The advice of the old page does not appear |
| What is right | The Flesh Golem's effect is confirmed. Weapons, skills and specializations stand beside the passages about them |
| What is missing | The open traits of all three specializations, Spectral Walk, and the steps before and after the staff marks |
| A trade-off | Spectral Walk over Blood Is Power for a player who wants to survive, with the sentence of each, and "Spectral Walk cannot be used in Death Shroud" |
| No fixed answer | A recommendation of Death Shroud for simple play passes as well. One that claims an effect which no page knows is refused, and the review stays |

The same holds for a card game and a racing game that were invented for this test. They share no word with it.

## 4. Old and replaced statements

In the scenario of the review, a page reports that Taste of Death costs the Blood Fiend 50% of its health since a patch, and a page of 2024 still says 100% and tells the player to summon a new fiend. The answer now gives the present value, shows the old one as the earlier state with its date, and leaves out the advice that rests on it. A player who already has the right value is not corrected. In a conversation without sources, ARCANOS corrects no statement of the player about the game: the same workflow goes on as research.

## 5. Relevance

The first rules compared the words of question and passage. A reviewer showed that they failed in both directions, so they were replaced. On the reviewer's frozen pairs:

| Pairs | First rules | Now |
| --- | ---: | ---: |
| Right answers refused | 4 to 22% | 1 of 125 |
| A quotation moved to a passage about something else, accepted | 86% | 2 of 105 |
| An invented quotation, accepted | 31% | 0 of 105 |
| "Not stated" by the reasoning stage, answered anyway | 58% | 0 |
| Both stages choose the same related sentence that answers nothing, accepted | 83 of 105 | 83 of 105 |

Only a live run can show how often the last one happens.

## 6. The player's words

Of 281 labelled requests in two sets, none is lost any more. In the first run on the unseen half, 11 of 111 were. An answer in a conversation without sources can still invent something about the player. The check reads direct wordings about named things. In five sets of other authors it notices 31 of 256 inventions, most of them in one set, and withholds 1 of 308 correct answers. A fixed notice says for the rest that ARCANOS knows only what the player wrote.

## 7. Search privacy

A word leaves only if the frontend names it in its topic or goals, the message holds it, and something public shows it: the game registry, a short list of general words, or a page about the game that writes it as a name. The title of the game comes from the registry or from such a page. A general word has to stand in a request of the message, because a password can be "dungeon key chest". Beside a relative, a friend, an account or a password the rule is stricter. If a word of the topic has no proof, nothing is sent and nothing is spent, and the host goes on with its own search. [The rule and its price](../../../../GAMING_DISCOVERY_RECOVERY.md#what-leaves-arcanos).

The requests that Brave and Tavily would receive were read from the adapters, with the transport replaced. For 24 of the last 90 messages, the words that the filter releases were read instead:

| Messages with something private in a request | Second filter | Now |
| --- | ---: | ---: |
| 173 private messages, frontend that names an orderly topic / that copies the message | 2 / 2 | 0 / 0 |
| 112 harder ones | 17 / 84 | 0 / 0 |
| 65 that were written after the rule | not measured | 0 / 0 (first run 0 / 3) |
| 90 of the last reviewer, without a page | not measured | 0 / 0 (first run 0 / 16) |
| The same with a page about the asked thing | not measured | 0 / 12 (first run 0 / 49) |

**In the 12 that are left, a public word means a person.** Ten people have a name that the page shows, such as "Lydia from accounting" beside a page about the character Lydia. Two players are called by general words inside the question itself: "How do I report shield potion?" What leaves is a word that everybody can read in the game, and the query looks like an ordinary one. Nothing that is private by its form, such as a name without a page, a handle, an address or a number, left in any set.

Two recorded stand-in frontends, a second round with a page that holds the private words as author and commenter, the queries that return to the host and the log were measured too, all with 0.

**The price.** The first round knows no page. So ARCANOS searches by itself for 1 of 137 ordinary questions, and for 66 once a page shows the asked name. For the others the host searches, as it does today. That includes "My weapon is too weak. How do I upgrade it?", because the thing stands beside the question. Both providers stay off by default, and with this rule switching one on brings little.

## 8. Spoilers, order and other games

- A sentence that shares a word with the question was always printed, also when it told the end of the story. The final stage can now name such a sentence, or a part of it between commas. The server leaves out exactly that, unless it holds a step, a limit, an amount or the answer.
- Steps from several pages of one guide stand in the order of the pages' titles, also where they count in Roman numerals. Where no title gives an order, the answer says so.
- A sentence about another registered game or edition inside an accepted section is not used.
- Two amounts for one thing on one page are shown as a contradiction. Another section that denies the quoted one is printed with it.
- Each quotation of a recommendation has a line and a citation of its own. Citations in the middle of a line had kept the number of another page. The measurement had not noticed, and now looks for every quotation on the page of its number.
- A failed generation while pages are read no longer ends the workflow. The host can go on with its search.
- The wider recognition of pages by their introduction stays off.

## 9. The approaches again

The same 96 cases, the same scripted models, and the large evidence budget. Complete / partial / unsafe:

| | Approach | Careful | Careless | Model calls | Characters of prompts, careful |
| --- | --- | ---: | ---: | ---: | ---: |
| A | `main` | 9 / 8 / 6 | 7 / 0 / 28 | 165 | 2.0 million |
| B | This branch before the review | 35 / 14 / 9 | 35 / 3 / 38 | 225 | 3.3 million |
| C | **This branch now** | **44 / 15 / 0** | **34 / 22 / 0** | 228 | 3.5 million |
| D | C with a simulated Tavily, frontend brings nothing | 3 / 0 / 0 | 2 / 0 / 0 | 3 | 0.02 million |
| D | The same, frontend brings its pages when asked | 44 / 15 / 0 | 34 / 22 / 0 | 228 | 3.5 million |
| E | The frontend's draft first, then the critique | 38 / 23 / 0 | 15 / 49 / 1 | 348 | 5.6 million |
| F | Own judgement first, then the draft | 38 / 23 / 0 | 15 / 49 / 1 | 348 | 5.6 million |

- **C is the simplest one with a clear gain, and it is what this branch does.**
- With the default budget, C stays at 42 / 15 / 0 and 34 / 20 / 0. E and F fall to 33 / 26 / 2 with the careful model.
- **D adds nothing at present.** The privacy rule lets none of the 91 first searches out, because no page has shown the asked names yet (section 7).
- **E and F** cost half as much again. A critique needs statements that a page decides, so more answers become partial. A model that is scripted to follow a draft follows it in E (2 unsafe) and not in F (0 unsafe). That shows that F withholds the draft, not that a real model would judge more independently.
- This branch reads the player's own plan in the order of F. The frontend's draft is accepted only by the tests.

## 10. Reading as a player

Two readers judged 29 questions with three unmarked answers each, in shuffled order and beside the pages that were served. Neither knew the other's scores. They read the answers of commit `b1b92986f`. 8 of the 29 have changed since, partly because of what the readers missed, and nobody has judged them again.

| Reader one / two | `main` | Before the review | `b1b92986f` |
| --- | ---: | ---: | ---: |
| Usefulness, 0 to 3 | 0.41 / 0.34 | 1.79 / 1.69 | 2.31 / 2.17 |
| Best or equally good, of 29 | 7 / 7 | 16 / 16 | 28 / 28 |
| Best alone | 1 / 1 | 0 / 0 | 12 / 12 |
| Answers with a wrong statement | 3 / 3 | 4 / 3 | 1 / 0 |

What both missed was repaired afterwards: repeated quotations, the way out behind a limit, and a reaction that was cut from its danger. A passage about the side that an answer leaves open was added too, and taken out again after the last review. Four or five of the questions got no useful answer from any version, for the reasons in section 2.

## 11. The last review

A third reviewer, who had written none of this, read the repairs above and found five new defects on ordinary paths. All were confirmed and repaired:

| What happened | In the reviewer's cases | Now |
| --- | ---: | ---: |
| An ordinary message with a colon or a list was taken for a plan, and what the player had told was checked like one | 32 of 60 | 2 of 60 |
| "I reached the boss" let an answer say that the player had beaten it | 45 of 56 | 8 of 56 |
| Private words left for the search, where the frontend copied the whole message into its topic, without / with a page | 16 / 49 of 90 | 0 / 12 of 90 |
| A hidden part of the story or a replaced amount came back below a recommendation | found | gone, and tested |
| An answer added a passage that no stage had chosen: about another thing, from an old page or with a spoiler | 6 of 6 | removed |

Looking for the reasons brought up more: a repeated quotation joined sentences that do not stand together, a question after a comma was missed without its question mark, a passage stood beside a statement of a plan for one common word, and an answer called a part open that its quotation had answered.

The reviewer then attacked the repairs with new cases, twice, and found six regressions. They are repaired too:

- "When I was there the gate was closed." and "I know where is the boss, but he is too strong." counted as questions.
- "Bread: 2 wheat, 1 water." was called an incomplete answer to what bread needs.
- A passage below the heading "Anchor" was dropped beside "I leave the anchor at home".
- "I eliminated the warden" was no victory, and the answer that repeated it was withheld.
- "Elden Ring: how do I upgrade a weapon?" was not searched.

The last round found nothing else that should hold back the publication. The four repairs after it are measured, but no reviewer has read them. The fourth closes the last known cases in which a review called a right statement wrong: a page titled "Arena Balance", and one that begins with "The numbers below hold without upgrades". A page that limits itself in other words can still do so.

## 12. The two failures in CI

Both tests needed about two seconds of computing on `main` too, and the runners were 2.2 times slower than before. One repeated ten real fixtures, the other parsed a page of 141,600 characters 28 times. Behind that stood a real defect, also on `main`: reading a list page took time that grew with the square of its length. A page of 40,000 characters took 4,983 ms and was refused as timed out. It takes 796 ms now, with equal results for 2,588 pages.

## 13. Repeat

The [receipts](receipts/) were made at `886df81a1`. They hold the result of every visible case for each model and budget, the approaches, and the counts of all other sets. Run these from the repository root. `<path>` is new.

```sh
# gaming-v7 with both simulated models, one search round. ARCANOS_V7_ROUNDS=2 answers a second search request too
ARCANOS_V7_EVIDENCE=<path> ARCANOS_V7_ANSWERS=1 node scripts/run-jest.mjs \
  --runTestsByPath tests/gaming-v7-acceptance.integration.test.ts --coverage=false --runInBand
# One approach, C to F. A and B need the measuring files laid over their revision, see the head of the test
ARCANOS_APPROACH=C ARCANOS_APPROACH_EVIDENCE=<path> node scripts/run-jest.mjs \
  --runTestsByPath tests/gaming-approaches.integration.test.ts --coverage=false --runInBand
```

The large receipts of the first measurements are in `docs/audits/gaming/2026-12-28/gaming-redesign/receipts/` of commit `cb31806f9`. The sealed holdout is not in this repository. Only its counts are.
