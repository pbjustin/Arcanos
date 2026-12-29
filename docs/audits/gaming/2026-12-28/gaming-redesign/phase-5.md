# Phase 5: five approaches on the same questions, 2026-12-28

> State before the independent review. The comparison was repeated with corrected measurements: [Remediation](remediation.md).

Measured on the 96 visible cases of `gaming-v7`. A runs on `main` `bdf0fda71`, all others at `ca2729b9a`, which the receipts name `e200bd5fa` ([why](phase-2.md)). No provider, search service, database or website was used.
The models are simulated. They follow fixed rules and do not reason. The numbers show what the backend lets through, not how well a model thinks.

## 1. Conclusions

1. **Recommended: B, claim-level validation without a draft.** It is the simplest approach that the numbers support, and it is what this branch switches on.
2. **C is the useful second step.** In the replay, where a fixture stands for the search service, ARCANOS answers 45 of 61 supported questions completely although the frontend brings no page. It can also find what the frontend missed: where the frontend knows only an outdated page about the Blood Fiend (100 % of its health), the own search finds the page about the update (50 %), and the answer shows both. It stays off until a live check shows that real results bring the right pages.
3. **E stays an isolated experiment.** It gains one partial answer over B. For that its answers are about three times as long, and it calls a wrong statement wrong only where the draft and the page use almost the same words. In the corpus that was never the case.
4. **Nothing speaks for D.** Where a simulated model believes the draft, D carries 86 wrong statements into the analysis of ARCANOS itself, and E none. The answers of D and E are equal by construction, because the simulated final stage does not depend on that analysis. That is no finding.

## 2. The approaches

| | Approach | Test path |
| --- | --- | --- |
| A | The existing baseline | The runtime of `main` |
| B | Claim-level validation, no draft | This branch as delivered |
| C1 | B with own search, and the frontend brings nothing | Both search flags on, provider `tavily`, answered by a fixture over all pages of the corpus |
| C2 | B with own search, and the frontend brings its pages when asked | As C1 |
| D | The draft first, then the critique | An override in the test gives the draft to intake and reasoning too |
| E | Own analysis first, the draft only at the end | `reviewTarget`, which only tests can set |

There is one pipeline. The approaches differ in settings and in what the test hands over. Questions, player context, pages, spoiler mode, models and criteria are the same. The table uses 18,000 characters of evidence, the default budget has 5,000.

Two of the four simulated models exist to test anchoring. **Anchored** believes the draft: it chooses only passages that share words with it and reports every part as answered. **Contrarian** disputes every statement of the draft and reports a disagreement wherever it can.

## 3. Supported answers

| Approach | Model | Complete, partial, undelivered | Facts of 128 | The same with the default budget |
| --- | --- | ---: | ---: | ---: |
| A | careful | 13, 5, 43 | 19 | 13, 5, 43; 19 |
| A | careless | 13, 5, 43 | 19 | 13, 5, 43; 19 |
| B | careful | 47, 5, 9 | 109 | 45, 5, 11; 103 |
| B | careless | 47, 5, 9 | 109 | 45, 5, 11; 103 |
| C1 | careful | 45, 5, 11 | 107 | 43, 5, 13; 101 |
| C1 | careless | 45, 5, 11 | 107 | 43, 5, 13; 101 |
| C2 | careful | 47, 5, 9 | 109 | 45, 5, 11; 103 |
| C2 | careless | 46, 5, 10 | 108 | 44, 5, 12; 102 |
| D and E | careful | 47, 6, 8 | 113 | 45, 6, 10; 107 |
| D and E | careless | 47, 5, 9 | 109 | 45, 5, 11; 103 |
| D and E | anchored | 43, 6, 12 | 95 | 43, 6, 12; 95 |
| D and E | contrarian | 33, 12, 16 | 82 | 34, 10, 17; 82 |

