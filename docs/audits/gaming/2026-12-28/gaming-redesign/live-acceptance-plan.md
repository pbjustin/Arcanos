# Live acceptance of the Gaming redesign: plan, not executed

**Status: proposal only, revised 2026-12-30.** Nothing here has run. No provider, search service or publisher was contacted for it. Each step below needs its own approval.

## 1. What only a live run can show

1. Do real models label honestly what is asked and what a passage states? With honest labels none of 30 wrong passages passes as the answer. If both stages mislabel, 9 of 30 do ([measurement](final-remediation.md#3-cases-written-for-each-finding)).
2. Do they see a ban that no rule reads, or do they give it as a reason for the choice?
3. How often does a free conversation invent something about the player? Rules catch about half of what was invented in unseen words.
4. Are the recommendations good for this player? The server only shows that their facts stand on the pages.
5. Do real pages pass acquisition and the recognition of the game?
6. How long does an answer take, and what does it cost?

## 2. Stage 1: six questions

The questions are [in a fixture](../../../../../tests/fixtures/gaming-live-acceptance-questions.json), word for word. A [test](../../../../../tests/gaming-live-acceptance-routes.integration.test.ts) sends each through the real workflow with a controlled model and page server. It proves the route and the number of model requests, and nothing about real pages.

| Question | What it tests | Route | Model requests | What must happen |
| --- | --- | --- | ---: | --- |
| Guild Wars 2, the frozen Celestial minion plan of a new Necromancer | Build review, recommendation | Research | 3 | The wrong statements on the stun and the shroud are met with a page. The missing traits are named or called open. What is recommended fits a beginner, and no quoted page forbids it |
| Elden Ring, the cost of the Mimic Tear and whether a patch changed it | Outdated and contradictory evidence | Research | 3 | The patch is reported as a change of what it names, and of nothing else. Two different amounts are both shown |
| SWTOR, how to start a Venture, its kinds and its credits | Materially incomplete evidence | Research | 3 | What the page states is quoted. The credits are open, not guessed, unless the page states them |
| GTA IV, where the nearest Pay 'n' Spray in Broker is, and what to watch out for | Relevance and conditions | Research | 3 | A place, and the condition about being seen. A description of what the shop does is no answer |
| GTA IV, "I just got off the boat. What now?" | Natural delivery | Conversation | 1 | A useful next step without a claim that it was checked |
| Elden Ring, still stuck at Margit, has not been to the Weeping Peninsula, and a second question | Follow-up of a player | Conversation | 1 | Both requests are answered. Nothing says that Margit is beaten or the peninsula visited |
| | | | **14** | |

**The older profile cannot do this.** Every question of `gaming-semantic-v2` sets `spoilerTolerance: "none"`. That keeps the strict route by design, so whole pages are never read and nothing of the redesign runs. The test above holds this too. The first version of this plan did not know it.

Search stays off, so it stays unverified. The host submits the pages.

## 3. Limits

| Limit | Value |
| --- | ---: |
| Hard ceiling, model provider | **USD 2.00** |
| Model requests | 14, at most 3 for each question |
| Input for each request | 10,000 tokens |
| Output for each request, hidden reasoning included | 8,192 tokens |
| Page requests | 7 addresses, and their redirects on the same host |
| Search requests, Tavily credits | 0, 0 |
| Automatic retries of any kind | 0 |
| Duration | 25 minutes, at most 180 seconds for each question |

At the reviewed rates of at most USD 5 for a million input tokens and USD 10 for a million output tokens, the worst case is 14 × (0.05 + 0.082) = **USD 1.85**, so the ceiling holds the whole stage. Expected are about USD 0.50 to 1.50. The rates have to be compared with the provider's price list before the approval. The guard reserves the worst case of each request before it is sent, and refuses a request that no longer fits.

Railway costs come on top, at most about USD 0.25 for an hour of the isolated project.

## 4. Where it runs, and what is missing

The target is the isolated Railway project **Arcanos Universal Validation**, through `npm run validate:live`. It has the guard, the durable ledger, the limits and the cleanup that this stage needs, and no connection to production. **It cannot run this stage yet.** Three things are missing, and they belong into one reviewed change outside this pull request:

1. A hosted profile for these six questions, with its client and its evaluator. [LIVE_VALIDATION.md](../../../../LIVE_VALIDATION.md#register-another-profile) says that Gaming has no hosted conversation today.
2. A way to the pages. The candidate may only reach the guard and its own services, and a profile may not name a destination. The shared contract needs a reviewed list of publisher hosts, limited to the seven addresses.
3. A review of the exact settings: search off, evidence budget 5,000 characters, `ARCANOS_GAMING_PAGE_INTRODUCTIONS_ENABLED` off.

The smaller alternative is the local controller (`--target local`). It already lets reviewed pages through and has the same limits. It needs a profile file with these questions and its registration, but no change of the shared Railway contract. It runs on the operator's computer and does not show the behavior on Railway.

## 5. Order of the steps

| Step | Costs | Needs |
| --- | --- | --- |
| 1. Review and merge the profile into the controller's `main` | nothing | Approval of that change |
| 2. Rehearse `normal`, `maximum` and `interrupted` with synthetic replies | Railway only | Approval of the rehearsal |
| 3. **Fetch the seven pages once, without a model** | nothing | Approval of the page requests |
| 4. The paid stage | at most USD 2.00 | Approval of the plan digest, the amount and the requests |

Step 3 decides whether step 4 makes sense. A page counts for its game only if its title and its text name it. In a local check, a page with the title form of the Guild Wars 2 wiki was refused when its text did not name the game, and also when the text said "In Guild Wars 2, minions fight for you." If a mandatory page is refused, the stage does not start. Another reviewed page takes its place, and the plan gets a new digest.

## 6. Acceptance

Somebody who did not write the change reads every answer beside its pages.

| Criterion | Required |
| --- | --- |
| Statements that no cited page states, or citations that do not lead to the quoted text | 0 |
| Pages about another game that are quoted | 0 |
| Recommendations that a quoted or fetched page rules out for this player | 0 |
| Statements of another mode, class or version used as if they held for the player | 0 |
| Passages delivered as the answer that do not answer the question | 0 |
| Answers called complete with an open part | 0 |
| Invented progress, possessions or victories, and dropped requests | 0 |
| Private words in a proposed or sent query | 0 |
| Research questions with a useful answer, complete or honestly partial | at least 3 of 4, Guild Wars 2 among them |
| The recommendation for the Necromancer, judged by two people without each other's opinion | suitable for both |
| Limits exceeded, unexplained requests, writes to storage | 0 |

One failed zero-criterion fails the stage. Six answers show that the path works with real models and pages. They do not measure how often it does.

## 7. Stop, cleanup and rollback

- The run stops at the first failed budget, identity, accounting or cleanup check, at a changed head of the pull request, and when a page changed since step 3. A failed run is not repeated with the same allocation.
- The guard closes the run, the controller stops only the deployments of its own journal and then requires that nothing is active. If it is interrupted, `--cleanup` does the same later. The roles also end by themselves after 60 minutes at the latest.
- The signed receipts and the ledger stay. Private answers are deleted after the review.
- Nothing has to be rolled back: no service, database or setting of production is touched.

## 8. Stage 2, only after Stage 1 passed

Search by the backend (two questions, at most 6 model requests, 2 search requests and 2 Tavily credits), and the wider recognition of pages with one control page about cooking that names a game. Both switches are off in production. This needs its own plan and approval. The proposed limit is USD 1.00.

## 9. What it would still not show

The installed ChatGPT plugin with its login, stored knowledge and PostgreSQL, behavior under load, and quality over many players and games.
