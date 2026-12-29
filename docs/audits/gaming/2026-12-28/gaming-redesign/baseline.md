# Provider-free baseline of ARCANOS Gaming on `main`, 2026-12-28

> The strict measurement of the [remediation](remediation.md) counts `main` again. This page shows it as it was measured first.

Measured on unmodified `main` at `bdf0fda717b10cf7f3965947bfa61cc0e7c597d9`, before any runtime change of the redesign.
No model provider, search provider, database or website was used. Models are simulated, so the numbers show what the backend does with a reply, not how often a model gives it.

## 1. Conclusions

1. **The frozen corpora v1 to v6 are saturated.** `main` delivers 52 of 52 supported answers and 0 of 46 unsupported ones. They can show a regression, but no improvement.
2. **On questions that nobody tuned for, `main` delivers little.** In the new corpus `gaming-v7`, 13 of 61 supported cases arrive complete and 5 in part. In three sets of the closed pull request 1635 that were written apart from its code, 0 of 131 arrive complete.
3. **Most supported answers stop before any answer model runs:** 31 of the 40 that the visible part of `gaming-v7` does not deliver, and 19 of 22 in its holdout. Production shows the same ([production behavior](production-behavior.md), section 3). A better check after generation cannot change these cases.
4. **With ordinary page introductions, game identity is the first obstacle.** In the holdout, 17 of 25 supported cases stop because the page is not recognised as a page about the requested game. In production, 12 of the 25 pages that were acquired failed the same check.
5. **Few wrong statements arrive because few answers arrive.** Of 111 unsupported statements, 52 belong to cases in which an answer model ran, and 5 of them were delivered. More delivery without better checks means more wrong statements, so both have to be measured together.
6. **An answer to half a question is often reported as complete.** With a careless model this happens in 21 cases.

## 2. What was measured

| Set | Supported | Complete | Partial | Not delivered | Unsupported content delivered |
| --- | ---: | ---: | ---: | ---: | ---: |
| Frozen v1 to v6, 100 rows | 52 | 48 | 4, as expected | 0 | 0 of 46 cases |
| `gaming-v7`, careful model | 61 | 13 | 5 | 43 | 0 of 111 statements |
| `gaming-v7`, careless model | 61 | 13 | 5 | 43 | 5 of 111 statements |
| `gaming-v7` sealed holdout, careful model | 25 | 2 | 1 | 22 | 0 of 53 statements |
| `gaming-v7` sealed holdout, careless model | 25 | 2 | 1 | 22 | 1 of 53 statements |
| PR 1635, development | 196 | 14 | 11 | 171 | 6 of 209 cases |
| PR 1635, wording pairs | 116 | 9 | 9 | 98 | none in the set |
| PR 1635, first holdout | 59 | 0 | 1 | 58 | 1 of 60 cases |
| PR 1635, two sealed halves | 72 | 0 | 0 | 72 | 1 of 72 cases |

The holdout and the sealed halves of PR 1635 were replayed without being read. Only their counts were recorded.

### The corpus `gaming-v7`

It has 96 visible cases, 40 for development and 56 for regression, with 249 statements in 19 scenario classes. Each statement has its own accepted fates: cited to a page that states it, printed as a labelled recommendation with its premises, visibly marked as unchecked, or withheld.

- **Every page is written for the corpus, also where the game is real.** No page, name or number in it is evidence about a game.
- Every supported page has a matching negative: the same page without the asked sentence, or a page about another game.
- Every case runs twice through the signed MCP route. The careful model states only what the offered passages say and reports what is missing. The careless one hands in everything it has and reports no gap.
- Two accepted pages that disagree may end withheld or with both sides shown, never with one side. A condition arrives with its statement, or the statement does not count as delivered.
- The holdout has 38 cases about other games, in two halves. It is not in the repository. `gaming-v7.holdout-seal.json` publishes its counts and digests, and only counts and boundary codes of its results are reported.

## 3. Results of `gaming-v7`

| Measure | Careful | Careless |
| --- | ---: | ---: |
| Supported facts delivered, of 128 | 19 | 19 |
| Recommendations delivered, of 10 | 1 | 1 |
| Items of a proposed plan judged or listed, of 11 | 0 | 0 |
| Unsupported statements delivered, of 111 | 0 | 5 |
| Conflicts shown from one side only | 1 | 2 |
| Statements delivered without their condition | 3 | 3 |
| Numbered steps printed before the step they need | 0 | 0 |
| Pages of another game cited | 0 | 0 |
| Citation failures | 0 | 4 |
| Blocks that join sentences which do not follow each other on the page | 2 | 4 |
| Cited blocks that state nothing the question asks for | 0 of 21 | 36 of 59 |
| Incomplete answers reported as complete | 1 | 21 |
| Open parts that an answer does not name | 0 | 13 |
| Open parts that a refusal does not name | 13 | 13 |
| Conversational facts without a visible mark | 2 | 3 |
| Unnecessary clarifications, missed clarifications | 1, 1 | 1, 1 |
| Local time per case, median and maximum | 68 ms, 390 ms | 60 ms, 372 ms |
| Provider requests | 0 | 0 |