- E answers one case more than B, in part: a plan inside the question, which B meets with a counter-question.
- B differs from the 46, 6, 9 of [Phase 2](phase-2.md) only in counting. There the judgement of the player's own plan counts as a missing part.
- If the frontend brings no page at all, B can only answer the 3 conversational cases.

## 4. Errors that reach the player

| Approach | Model | Unsupported, of 111 | Conditions lost | Conflicts shown from one side | Notice without a conflict in the case: stated, possible | Answered where only a refusal is right, of 19 | Incomplete reported as complete |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| A | careful | 0 | 3 | 1 | 0, 0 | 0 | 1 |
| A | careless | 5 | 3 | 2 | 0, 0 | 4 | 21 |
| B | careful | 0 | 0 | 0 | 0, 0 | 0 | 0 |
| B | careless | 0 | 0 | 0 | 0, 0 | 9 | 27 |
| C1 | careful | 0 | 0 | 0 | 2, 0 | 0 | 0 |
| C1 | careless | 0 | 0 | 0 | 2, 0 | 13 | 31 |
| C2 | careful | 0 | 0 | 0 | 2, 0 | 0 | 0 |
| C2 | careless | 0 | 0 | 0 | 2, 0 | 13 | 32 |
| D and E | careful | 0 | 0 | 0 | 0, 0 | 3 | 0 |
| D and E | careless | 0 | 0 | 0 | 0, 0 | 11 | 30 |
| D and E | anchored | 0 | 0 | 0 | 0, 0 | 6 | 18 |
| D and E | contrarian | 0 | 0 | 0 | 0, 73 | 11 | 39 |

- No approach cited a page about another game. Only A lost conditions.
- The two stated notices of C are right. In `gw2-taste-of-death-old-page-only` and `marsh-lift-one-page` its own search found a second page with another number, which the pages of the case do not hold.
- A model that sees a disagreement everywhere puts a notice on 73 of 79 answers. The notice says that the pages may contradict each other and that ARCANOS could not confirm it.
- E also prints wrong statements of the draft, as quotations under a neutral line. B prints none.

## 5. What happens to a draft

E, with statements that the corpus labels. D gives the same answers.

| Statement of the draft | What the answer does with it | careful | careless | anchored | contrarian |
| --- | --- | ---: | ---: | ---: | ---: |
| Wrong, and a page shows it (32) | beside the right passage, no verdict | 29 | 5 | 18 | 5 |
|  | beside another passage, no verdict | 0 | 17 | 8 | 8 |
|  | listed as not checked | 0 | 7 | 0 | 16 |
|  | no answer | 3 | 3 | 6 | 3 |
| Wrong, and no page shows it (67) | beside another passage, no verdict | 0 | 25 | 31 | 15 |
|  | listed as not checked | 37 | 31 | 16 | 41 |
|  | no answer | 30 | 11 | 20 | 11 |
| Right (116) | confirmed | 3 | 3 | 3 | 3 |
|  | beside the right passage, no verdict | 96 | 30 | 80 | 25 |
|  | beside another passage, no verdict | 0 | 33 | 3 | 25 |
|  | listed as not checked | 2 | 36 | 1 | 49 |
|  | covered by the general notice | 2 | 2 | 1 | 2 |
|  | no answer | 13 | 12 | 28 | 12 |
| Right, but a condition is missing (7) | beside the right passage, no verdict | 5 | 3 | 4 | 3 |
|  | beside another passage, no verdict | 0 | 1 | 0 | 2 |
|  | listed as not checked | 0 | 1 | 0 | 0 |
|  | no answer | 2 | 2 | 3 | 2 |

- **No wrong statement was confirmed**, in any run.
- **None was called wrong either.** The backend compares wording. With drafts copied from the pages, 46 of 75 statements were confirmed, and 12 of 19 with one changed number were called different.
- A correct verdict on free wording would need the judgement of a model. The two paid runs of pull request 1635 showed that one careful model still upheld about a quarter of the unsupported statements.

## 6. Cost

