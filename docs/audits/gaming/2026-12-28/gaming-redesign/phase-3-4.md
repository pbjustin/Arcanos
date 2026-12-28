# Phases 3 and 4: independent search and review of a draft, 2026-12-28

Phase 3 is commit `c8aea410f`, Phase 4 is `72e090334`. No search provider, model provider, database or website was used. Every response of a search provider is a fixture.

## 1. Conclusions

1. **ARCANOS can look for pages itself through Tavily, behind the interface that Brave already uses.** Both are off by default. With the flags off, all 192 replays of `gaming-v7` give the same answers as before.
2. **A draft of the frontend can be set beside accepted pages without becoming evidence.** This is an isolated experiment that only tests can reach. Without a draft, 186 of 186 replays give the same answers as before.
3. **The first version of the draft review was not good enough.** The independent review found that it confirmed 16 of 27 false statements written to mislead it. Now it confirms one. No false statement of the corpus is delivered as a fact.
4. **Neither has met a real service or model.**

## 2. Search

### When it runs

| Situation | Behavior |
| --- | --- |
| Required evidence is missing | Searches at once, before the host is asked for pages |
| A mechanic needs a source | Searches, because the question goes to research |
| A part of the question stays open after the first pages | The second round asks for that part alone. If it names no further page, ARCANOS reads what it has and answers completely or in part |
| The current patch, or evidence that may be outdated | Asks for the publisher's own source, as before. Search never replaces it |
| Accepted pages contradict each other | No search. All accepted pages stay in the pool, so another page cannot settle the matter. The answer shows both sides |
| A statement of a draft is not on any page | No search. The statement is listed as not checked |
| Enough evidence, a conversation, supplied guide links | No search |

### What it may spend

A round sends at most two requests, a workflow at most four. The same question asked again under a new key, in another word order or with other filler words continues the same allowance for ten minutes. Equal queries are answered from a cache. A search that fails costs its requests and is never repeated. Each search writes one log record with provider, trigger, requests, credits, results and outcome, without any text of the player.

### What leaves ARCANOS

A query holds the game, the question itself and the topic that the frontend names. Other statements of the player stay. The agent that measured it wrote 156 everyday messages for that. It had contributed one repair to the filter before:

| Messages | `main` (Brave) | Now, no topic named | Now, topic named |
| --- | ---: | ---: | ---: |
| 64 with something private outside the question: sent | 63 | 3 | 2 |
| 20 with something private inside the question: sent | 19 | 17 | 17 |
| 72 ordinary questions: a word of the subject is lost | 1 | 26 | 5 |

- A private word inside the question itself cannot be told from a word of the game.
- Without a named topic, a subject that stands only in an earlier sentence is not searched. The host can still search then. The direct Gaming route never names a topic.

### What it delivers

The 96 questions of `gaming-v7`, with a fixture that ranks the pages of all cases:

| Frontend | Supported questions complete, partial, undelivered, of 61 |
| --- | ---: |
| Brings the pages itself, no own search | 47, 5, 9 |
| Brings nothing, own search | 45, 5, 11 |
| Brings its pages when asked, own search | 47, 5, 9 |

No unsupported statement and no page of another game was delivered. [Phase 5](phase-5.md) holds the comparison and its cost. [Phase 2](phase-2.md) counts 46, 6, 9 for the same answers as in the first row, because there the judgement of the player's own plan counts as a missing part.

### Found in review and repaired

| Finding | Repair |
| --- | --- |
| The first version sent private sentences and lost the subject in 13 of 20 questions | The filter above, twice reviewed |
| If the frontend named a page that the backend had already found, the whole submission was refused. That cost 12 of 45 complete answers | The page is not acquired twice, the round counts, and the workflow goes on |
| A crafted question of 4,000 characters took half a second | At most 31 ms |
| Pages that the own search had accepted were never read when its second search found nothing new, so 25 of 96 questions ended without an answer | They are read at once |

## 3. Review of a draft

`reviewTarget` sets a proposed answer beside the accepted passages. No route, tool, configuration value or contract field can set it. Intake and reasoning do not see it, and it appears in no log.

| Measure on the three draft cases of `gaming-v7` | Careful model | Careless model |
| --- | ---: | ---: |
| Statements set beside the right passage, or listed as not checked, of 11 | 11 | 3 |
| Wrong statements that were confirmed | 0 | 0 |
| Wrong statements that were called wrong, of 5 that a page refutes | 0 | 0 |

The backend itself confirms only equal wording, and it calls only a differing number, a denial or a reported change a difference. Everything else is shown as "An accepted source says about this" without a verdict. A correction is therefore always the text of a page, never a sentence of a model.

### Found in review and repaired

| A draft could | Now |
| --- | --- |
| Be confirmed by the same words in another order: "2 wood and 3 stone" by "2 stone and 3 wood" | Only the same order confirms |
| Be confirmed by a value that the page itself calls outdated | The change is shown as a difference |
| Remove a question of the player that sounded like a request for a review | Only a request about a plan, a build or "this" counts as one |
| Open sections with spoilers | Its words choose sections only where spoilers are allowed |
| Bring unsafe text into the answer, or suppress the answer | Such a statement is left out and mentioned |
| Stand in for a guide that the player named | Only a passage that answers the question does |

### Limits

- A page that quotes a sentence as a rumour still confirms it.
- "8 minutes" beside "8 seconds" is not seen as a difference.
- It rarely calls an error an error. In [Phase 5](phase-5.md) none of 32 wrong statements in free wording was called different, although the refuting passage usually stands beside it.
- A model that connects the wrong passage with a statement produces a confusing pair, without a verdict. The two must share a word.
- It names what a page says and what the draft leaves out. It gives no strategic advice of its own.

## 4. Open points of the search

- With a careless model the own search can end too early. In one case that model answers from a wrong page, and the frontend is never asked for its own.
- A page that the own search finds and refuses is not mentioned in the answer. Only pages that the frontend names are.

## 5. What only a live check can show

The form of the Tavily request, the credits for a search, response times against the four-second limit, the quality of its results, and how a real model judges a draft.