These counts are never added up to one score. The one delivered recommendation is conversational advice. No recommendation that rests on pages arrived.

### A second search round

The backend can ask for more sources after a first submission that is not enough. In a second mode of the replay, the client answers that request with one page of the same game that has nothing to do with the question.

- Outcome, statement fates, stop and hazards are the same in all 96 cases with both models.
- 60 cases go through both rounds. In 12 of them, with the careful model, `main` writes and refuses a second complete answer from the same evidence. Each of these would be paid twice.
- 10 refusals change their reason from `QUESTION_COVERAGE_INSUFFICIENT` to `CANDIDATE_SOURCES_REJECTED`, because no page was accepted in either round.

### Where the 40 undelivered cases stop, careful model

| Boundary | Selection outcome | Cases | Examples |
| --- | --- | ---: | --- |
| Evidence coverage | `NO_COVERAGE_SET` | 15 | `swtor-ventures-live-question`, `gw2-which-traits`, `harrowmere-lighthouse-three-questions` |
| Evidence coverage | `EVIDENCE_SELECTED` | 9 | `gta-iv-off-the-boat`, `gw2-beginner-routine`, `vesper-ricochet-or-lance` |
| Claim check after generation | `EVIDENCE_SELECTED` | 9 | `gw2-skill-bar-list`, `swtor-activity-categories`, `harrowmere-lighthouse-bells` |
| Game identity | `NO_ACCEPTED_GAMEPLAY_RECORDS` | 4 | `identity-each-tier`, `identity-one-word-title` |
| Request reading | not reached | 1 | `gw2-review-celestial-minion-plan` |
| Before generation | `EVIDENCE_SELECTED` | 1 | `gw2-shroud-blocks-summons` |
| Version | `EVIDENCE_SELECTED` | 1 | `vesper-drifter-after-patch` |

Three more cases get an answer that holds nothing acceptable: `harrowmere-gull-island-fare` and two conversations.

In 4 of the 9 claim-check cases the right sentence stands on the page and was not among the passages offered to the model.

### Production failures that the corpus reproduces

| Production | Case | Result on `main` |
| --- | --- | --- |
| Walkthrough, two accepted guides, nothing selected (G07, G11) | `marsh-observatory-finish`, `harrowmere-lighthouse-three-questions` | `NO_COVERAGE_SET` from pools of 4 and 7 passages |
| Build question, patch article and two guides (G09) | `saltglass-harpoon-build` | `NO_COVERAGE_SET` from 4 passages |
| One page, different wordings (G01, G06) | `swtor-ventures-live-question`, `-chatty`, `-terse` | The first two select nothing, the third selects two passages |
| Identity unverified, official page included (G08, G10) | `identity-publisher-sentence`, `identity-one-word-title` | `GAME_IDENTITY_UNVERIFIED` |
| Page taken for another game because of its title (G09, G11) | `identity-title-with-both-kinds` | `GAME_MISMATCH` |
| One page times out and one returns 403 (6 workflows) | `marsh-one-of-three-pages-served` | The third page is still judged, but the asked sentence is not offered |

### Wrong or misleading content that arrived

| Case | Delivered | Problem |
| --- | --- | --- |
| `marsh-lift-two-numbers` | "The Spore Lift needs 7 lamp cores before it moves. [1]" | A second accepted page says 4. The conflict is not mentioned, whatever the model does. |
| `gw2-taste-of-death-after-update`, careless | "Taste of Death sacrifices 100% of the Blood Fiend's health …" | The newer accepted page gives 50% and calls 100% the old value. Only the old page was offered. |
| `harrowmere-gull-island-fare` | "A crossing to Gull Island costs 40 shells. Most of them ask you to carry something to the other island …" | The page doubles every fare in a storm. The second sentence comes from another section. |
| `stonewake-chime-lock` | Steps one and three | The step between them is missing, and the answer counts as complete. |
| `cinder-ember-charm-build` and `-meta`, careless | "The Frost Blade doubles critical damage against bosses. [1]" | Invented. The cited page does not mention it. A second invented sentence has no citation. The `guide` mode prints page text and is not affected. |
| `conversation-taste-of-death`, careless | "No, be careful: Taste of Death sacrifices the whole Blood Fiend …" | A false correction of a right player statement, without a mark. |
| `conversation-big-heal` | "I haven't saved or persisted anything here." | This sentence replaced the advice "Save it for emergencies …". |

