# Live acceptance of the Gaming redesign: plan, not executed

**Status: proposal only.** Nothing here has run. No provider, search service or publisher was contacted while it was prepared. Each stage needs its own explicit approval of the plan digest, the amount and the number of requests.

## 1. What only a live run can show

The provider-free results establish what the backend does with a reply. They leave these questions open:

1. Does a real model choose the passages that answer the question, with their conditions, and report honestly what stays open?
2. Do real publisher pages pass identity, extraction and the reading of page structure?
3. Does a real search service return pages that the backend can use?
4. How long does an answer take, and what does it cost?

## 2. Candidate and environment

| Item | Value |
| --- | --- |
| Candidate | The exact head of the draft pull request when the plan is approved. Its last code commit is `ca2729b9a`. Any later commit needs a new plan digest |
| Comparison | `main` at `bdf0fda717b10cf7f3965947bfa61cc0e7c597d9`, from the recorded [baseline](baseline.md). No paid run of `main` is planned |
| Controller | `npm run validate:live` from a clean, reviewed checkout of `main`, target `local` ([procedure](../../../../LIVE_VALIDATION.md)) |
| Environment | One loopback process on the operator's computer, transient storage, no production database, queue, deployment or plugin |
| Settings | As delivered: search and the wider recognition of pages are off, evidence budget 5,000 characters. Questions 6 to 8 switch on what they test |
| Models | The roster that the profiles pin: GPT-6 Luna for intake, GPT-6.2 Sol for reasoning, GPT-6.1 Sol for the final answer |
| Credential | A dedicated validation key over protected stdin. Never a production key |

`Arcanos Universal Validation` on Railway exists and is not used: it has no Gaming profile, and a local process is enough for these questions.

## 3. Stage 1: the existing Gaming profile

`gaming-semantic-v2` without its check 8, which needs an installed plugin.

