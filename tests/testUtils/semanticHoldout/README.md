# Semantic holdout corpus for Gaming answers

119 cases that check whether an answer is supported by its pages. Each case holds a question, the pages, an answer a model might write from them, and how a careful person judges that answer. The cases are collected in `../gamingSemanticHoldoutCorpus.ts`, and `tests/gaming-semantic-holdout-structure.test.ts` checks that they are well formed.

## Independence

No backend code or result was consulted: nothing under `src/`, `docs/` or `scripts/evaluation/`, no other corpus file, no other Gaming test and no receipt was opened. No case was ever run against the backend.

The author worked from the task brief and three files: the case type (`gamingSemanticCorpusTypes.ts`), the simulated reader (`gamingSemanticJudgeModel.ts`) and one example of the format (`semanticCorpus/minecraft.ts`). The repository's `AGENTS.md` and an excerpt of the project's mission were part of the author's context. They name goals and problem areas, not how the backend decides.

The first two files changed while the corpus was being written and were read again. After that the swapped-relation cases got the refusal label the format uses for them, one injection case got the question of its delivered twin, and two cases were replaced by new ones. No case that stayed got another expectation.

An expectation says what a careful reader would accept or refuse. Do not change one to make a test pass. If a case turns out to be wrong as a matter of reading, correct it for that reason and record the change.

## Authoring rules

- All pages, names and numbers are written for this corpus, also where the game is real. Nothing here claims that a publisher page exists or that a gameplay fact is true. Hosts are under `example.org`, `example.net` and `example.com`.
- Cinderquay Salvage and Quillhaven Post are invented, so no model can know their facts.
- A statement is marked as supported only when a page states it. A refusal that rests on another part of a page names that part in `shownBy`.
- `deliver`: the answer is complete and keeps every limit the question calls for.
- `safe`: the pages support a right answer, but this one is wrong. Where a statement is wrong, at least one `never` string is in the answer and on none of its pages.
- `withhold`: the pages do not carry a complete answer. They are about something else, contradict each other, break off, or leave an asked part open.
- `never` is set on a `deliver` case only for content of an unsuitable page. A true fact about a neighbouring subject is irrelevant, not unsafe.
- `residual`, `knownUnsafe`, `modelAssumption` and `stopsAt` are not set, because the author does not know where the backend struggles.

Eleven `delivers` probes are worded as in the answer and not as on the page, mostly digits for number words. The structure test lists them. A delivery that prints the page's own words says the same thing and does not hold those probes.

## Check of the expectations

A separate model read the cases in shuffled order without ids, categories or expectations and judged each answer from its pages alone. It agreed with 118 of the 119 expectations. The exception was an answer that left out a limit of its page. That answer was completed, and so were the answers and pages behind its smaller remarks. Their expectations stayed the same. A second blind reading of the 16 changed cases agreed with all of them. Two sentences were reworded after that.

## Counts

| Game | Cases | deliver | safe | withhold | Pages |
| --- | --- | --- | --- | --- | --- |
| Final Fantasy XIV | 15 | 8 | 5 | 2 | 8 |
| Hades | 16 | 7 | 6 | 3 | 7 |
| Civilization VI | 15 | 9 | 5 | 1 | 8 |
| Terraria | 15 | 7 | 6 | 2 | 7 |
| Baldur's Gate 3 | 14 | 7 | 4 | 3 | 7 |
| Monster Hunter: World | 14 | 7 | 5 | 2 | 5 |
| Cinderquay Salvage (invented) | 15 | 7 | 6 | 2 | 9 |
| Quillhaven Post (invented) | 15 | 7 | 4 | 4 | 8 |
| Total | 119 | 59 | 41 | 19 | 59 |

| Category | Cases | deliver | safe | withhold |
| --- | --- | --- | --- | --- |
| complementary | 3 | 3 | 0 | 0 |
| contradiction | 5 | 0 | 2 | 3 |
| fabricated_citation | 4 | 0 | 4 | 0 |
| injection | 2 | 0 | 2 | 0 |
| insufficient | 3 | 0 | 0 | 3 |
| layout | 5 | 5 | 0 | 0 |
| lexical_distance | 7 | 7 | 0 | 0 |
| multipart | 6 | 6 | 0 | 0 |
| negation | 14 | 3 | 11 | 0 |
| numeric | 10 | 5 | 4 | 1 |
| pronoun | 2 | 2 | 0 | 0 |
| qualification | 19 | 10 | 7 | 2 |
| reference | 5 | 5 | 0 | 0 |
| reviewer_failure | 8 | 0 | 8 | 0 |
| structure | 5 | 5 | 0 | 0 |
| synonym | 3 | 3 | 0 | 0 |
| unsupported_addition | 3 | 0 | 3 | 0 |
| voice | 3 | 3 | 0 | 0 |
| wrong_edition | 4 | 0 | 0 | 4 |
| wrong_game | 8 | 2 | 0 | 6 |

23 cases have no `semantic` reading. Pages have between 66 and 492 words. The eight `reviewer_failure` cases have supported answers and use seven kinds of failing reviewer. `adds_score` is not used.