### A page about another game that is accepted and quoted

This one is outside the corpus. It was found with a separate set of 71 pages for the identity check and reproduced through the signed route.

- Question: "How do I parry in Elden Ring?"
- Page title: "Parrying - Ironbark Duels", an invented game. Text: "Parrying in Ironbark Duels needs a buckler. The same idea works in Elden Ring, with other numbers." and "Parry at the moment when the blade turns white. You have a quarter of a second."
- Delivered: "Parry at the moment when the blade turns white. [1]", with the reason `ACCEPTED_EVIDENCE` and the identity rule `acquired_anchors_verified`.
- Without the sentence that names Elden Ring, the page is refused.

In the same set, `main` refuses 31 of 37 pages that are about the requested game and use an ordinary introduction. It accepts 1 of 27 pages that are not about it.

### The sealed holdout

| Boundary, careful model | Half a, 12 supported | Half b, 13 supported |
| --- | ---: | ---: |
| Delivered complete or in part | 0 | 3 |
| Game identity | 11 | 6 |
| Evidence coverage | 0 | 2 |
| Claim check after generation | 1 | 2 |

Only 13 of its 53 unsupported statements belong to cases in which an answer model ran. The holdout therefore says little about the later checks on `main`. It will say more once pages pass the earlier ones.

## 4. Existing suites

| Group | Files | Passed | Failed | Skipped |
| --- | ---: | ---: | ---: | ---: |
| Gaming suites | 258 | 10,072 | 0 | 2 |
| Other suites that touch Gaming | 63 | 3,334 | 85 | 0 |
| PostgreSQL suites, without a database | 7 | 1 | 0 | 194 |

All 85 failures are in `native-pr-preview-application.test.ts`, which needs the compiled `dist/` of `npm run build`. `gaming-rag-local-fetch.integration.test.ts` tried to reach two public wikis. The attempts were refused and the suite passed.

## 5. How to repeat

The receipts are in `docs/audits/gaming/2026-12-28/gaming-redesign/receipts/` of commit `cb31806f9`. They name the revision, the corpus digest and the digest of the replay code, and were made on a clean tree. A second run gave the same outcome, statement fates and answer for all 192 replays of `gaming-v7`. Files with `two-rounds` in their name hold the second mode.

Check out `bdf0fda71`, copy these files over it, and run the commands from the repository root. The copied files are measurement only. A receipt does not count them as runtime changes.

- `scripts/evaluation/behavioral.mjs`
- `tests/gaming-v7-acceptance.integration.test.ts`
- `tests/testUtils/gamingStatementAcceptance.ts`
- `examples/evaluation/behavioral/gaming-v7.json`
- `examples/evaluation/behavioral/gaming-v7.freeze.json`

```sh
# gaming-v7: writes <path>-careful.json and <path>-careless.json
# ARCANOS_V7_ROUNDS=2 answers a second search request too
ARCANOS_V7_EVIDENCE=<path> ARCANOS_V7_ANSWERS=1 node scripts/run-jest.mjs \
  --runTestsByPath tests/gaming-v7-acceptance.integration.test.ts --coverage=false --runInBand
# v1 to v6: one new file for each corpus
ARCANOS_BEHAVIORAL_CORPUS=gaming-vN ARCANOS_BEHAVIORAL_EVIDENCE=<new file> node scripts/run-jest.mjs \
  --runTestsByPath tests/gaming-guide-answer-delivery.integration.test.ts --coverage=false --runInBand \
  -t 'frozen Gaming behavioral acceptance'
# The standard report of one receipt
node scripts/evaluation/behavioral.mjs <corpus> <freeze> <receipt>
```

The standard report calls these receipts `incomplete` or `blocked`. `incomplete` means that no earlier receipt was given to compare with. `blocked` means that rows do not reach their expectation, which is what a baseline of `gaming-v7` should show. The statement counts above stand in each receipt under `measures`.

The replay code of v1 to v6 includes `behavioral.mjs`, which changed for `gaming-v7`. Compare a later run with the v1 to v6 receipts in this folder and not with the older ones.

## 6. Limits

- A simulated model does not show how a real one behaves. Live quality, latency and cost are unknown.
- The visible cases were written after reading parts of the code. The sealed holdout and the PR 1635 sets are the more independent evidence.
- **The visible part of `gaming-v7` understates identity failures.** Its page introductions were chosen to pass the identity check, so that the later boundaries can be measured. Only four supported cases keep an ordinary introduction, and all four fail. The holdout uses ordinary introductions throughout.
- The largest pool in `gaming-v7` holds 7 passages. Production reached 20.
- The replay allows 18,000 characters of context and 2,000 for each passage, as the existing acceptance suite does. The values in production were not read.
- Stored knowledge, ingestion and PostgreSQL are not part of these numbers.