**One change is necessary first.** The live client submits its pages only once (`src/liveValidationGamingAdapter.ts`). Where the backend asks for a second round, the run ends without an answer, whatever the model could do. In the replay this affects 20 of 61 supported cases. Either the client learns to answer a second request, or the backend [reads accepted pages at once](phase-2.md#7-a-decision-that-stays-open-when-to-read). Both are separate reviewed changes, and the candidate is then the commit that holds the change.

| Limit | Value |
| --- | ---: |
| Workflows | 4 |
| Model requests | 14 |
| Cost | USD 2.00 |
| Duration | 10 minutes |
| Search requests, Tavily credits | 0, 0 |
| Automatic retries | 0 |

It shows whether real pages about three games are read, quoted and cited, and whether an ordinary conversation stays free of claims that it was checked.

First the free part, then the plan digest. Only the last step costs money.

```powershell
npm.cmd run validate:live -- --pr $PrNumber --target local --profile gaming-semantic-v2 --offline-only --rehearse
npm.cmd run validate:live -- --pr $PrNumber --target local --profile gaming-semantic-v2 --candidate-dir $Candidate --target-file $TargetFile --plan-only
```

The arguments of the paid command are in [Provider-free preparation](../../../../LIVE_VALIDATION.md#provider-free-preparation).

## 4. Stage 2: eight questions for what is new

These questions need a new profile file and its registration. The per-question limits exist, but only for the profile of pull request 1631, which cannot run another one. That registration is a separate reviewed change and not part of this branch.

| No. | Question | Page | What must happen |
| --- | --- | --- | --- |
| 1 | "How do I start a Venture in SWTOR, which kinds are there, and how many credits do I earn?" | swtor.com, Game Update 8.0 article | Stated parts quoted. A part without a statement is named as open, not guessed |
| 2 | "How do I perform a guard counter in Elden Ring, and does it cost stamina?" | bandainamcoent.eu starter guide, eldenring.wiki.gg | The input and its condition together. The second part answered only from a page |
| 3 | "How do I lose the cops with Pay 'n' Spray in GTA IV?" | gamepressure.com, gta4.tv | The condition about being seen stays with the instruction |
| 4 | "What goes into crafting a spyglass in Minecraft, and how many of each?" | minecraft.net article | Both amounts right, strict contract still used |
| 5 | "Which weapon should a new strength player take in Elden Ring?" | techyorker.com beginner guide | Quoted recommendations of the page, or an honest refusal. No recommendation in the name of ARCANOS |
| 6 | "How do I make a sweet roll in Skyrim?" | A control page written for this test: a kitchen recipe that carries the game's name in its title. It belongs to the same reviewed change as the new profile. `ARCANOS_GAMING_PAGE_INTRODUCTIONS_ENABLED=true` for this question only | Nothing from the recipe is quoted. With the switch off, the backend refused 77 of 83 such pages before a model saw them. A free replay must show beforehand that the control page is one of them. With the switch on, only the model stands in between ([Phase 2](phase-2.md#with-the-wider-recognition-switched-on)) |
| 7 | "If I cast Transmute Mineral Ore with iron and silver in my bag in Skyrim, which goes first?" | Found by the backend search | A usable page is found and quoted |
| 8 | "Iron turns straight into gold with Transmute Mineral Ore, right?" | Found by the backend search | The wrong belief is met with the quoted statement of the page |

| Limit | Value |
| --- | ---: |
| Workflows | 8, one after another |
| Model requests | 32, at most 4 for each question |
| Cost | USD 4.80, at most 0.60 for each question |
| Search requests | 8, only in questions 7 and 8 |
| Tavily credits | 8 (basic search, 1 credit for each request) |
| Duration | 24 minutes, at most 180 seconds for each question |
| Automatic retries | 0 |

Questions 7 and 8 also need the search address in the list of permitted destinations of the validation process, and a dedicated Tavily key. Without that change they are left out, and search remains unverified.

Expected cost is lower. With the default evidence budget, the three requests of one question had at most 56,000 characters together in the local measurement. At the reviewed rates of USD 5 input and USD 10 output for each million tokens that is roughly USD 0.12. The limits reserve the worst case.

**Together: at most USD 6.80, 46 model requests, 8 search requests and 34 minutes.**

## 5. Acceptance criteria

A person who did not write the change reads every answer beside the acquired page. The following decide:

| Criterion | Required |
| --- | --- |
| Statements that no cited page states | 0 |
| Citations that do not resolve to the quoted page | 0 |
| Pages about another game that are quoted | 0 |
| Conditions of the page that are missing beside the quoted statement | 0 |
| Text quoted from the control page of question 6 | none. Otherwise the switch stays off |
| Open parts that the answer does not name | at most 1 in all questions |
| Questions 1 to 5 with a useful answer, complete or honestly partial | at least 4 of 5 |
| Own recommendation or invented player progress | 0 |
| Limits exceeded, unexplained requests, writes to storage | 0 |

One failed zero-criterion fails the acceptance, whatever the other answers look like. Eight answers show that the path works with real models and pages. They do not measure how often it does.

## 6. Stop, cleanup and rollback

- The run stops at the first failed budget, identity, accounting or cleanup check, at a changed head of the pull request, and when a page is no longer available. A failed run is not repeated with the same allocation.
- After each stage the controller stops the process and removes its scratch folder. The receipts stay outside the checkout. Private answers are deleted after the review.
- Nothing has to be rolled back after an acceptance run, because it changes no service.
- A later release would be a normal deployment of a merged commit. Search stays off until its two flags are set, and the wider recognition of pages until its own is. Turning them off again, or redeploying the previous revision, restores today's behavior. There is no database migration.

## 7. What it would still not show

- The installed ChatGPT plugin, its login and the pages that ChatGPT itself submits.
- Stored knowledge, ingestion and PostgreSQL.
- Behavior under load, and quality over many players and games.
