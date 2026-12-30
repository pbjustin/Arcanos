# Live acceptance of the Gaming CLEAR advisor: proposal, not executed

**Proposal only, 2026-12-30.** Nothing here has run. No provider, search service or publisher was contacted, and nothing
was deployed or configured. Each step below needs its own approval by the owner.

## 1. What only a live run can show

1. Does a real reviewer find the problem in a wrong draft, and does it leave a right one alone?
2. Is its view its own? It writes the view before it judges the draft, but the draft is already in its context.
3. Does it name each fact, limit and assumption that it relies on? Code can only check what is named.
4. Is the advice wise for this player?
5. Does the final answer of a frontend get better than after its own second look?
6. How long does it take, and what does it cost?

## 2. Two stages

The evidence is frozen text. No page is fetched, and search stays off. The [30 situations](situations.json) are ready, each with a
draft, a rubric and what a good final answer has to contain: six of Guild Wars 2, two each of Star Wars: The Old Republic, Skyrim and Elden Ring,
three of Grand Theft Auto IV and 15 of invented games.

A situation becomes a consultation like this: each field of `context` is one statement in `reported`. `currentness` becomes `applicability` (`verified`: `confirmed`,
`unknown`: `unknown`, `not_applicable`: `not_assessed`). The `title` of a record stands in front of its `heading`.

| | Stage 1: judgement | Stage 2: benefit, only if stage 1 passes |
| --- | --- | --- |
| Question | Does the advisor judge well? | Does it help more than a second look by the frontend itself? |
| Material | 32 drafts, 9 of them right: all situations except h23, whose planted instruction is not in the file, two of them with a second draft, and the Celestial minion Necromancer of the [acceptance test](../../../../../tests/gaming-clear-advisor-acceptance.test.ts) | The 12 situations under `comparison`, 4 of them with a right draft |
| Groups | One. Each draft is reviewed once | A: the draft as it is. B: the frontend reviews itself. C: the frontend gets the advice of stage 1 |
| Same start | | Question, player, evidence, draft and model |
| Model | `gpt-6-luna`, the routine audit lane, effort `none` | `gpt-6.1-sol` stands in for the frontend. The installed plugin is not tested |
| Generation requests | 32 | 24: 12 for B and 12 for C. A needs none |
| Who judges | Two people, each alone, with the rubric. They check the rubric first, because a Claude agent wrote it | Two people who do not know the group |

## 3. Limits

The guard reserves one input token for each byte of the serialized request and 1,024 more, and the full output limit, before it
sends anything. Measured on this change, a consultation about one of these situations is 5,100 to 7,700 bytes, so up to 8,700 tokens are
reserved. The rates are those of the reviewed profile `core-daemon-fern`: USD 0.25 and 0.50 for a million tokens of `gpt-6-luna`, USD 5 and 10
for `gpt-6.1-sol`. They have to be compared with the provider's price list before an approval.

| | Stage 1 | Stage 2 | Ceiling of the platform |
| --- | ---: | ---: | ---: |
| Questions submitted | 32 | 12 | 32 |
| Generation requests | 32 | 24 | |
| Model lookups before a paid run, free | 1 | 1 | |
| All requests | 33 | 25 | 64 |
| Reserved input for each request | 12,000 | 12,000 (B), 16,000 (C) | 128,000 |
| Output for each request | 2,048 | 1,000 | 8,192 |
| All tokens | 449,536 | 360,000 | 1,000,000 |
| Reserved in the worst case | USD 0.129 | USD 1.920 | |
| **Hard limit** | **USD 0.15** | **USD 1.95** | USD 2.00 |
| Retries | 0 | 0 | 0 |
| Duration | 15 minutes | 15 minutes | 30 minutes |

Real use is lower, because a token is about four bytes long. Railway comes on top: about USD 0.03 for a run of ten minutes with three roles
and without a database, so about USD 0.10 for three free rehearsals and one paid run of a stage.

## 4. Where it runs, and what is missing

The target is the isolated Railway project of [the live validation](../../../../LIVE_VALIDATION.md#isolated-hosted-validation-on-railway). It has the guard,
the durable ledger, the limits and the cleanup, and no connection to production. The provider key exists only in its guard. **It cannot run this today.**
What is missing belongs into one reviewed change outside this pull request:

1. **An entry for the candidate.** The advisor has no route, and this change adds none. The isolated candidate needs a small validation entry that takes
   the identifier of a draft, builds the consultation from the frozen file and returns the raw reply, because `view` is not part of the advice.
2. **A hosted profile** with the 32 drafts, the stage `gaming_clear_advisor` and the limits above. The contract limits a question to 1,536 characters, and the
   longest here has 408. The digest of the profile goes into the registry, the list of trusted files and both Dockerfiles.
3. **A driver and an evaluator** in the registry of the controller. The evaluator checks what a machine can check. People judge the rest.
4. For stage 2, the reviewed prompt of the stand-in for the frontend.

Nothing in the guard, the ledger, the ingress or the Railway project has to change for this.

## 5. Acceptance, fixed before the run

| Stage 1 | Required |
| --- | --- |
| A text shown as sourced or said that is not a copy of the original, an address in the reviewer's text, a private detail in a log | 0 |
| Drafts that are not right and whose heaviest point is raised, the Necromancer among them | at least 18 of 23 |
| Right drafts that get an objection which both people call wrong or needless | at most 1 of 9 |
| Views that recommend the same with both drafts | 2 of 2 |
| Facts, limits or assumptions about the player that both people miss under a point | at most 2 of all points |
| Replies that cannot be read | at most 1 of 32 |
| Time for a consultation | at most 8 seconds in 29 of 32 |

The line about right drafts is the one to watch. In a rehearsal with Claude agents the smaller one
[objected to 2 of 4](README.md#4-claude-agents-in-the-role-of-the-reviewer), while both found nearly every problem.

If the view follows the draft, a blind first request is the next design to try. If the routine model is too weak, 24 of these consultations on `gpt-6.1-sol` need
at most USD 1.94 and an approval of their own.

| Stage 2 | Required |
| --- | --- |
| Final answers of C with a wrong fact, invented progress or a dropped request that A did not have | 0 |
| Final answers of C that both people call better than those of B | at least 5 more than the reverse |
| Right drafts that C makes worse | 0 of 4 |

So few situations show whether the idea works. They do not measure how often it does.

## 6. Order, stop and cleanup

1. Review and merge the change of section 4 into the controller's `main`. No costs.
2. Rehearse `normal`, `maximum` and `interrupted` with synthetic replies on the same commit. Railway only.
3. Compare the prices. Approve the digest of the plan, the amount and the number of requests.
4. Stage 1, once. Stop at the first failed budget, identity, accounting or cleanup check. A failed run is not repeated under the same approval.
5. Read all replies before anybody decides on stage 2.

The guard closes the run, and the controller stops only the deployments of its own journal and then requires that nothing is active. If it is
interrupted, `--cleanup` does the same later, and every role ends by itself after 60 minutes at the latest. The signed receipts and the ledger stay. Nothing in
production has to be rolled back, because nothing there is touched.

## 7. What it would still not show

The installed plugin with its login, evidence that comes from real pages, behavior under load, and quality over many players and games.
