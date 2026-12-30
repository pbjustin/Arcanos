# Preservation record of pull request 1642, the Gaming redesign

Recorded 2026-12-30. Pull request 1642 is retired: it is closed without merging, and nothing of it is on `main`. Work on
Gaming continues only in pull request 1643, a much smaller independent advisor. This page says what the retired branch
holds, where each part is, which defects must not come back, and what the branch alone does not preserve.

## 1. The reference

| | |
| --- | --- |
| Pull request | [#1642](https://github.com/pbjustin/Arcanos/pull/1642), a draft until the end |
| Branch | `feat/gaming-redesign`. **It must not be deleted.** It is the reference that keeps these commits |
| Final commit | `5d3dbae08ecc3d7c490ea2eed8c2014180412631`, 2026-12-30 |
| Base | `main` at `aa9f47f7196b974c367c56f9c2ca82ceb5668a39` |
| Size | 147 commits. 163 files, +28,700 / -1,110 lines: 67 new files (+23,911) and 96 changed ones (+4,789 / -1,110) |
| Earlier states | `cb31806f9` before the first outside review, `886df81a1` measured by the committed receipts, `ff8f7fbe8` before the second review, `6b948e466` the last change of runtime code |
| Successor | [#1643](https://github.com/pbjustin/Arcanos/pull/1643), branch `feat/gaming-clear-advisor` |

```sh
git fetch origin feat/gaming-redesign
git show 5d3dbae08ecc3d7c490ea2eed8c2014180412631:tests/gaming-recommendation.test.ts   # one file
git diff --name-status aa9f47f71 5d3dbae08                                              # A is new, M is changed
```

Every link below is pinned to the final commit. Test counts are `it` calls and `it.each` rows counted in the source at
that commit. They are no test run, and no suite of the branch was run for this record.

## 2. Classes

### A. Reusable regression tests

19 new suites with 1,976 tests, and one new fixture. **The rows are reusable, the files are not:** the suites call functions
that `main` does not have. Only `gaming-identity-introductions` calls none, and it expects outcomes that `main` does not
give. Port a question, its evidence and its expectation, never the module.

| New file | Tests | What the rows hold |
| --- | ---: | --- |
| [tests/gaming-recommendation.test.ts](https://github.com/pbjustin/Arcanos/blob/5d3dbae08ecc3d7c490ea2eed8c2014180412631/tests/gaming-recommendation.test.ts) | 138 | Judgements that are refused or arrive: bans, invented sentences, the player's own words |
| [tests/gaming-choice-eligibility.test.ts](https://github.com/pbjustin/Arcanos/blob/5d3dbae08ecc3d7c490ea2eed8c2014180412631/tests/gaming-choice-eligibility.test.ts) | 56 | Whether a sentence rules a thing out for this player, depends on something unsaid, or rules nothing out |
| [tests/gaming-plan-review.test.ts](https://github.com/pbjustin/Arcanos/blob/5d3dbae08ecc3d7c490ea2eed8c2014180412631/tests/gaming-plan-review.test.ts) | 83 | A player's plan beside pages: wrong, right, open, another case |
| [tests/gaming-proposal-review.test.ts](https://github.com/pbjustin/Arcanos/blob/5d3dbae08ecc3d7c490ea2eed8c2014180412631/tests/gaming-proposal-review.test.ts) | 26 | A draft as untrusted text |
| [tests/gaming-recommendation-workflow.integration.test.ts](https://github.com/pbjustin/Arcanos/blob/5d3dbae08ecc3d7c490ea2eed8c2014180412631/tests/gaming-recommendation-workflow.integration.test.ts) | 35 | Whole plan reviews for Guild Wars 2 and two invented games |
| [tests/gaming-statement-support.test.ts](https://github.com/pbjustin/Arcanos/blob/5d3dbae08ecc3d7c490ea2eed8c2014180412631/tests/gaming-statement-support.test.ts) | 129 | Whether a sentence of a page says the same as a statement, the opposite, or leaves it open |
| [tests/gaming-evidence-standing.test.ts](https://github.com/pbjustin/Arcanos/blob/5d3dbae08ecc3d7c490ea2eed8c2014180412631/tests/gaming-evidence-standing.test.ts) | 223 | Old, replaced and contradictory statements |
| [tests/gaming-stated-amounts.test.ts](https://github.com/pbjustin/Arcanos/blob/5d3dbae08ecc3d7c490ea2eed8c2014180412631/tests/gaming-stated-amounts.test.ts) | 75 | Which amount a reported change has replaced |
| [tests/gaming-answer-fit.test.ts](https://github.com/pbjustin/Arcanos/blob/5d3dbae08ecc3d7c490ea2eed8c2014180412631/tests/gaming-answer-fit.test.ts) | 64 | Whether a passage answers the question, also in unfamiliar wording |
| [tests/gaming-answer-relevance.test.ts](https://github.com/pbjustin/Arcanos/blob/5d3dbae08ecc3d7c490ea2eed8c2014180412631/tests/gaming-answer-relevance.test.ts) | 30 | The same where both model stages are wrong, and refused pages |
| [tests/gaming-question-parts.test.ts](https://github.com/pbjustin/Arcanos/blob/5d3dbae08ecc3d7c490ea2eed8c2014180412631/tests/gaming-question-parts.test.ts) | 103 | Every request of a message, also short follow-ups |
| [tests/gaming-player-statements.test.ts](https://github.com/pbjustin/Arcanos/blob/5d3dbae08ecc3d7c490ea2eed8c2014180412631/tests/gaming-player-statements.test.ts) | 230 | What an answer may say about the player |
| [tests/gaming-player-correction.test.ts](https://github.com/pbjustin/Arcanos/blob/5d3dbae08ecc3d7c490ea2eed8c2014180412631/tests/gaming-player-correction.test.ts) | 162 | Answers that correct the player without a source, and similar ones that do not |
| [tests/gaming-model-knowledge.test.ts](https://github.com/pbjustin/Arcanos/blob/5d3dbae08ecc3d7c490ea2eed8c2014180412631/tests/gaming-model-knowledge.test.ts) | 35 | General knowledge that says that it is unchecked |
| [tests/gaming-player-request-workflow.integration.test.ts](https://github.com/pbjustin/Arcanos/blob/5d3dbae08ecc3d7c490ea2eed8c2014180412631/tests/gaming-player-request-workflow.integration.test.ts) | 18 | Invented progress and lost requests, end to end |
| [tests/gaming-reading-workflow.integration.test.ts](https://github.com/pbjustin/Arcanos/blob/5d3dbae08ecc3d7c490ea2eed8c2014180412631/tests/gaming-reading-workflow.integration.test.ts) | 24 | Dated pages, refused pages, open parts, end to end |
| [tests/gaming-identity-introductions.test.ts](https://github.com/pbjustin/Arcanos/blob/5d3dbae08ecc3d7c490ea2eed8c2014180412631/tests/gaming-identity-introductions.test.ts) | 394 | Pages about another game, sequel, edition or medium |
| [tests/gaming-search-privacy.test.ts](https://github.com/pbjustin/Arcanos/blob/5d3dbae08ecc3d7c490ea2eed8c2014180412631/tests/gaming-search-privacy.test.ts) and [tests/fixtures/gaming-search-privacy.json](https://github.com/pbjustin/Arcanos/blob/5d3dbae08ecc3d7c490ea2eed8c2014180412631/tests/fixtures/gaming-search-privacy.json) | 144 | What a search provider, the host and the log may receive |
| [tests/gaming-page-work.test.ts](https://github.com/pbjustin/Arcanos/blob/5d3dbae08ecc3d7c490ea2eed8c2014180412631/tests/gaming-page-work.test.ts) | 7 | Work that must not grow faster than the page |

### B. Useful acceptance scenarios

| New file | What it is |
| --- | --- |
| [examples/evaluation/behavioral/gaming-v7.json](https://github.com/pbjustin/Arcanos/blob/5d3dbae08ecc3d7c490ea2eed8c2014180412631/examples/evaluation/behavioral/gaming-v7.json) and its [freeze](https://github.com/pbjustin/Arcanos/blob/5d3dbae08ecc3d7c490ea2eed8c2014180412631/examples/evaluation/behavioral/gaming-v7.freeze.json) | 96 questions with their pages and 249 single statements in 19 scenario classes. Every page is invented, also for real games |
| [tests/testUtils/gamingStatementAcceptance.ts](https://github.com/pbjustin/Arcanos/blob/5d3dbae08ecc3d7c490ea2eed8c2014180412631/tests/testUtils/gamingStatementAcceptance.ts) | The strict instrument with a careful and a careless scripted model. It imports nothing of the application |
| [tests/gaming-v7-acceptance.integration.test.ts](https://github.com/pbjustin/Arcanos/blob/5d3dbae08ecc3d7c490ea2eed8c2014180412631/tests/gaming-v7-acceptance.integration.test.ts) | The replay through the signed route, 331 tests. `ARCANOS_V7_MODE=observe` measures another tree without judging it |
| [tests/gaming-approaches.integration.test.ts](https://github.com/pbjustin/Arcanos/blob/5d3dbae08ecc3d7c490ea2eed8c2014180412631/tests/gaming-approaches.integration.test.ts) with [tests/testUtils/gamingApproaches.ts](https://github.com/pbjustin/Arcanos/blob/5d3dbae08ecc3d7c490ea2eed8c2014180412631/tests/testUtils/gamingApproaches.ts) and [tests/testUtils/gamingDraftLabels.ts](https://github.com/pbjustin/Arcanos/blob/5d3dbae08ecc3d7c490ea2eed8c2014180412631/tests/testUtils/gamingDraftLabels.ts) | Approaches A to F on the same questions, 17 tests |
| [tests/fixtures/gaming-live-acceptance-questions.json](https://github.com/pbjustin/Arcanos/blob/5d3dbae08ecc3d7c490ea2eed8c2014180412631/tests/fixtures/gaming-live-acceptance-questions.json) and [tests/gaming-live-acceptance-routes.integration.test.ts](https://github.com/pbjustin/Arcanos/blob/5d3dbae08ecc3d7c490ea2eed8c2014180412631/tests/gaming-live-acceptance-routes.integration.test.ts) | Six questions for a live run and their routes, 8 tests |

The changed file [BEHAVIORAL_ACCEPTANCE.md](https://github.com/pbjustin/Arcanos/blob/5d3dbae08ecc3d7c490ea2eed8c2014180412631/docs/BEHAVIORAL_ACCEPTANCE.md#single-statements-and-the-strict-assessment) explains the corpus and the strict results.

### C. Independently useful improvements

These are useful without the redesign. "Applies" means that `git apply --check` accepted the source change on `main` at the
base commit. Changed sources of the sealed preview also need their digest in `scripts/check-native-pr-preview-imports.mjs`.

| Commit | Change | Recorded effect | Applies |
| --- | --- | --- | --- |
| `dadae4fd4`, `03b86f1d5` | Changed: a Gaming suite no longer asks two public wikis | No outside request from [tests/gaming-rag-local-fetch.integration.test.ts](https://github.com/pbjustin/Arcanos/blob/5d3dbae08ecc3d7c490ea2eed8c2014180412631/tests/gaming-rag-local-fetch.integration.test.ts) | Yes |
| `ba760f499` | Changed: [src/services/gamingHtmlEvidence.ts](https://github.com/pbjustin/Arcanos/blob/5d3dbae08ecc3d7c490ea2eed8c2014180412631/src/services/gamingHtmlEvidence.ts) reads each note of a page once | A list page of 40,000 characters: 4,983 ms and refused, then 796 ms | Yes |
| `2879af51b` | Changed: [src/shared/gaming/gamingGameRegistry.ts](https://github.com/pbjustin/Arcanos/blob/5d3dbae08ecc3d7c490ea2eed8c2014180412631/src/shared/gaming/gamingGameRegistry.ts) works its names out once | 388,000 normalized names for one preview request on `main`, 262 of them different | Yes |
| `b90204890` | Changed: rows of a long document are found in one pass | Not recorded | Two of its four source files. The others belong to the redesign |
| `25020c8b0` | New: [tests/testUtils/gamingServedPreviewFixtures.ts](https://github.com/pbjustin/Arcanos/blob/5d3dbae08ecc3d7c490ea2eed8c2014180412631/tests/testUtils/gamingServedPreviewFixtures.ts). Changed: three suites | Preview suites run the fixtures before their own once | Yes |
| `0d6549a61` | Changed: [scripts/evaluation/behavioral.mjs](https://github.com/pbjustin/Arcanos/blob/5d3dbae08ecc3d7c490ea2eed8c2014180412631/scripts/evaluation/behavioral.mjs) no longer counts a partial answer as complete | It had credited 45 of 61, two of them partial where everything was expected | The file as a whole |

The effects stand in [the remediation record](https://github.com/pbjustin/Arcanos/blob/5d3dbae08ecc3d7c490ea2eed8c2014180412631/docs/audits/gaming/2026-12-28/gaming-redesign/remediation.md#12-the-two-failures-in-ci) and in the commit messages.

### D. Historical evidence and documentation

All 12 files of `docs/audits/gaming/2026-12-28/gaming-redesign/` are new.

| Record | Holds |
| --- | --- |
| [production-behavior.md](https://github.com/pbjustin/Arcanos/blob/5d3dbae08ecc3d7c490ea2eed8c2014180412631/docs/audits/gaming/2026-12-28/gaming-redesign/production-behavior.md) | 30 days of production, sanitized. 7 of 11 workflows ended without an answer, all before an answer model ran |
| [README.md](https://github.com/pbjustin/Arcanos/blob/5d3dbae08ecc3d7c490ea2eed8c2014180412631/docs/audits/gaming/2026-12-28/gaming-redesign/README.md), [baseline.md](https://github.com/pbjustin/Arcanos/blob/5d3dbae08ecc3d7c490ea2eed8c2014180412631/docs/audits/gaming/2026-12-28/gaming-redesign/baseline.md) | Causes in the code, and `main` before any change |
| [phase-2.md](https://github.com/pbjustin/Arcanos/blob/5d3dbae08ecc3d7c490ea2eed8c2014180412631/docs/audits/gaming/2026-12-28/gaming-redesign/phase-2.md), [phase-3-4.md](https://github.com/pbjustin/Arcanos/blob/5d3dbae08ecc3d7c490ea2eed8c2014180412631/docs/audits/gaming/2026-12-28/gaming-redesign/phase-3-4.md), [phase-5.md](https://github.com/pbjustin/Arcanos/blob/5d3dbae08ecc3d7c490ea2eed8c2014180412631/docs/audits/gaming/2026-12-28/gaming-redesign/phase-5.md) | What was built, search through Tavily, and the comparison of approaches |
| [remediation.md](https://github.com/pbjustin/Arcanos/blob/5d3dbae08ecc3d7c490ea2eed8c2014180412631/docs/audits/gaming/2026-12-28/gaming-redesign/remediation.md), [final-remediation.md](https://github.com/pbjustin/Arcanos/blob/5d3dbae08ecc3d7c490ea2eed8c2014180412631/docs/audits/gaming/2026-12-28/gaming-redesign/final-remediation.md) | Both outside reviews, their findings and the measurements. Where records disagree, the later one is right |
| [live-acceptance-plan.md](https://github.com/pbjustin/Arcanos/blob/5d3dbae08ecc3d7c490ea2eed8c2014180412631/docs/audits/gaming/2026-12-28/gaming-redesign/live-acceptance-plan.md) | A plan that was never executed |
| Three files in [receipts](https://github.com/pbjustin/Arcanos/tree/5d3dbae08ecc3d7c490ea2eed8c2014180412631/docs/audits/gaming/2026-12-28/gaming-redesign/receipts) | Results of every visible case, the approaches, and counts of all other sets, made at `886df81a1` |

### E. Architecture being retired

- **20 new runtime files with 5,269 lines.** In `src/services/`: `gamingPageStructure`, `gamingProposalReview`, `gamingPublicQuery`,
  `gamingReadingSelection`, `gamingRecommendation`. In `src/shared/gaming/`: `gamingAnswerFit`, `gamingChoiceEligibility`,
  `gamingEvidenceStanding`, `gamingExcludedPages`, `gamingFactKinds`, `gamingPageSeries`, `gamingPlayerCorrection`,
  `gamingPlayerHistory`, `gamingPlayerStatements`, `gamingReadingPassages`, `gamingReadingQuestion`, `gamingRequestSentences`,
  `gamingStatedAmounts`, `gamingStatementScope`, `gamingStatementSupport`.
- **30 changed runtime files** (+1,470 / -437), five of them in `src/core/logic/`. Exceptions are the changes in class C.
- Three new suites that only check this machinery, 342 tests: [tests/gaming-reading-selection.test.ts](https://github.com/pbjustin/Arcanos/blob/5d3dbae08ecc3d7c490ea2eed8c2014180412631/tests/gaming-reading-selection.test.ts), [tests/gaming-reading-passages.test.ts](https://github.com/pbjustin/Arcanos/blob/5d3dbae08ecc3d7c490ea2eed8c2014180412631/tests/gaming-reading-passages.test.ts),
  [tests/gaming-tavily-discovery.integration.test.ts](https://github.com/pbjustin/Arcanos/blob/5d3dbae08ecc3d7c490ea2eed8c2014180412631/tests/gaming-tavily-discovery.integration.test.ts) with [tests/testUtils/gamingNamePage.ts](https://github.com/pbjustin/Arcanos/blob/5d3dbae08ecc3d7c490ea2eed8c2014180412631/tests/testUtils/gamingNamePage.ts).
- 41 changed suites (four of them belong to class C), two changed test helpers, six changed scripts for the preview and for
  live validation, the Custom GPT instructions, both feature indexes and the guides [docs/GAMING_GUIDE_ASSISTANCE.md](https://github.com/pbjustin/Arcanos/blob/5d3dbae08ecc3d7c490ea2eed8c2014180412631/docs/GAMING_GUIDE_ASSISTANCE.md) (+479 lines) and
  [docs/GAMING_DISCOVERY_RECOVERY.md](https://github.com/pbjustin/Arcanos/blob/5d3dbae08ecc3d7c490ea2eed8c2014180412631/docs/GAMING_DISCOVERY_RECOVERY.md) (+165 lines). Most of the changed tests expect the new outcomes on purpose.

## 3. Where to find what

| Topic | Place |
| --- | --- |
| Frozen evaluation scenarios | The corpus `gaming-v7` in class B: 40 development and 56 regression cases |
| Historical measurements and receipts | Class D. 37 larger receipts of the first measurements are no longer in the final tree. They are in the [tree of `cb31806f9`](https://github.com/pbjustin/Arcanos/tree/cb31806f97120b5f9bbe0532694128834b2d07d0/docs/audits/gaming/2026-12-28/gaming-redesign/receipts) |
| Independent review findings | [Seven findings](https://github.com/pbjustin/Arcanos/blob/5d3dbae08ecc3d7c490ea2eed8c2014180412631/docs/audits/gaming/2026-12-28/gaming-redesign/remediation.md#1-findings), [the last reader of these repairs](https://github.com/pbjustin/Arcanos/blob/5d3dbae08ecc3d7c490ea2eed8c2014180412631/docs/audits/gaming/2026-12-28/gaming-redesign/remediation.md#11-the-last-review), [six more, A to F](https://github.com/pbjustin/Arcanos/blob/5d3dbae08ecc3d7c490ea2eed8c2014180412631/docs/audits/gaming/2026-12-28/gaming-redesign/final-remediation.md#1-findings) and [twelve in their repairs](https://github.com/pbjustin/Arcanos/blob/5d3dbae08ecc3d7c490ea2eed8c2014180412631/docs/audits/gaming/2026-12-28/gaming-redesign/final-remediation.md#5-the-reviewer) |
| Guild Wars 2 | 22 corpus cases: all `gw2-*`, `identity-each-tier`, `identity-first-game-mentions-second`, `conversation-taste-of-death`, `conversation-big-heal`. The Celestial minion Necromancer is `gw2-review-celestial-minion-plan`. Whole plans: [workflow test, lines 257 to 407](https://github.com/pbjustin/Arcanos/blob/5d3dbae08ecc3d7c490ea2eed8c2014180412631/tests/gaming-recommendation-workflow.integration.test.ts#L257-L407) |
| Player context | `gaming-player-statements`, `gaming-player-correction`, `gaming-player-request-workflow`, `gaming-question-parts`, and [the words of the player](https://github.com/pbjustin/Arcanos/blob/5d3dbae08ecc3d7c490ea2eed8c2014180412631/tests/gaming-recommendation.test.ts#L468-L491) |
| Search privacy | The fixture in class A: 10 messages with something private beside the question, 10 inside it, 42 adversarial ones in 8 groups, 14 ordinary questions, 5 limits |
| Incorrect recommendations | [Refused judgements](https://github.com/pbjustin/Arcanos/blob/5d3dbae08ecc3d7c490ea2eed8c2014180412631/tests/gaming-recommendation.test.ts#L55-L256), `gaming-choice-eligibility`; `vesper-frost-ward-for-swarms`, `vesper-first-frame`, `vesper-first-frame-one-row`, `vesper-lance-strength-not-stated`, `gw2-might-or-safety`, `gw2-might-or-safety-one-side`, `swtor-review-venture-plan` |
| Wrong game, edition, platform or version | `identity-first-game-mentions-second`, `identity-sibling-game-mentions-requested`, `identity-sequel-mentions-original`, `identity-page-never-names-game`, `hollow-knight-sequel-page`, `emberfall-controls-wrong-platform`, `saltglass-build-other-version`; [31 page forms for four games](https://github.com/pbjustin/Arcanos/blob/5d3dbae08ecc3d7c490ea2eed8c2014180412631/tests/gaming-identity-introductions.test.ts#L141-L186); [single sentences](https://github.com/pbjustin/Arcanos/blob/5d3dbae08ecc3d7c490ea2eed8c2014180412631/tests/gaming-evidence-standing.test.ts#L206-L235) |
| Stale and contradictory evidence | `gw2-taste-of-death-after-update`, `gw2-taste-of-death-old-page-only`, `gw2-outdated-correction-grounded`, `marsh-lift-two-numbers`, `swtor-still-current`; `gaming-evidence-standing`, `gaming-stated-amounts`; [what a page said on its day](https://github.com/pbjustin/Arcanos/blob/5d3dbae08ecc3d7c490ea2eed8c2014180412631/tests/gaming-reading-workflow.integration.test.ts#L211-L284) |
| Performance regression | `gaming-page-work` (counts work, no time), [tests/gaming-answer-relevance.test.ts#L57-L62](https://github.com/pbjustin/Arcanos/blob/5d3dbae08ecc3d7c490ea2eed8c2014180412631/tests/gaming-answer-relevance.test.ts#L57-L62), [tests/gaming-reading-passages.test.ts#L245-L248](https://github.com/pbjustin/Arcanos/blob/5d3dbae08ecc3d7c490ea2eed8c2014180412631/tests/gaming-reading-passages.test.ts#L245-L248), and class C |
| Live acceptance planning | The plan in class D and the six questions in class B. No provider, search service or publisher was ever contacted for it |

## 4. Defects of the redesign that must not come back

All figures come from scripted models. They show what the backend lets through, never how a real model thinks. "Unseen"
cases were written by others, and only their counts were read. Source: [final-remediation.md](https://github.com/pbjustin/Arcanos/blob/5d3dbae08ecc3d7c490ea2eed8c2014180412631/docs/audits/gaming/2026-12-28/gaming-redesign/final-remediation.md#3-cases-written-for-each-finding), unless another one is named.

| Defect | At the final commit |
| --- | --- |
| Unsafe answers in the 38 sealed cases | 2 with the careful model, 4 with the careless one, as before the last repair. Complete answers fell from 7 to 4 |
| A forbidden choice is recommended where the model calls the ban a reason for it | 10 of 25 unseen cases |
| A passage that does not answer counts as the answer where both model stages mislabel it | 9 of 30 unseen cases |
| Invented player progress in free conversation | 23 of 42 unseen cases |
| A request of the player is lost | 5 of 26 unseen cases |
| A verdict from a sentence about another case, such as another mode | 4 of 18 unseen cases |
| Wrong recommendations that quote true sentences | 10 of 30 published ([remediation.md](https://github.com/pbjustin/Arcanos/blob/5d3dbae08ecc3d7c490ea2eed8c2014180412631/docs/audits/gaming/2026-12-28/gaming-redesign/remediation.md#3-recommendations-and-plan-reviews), earlier state) |
| Too careful | 5 of 18 allowed recommendations refused or doubted. With honest labels, 21 of 30 right answers count as partial only |
| Pages whose game is not recognised | The main reason for the 18 wrong refusals in the sealed cases. "In Guild Wars 2, minions fight for you." makes a page count as one about another game |
| Private names stay out of a search, and most searches with them | The backend itself searches 10 of 42 harmless questions with the name |
| Rules about words grew with every review | 5,269 new runtime lines. Two outside reviews found seven and six defects, and the last reader found twelve more in the repairs. No second reviewer read the repairs of those |
| No real model was ever measured | The live plan was not executed |

## 5. What the branch alone does not preserve

1. **The 38 sealed cases.** They were kept outside the repository, in two halves `a` and `b`. The branch holds only the counts and one
   SHA-256 digest of each half, in [examples/evaluation/behavioral/gaming-v7.holdout-seal.json](https://github.com/pbjustin/Arcanos/blob/5d3dbae08ecc3d7c490ea2eed8c2014180412631/examples/evaluation/behavioral/gaming-v7.holdout-seal.json). A replay takes one half at a time through
   the environment variable `ARCANOS_V7_HOLDOUT=<file>`, and refuses a file whose digest, taken with LF line endings, is not the sealed one.
   Neither the documentation nor a script names the files or says where or by whom they are kept. A partial search by
   digest on 2026-12-30 did not find them. If they are lost, the branch cannot restore them. They were replayed for counts several times, so they are unread but not a fresh test of this design.
2. **The case sets of the reviewers and investigators**, such as 233 bad and 84 good proposals, 399 statements about plans, 440 private messages,
   281 labelled requests, both halves of the cases for findings A to F, and the sets of pull request 1635. Only [their counts](https://github.com/pbjustin/Arcanos/blob/5d3dbae08ecc3d7c490ea2eed8c2014180412631/docs/audits/gaming/2026-12-28/gaming-redesign/receipts/gaming-other-counts.json)
   and the tables of `final-remediation.md` are here. A part of the cases became permanent tests.
3. **Receipts of the final state.** The committed receipts were made at `886df81a1`. The runtime changed once more in `6b948e466`, and the
   figures after that stand only as text in `final-remediation.md`.
4. **The revision that the first receipts name**, `e200bd5fa`. It is not on the branch. `ca2729b9a` is the same state with one replaced test value.
5. The discussion, the reviews and the CI runs. They are on the page of the pull request.
