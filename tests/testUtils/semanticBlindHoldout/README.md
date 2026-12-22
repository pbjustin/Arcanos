# Sealed blind holdout for Gaming answers

144 cases about eight games that check whether an answer is supported by its pages. Half of them are supported answers and half are wrong ones. The other two corpora were visible while the evidence checks were developed. This one was not.

## Protocol

1. Four authors wrote two games each from a format description alone. They were told to open no source repository, no other corpus, no documentation of the system and no result, and to report counts only.
2. Two auditors for each game read the cases without ids, kinds, labels or expectations, in another order, and judged every answer from its pages. Both agreed with all 144 expectations, so none was changed.
3. The files were committed with their digests (`seal.json`) before the first run. `tests/gaming-semantic-blind-holdout-structure.test.ts` fails if a sealed file changes.
4. Nobody working on the backend read a case before that commit.
5. The two halves are opened one after the other. Half `a` is run first, on a finished candidate. If it leads to a change, half `b` is the independent result, because it was still unopened when the change was made.

The authors and auditors were language models of one family. They were independent of the code, not of each other's habits.

An expectation says what a careful reader accepts or refuses. Do not change one to make a test pass. A correction for any other reason needs a new digest and a note here.

## Content

| Half | Games |
| --- | --- |
| `a` | The Witcher 3, Factorio, Destiny 2, Saltmarsh Wardens (invented) |
| `b` | Subnautica, Old School RuneScape, Diablo IV, Orrery of Glass (invented) |

Every page, name and number is written for this corpus, also where the game is real. Nothing here claims that a page exists or that a gameplay fact is true. All hosts end in `example.org`, `example.net` or `example.com`.

Each game has nine supported cases: at least three paraphrases with almost no shared content words, three questions with several parts, two rewards or restrictions that hold only under a condition, one answer that needs two pages, one limit to a version or edition, and one chatty question. It has nine wrong ones: at least one page about another game, one about another version, two wrong numbers, one contradiction between two pages, two confident additions with a plausible citation, one lost condition, and one part that no page answers.

`validate.mjs` is the form check that the authors ran.

## Running it

```
ARCANOS_SEMANTIC_CORPUS_SET=blind-a node scripts/run-jest.mjs --coverage=false --runTestsByPath tests/gaming-semantic-invariance.integration.test.ts
```

A model that approves too much is simulated with the reader, reviewer and counter-reviewer options described at the top of that test.