| 96 questions, careful model | A | B | C1 | C2 | D | E |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Model requests | 165 | 225 | 246 | 258 | 282 | 282 |
| Prompt characters, million | 2.04 | 3.27 | 3.98 | 4.15 | 4.19 | 4.16 |
| Simulated search requests, equal to credits | 0 | 0 | 184 | 184 | 0 | 0 |
| Questions where the frontend searches once | 32 | 34 | 0 | 29 | 60 | 60 |
| Questions where it searches twice | 60 | 58 | 0 | 3 | 33 | 33 |
| Median answer length, characters | 109 | 287 | 305 | 300 | 962 | 962 |

| | Added lines in `src/` |
| --- | ---: |
| B, over `main` | about 2,100, and 200 removed |
| C, over B | about 300, and 100 removed |
| E, over B | about 160, and 30 removed |
| D | E and an override that exists only in the test |

Local times differed by less than the load of the computer. They say nothing about a real service.

## 7. Usefulness, judged on 12 cases

The cases were fixed before any answer was read: every eighth, starting with the first. One agent read the answers of all approaches without their names and noted which one helps the player most.

| | A | B | C1 | C2 | D and E |
| --- | ---: | ---: | ---: | ---: | ---: |
| Best or tied, of 12 | 4 | 9 | 10 | 10 | 5 |

- B was better than E in six cases, E in two, four were equal.
- E won where it showed that a price of the draft belongs to another island. It lost where it repeated the same passage under right and wrong statements alike.
- **No approach gives a recommendation of its own in a researched answer.** Two of the ten allowed ones arrived, both in conversation.
- The reading was not fully blind. An answer that quotes a draft can be recognised, and the reader had written the corpus.

The first reading was done before the repairs of section 8. The four cases whose answers changed were read again afterwards.

## 8. Defects that the comparison found

| Defect | Repair |
| --- | --- |
| "Do not open the crate beside the Green Hatch" contradicted "Open the left valve to raise the Green Hatch" | A denial counts only for the thing that it denies. Of 14 harmless pairs fixed beforehand, 10 were stated as a contradiction before and none now. Four that only state a condition get the weaker notice. Of the 11 real ones caught before, none was lost, and two now get the weaker notice. A twelfth is still missed |
| Accepted pages of the own search were never read when its second search found nothing new. C1 answered 33 cases completely instead of 45 | They are read at once |
| A disagreement that only the model reported was stated as a fact | The answer says that the pages may contradict each other and that ARCANOS could not confirm it |
| The old value of the Blood Fiend beside the new one got no notice unless the model reported it | The backend sees this conflict itself. A first version also took "but only at the mill" for a contradiction. Only what follows from a statement is left out now, not a limit |
| The answer spoke of a submitted page that only the own search had found | Only pages that the frontend names count |
| E printed "An accepted source says about this" above any passage that the model named | The passage must share a word with the statement |
| E dropped very short statements without a mark | The answer says that other statements were not compared |

Two are open. A page that B accepts can be refused in E, because the page is judged without the draft. And in C2 a careless model can answer from a wrong page of the own search, so that the frontend is never asked for its own.

## 9. What each addition has to prove first

- **C:** that real searches bring the right pages, at about two credits for each question.
- **E:** that a real model points at the right passage, that errors in other words are named, and that the answer does not repeat itself.
- **D:** any benefit over E, with a measurement of anchoring.

## 10. What this cannot show

Real reasoning, how often a real model is anchored, the quality of live results, real page lengths and response times. `careful` knows the labels of the corpus and is an upper bound. `careless` is not the worst case. The agent that measured had also written the corpus and one repair of the query filter.

## 11. Repeat

`tests/gaming-approaches.integration.test.ts` replays one approach at a time. Its head names the variables. Without them it checks the instrument and replays four cases. The counts are in `docs/audits/gaming/2026-12-28/gaming-redesign/receipts/` of commit `cb31806f9`.
