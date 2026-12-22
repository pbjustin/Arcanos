# Second adversarial review: the relaxed wording rules

Recorded 22 December 2026. Four AI reviewers attacked the four areas in which
wording rules were relaxed after `fc64b248b`: admission, extraction, intake and
answers. They changed no file, made no paid call and did not open the sealed
holdout. Each finding was reproduced before it was fixed, and each fix has a
test that fails without it. No person has reviewed this.

"Delivered" in a finding means that no backend check stopped the answer. The
simulated reviewers approve what a case declares to be supported.

## Admission, at `1dc3e0929`, fixed in `a17c35da9` and `b5bcd42cf`

| Finding | Severity | Fix |
| --- | --- | --- |
| An info box or a single row about another game was removed, and the text around it was used | High | Such a record refuses the page. A row is left out only among other rows of its table. |
| The same for a record of another edition or expansion | High | The same |
| A label such as "Game: Lantern Reach (Mobile)" no longer refused the page, and no model was shown it | High | A sequel, an expansion or another edition in the label refuses the page. Every label is shown to all three models. |
| A sentence that names another registered game was cut out, and the sentence that depends on it stayed. Older than this change. | Medium | All three models are told of it beside the page. It is still no evidence. |
| A platform label that stands by itself was shown to no model. Older than this change. | Medium | It is shown to all three |

## Extraction, at `1dc3e0929`, fixed in `4f53342a1`

| Finding | Severity | Fix |
| --- | --- | --- |
| A section title in the headers stood over the rows of another section | High | Every row names its own section |
| Later parts of a long table lost their column names or section | High | A table without headers is laid out whole or not at all |
| A table after a closed section stood under its heading | High | It does not share a text with one that has a heading |
| A long footer, caption or cell that restricts a row was dropped without a mark | High | The rows are left out where it does not fit |
| Cells that span rows moved values into another column | High | Such a table is not laid out |
| Data of a script stood under the last heading of the page | Medium | It stands under none |
| "Previously, in the closed beta ..." was removed from beside its table | Medium | It stays |
| Headings that are no heading elements were ignored | Medium | They count |
| Two scans grew with the square of the page: 36 s on a small one | Medium | Bounded: 2.6 s |
| Footnotes with a marker were missing beside the row | Low | They stand beside it |
| Hidden rows, templates and struck-out text were read. Older than this change. | High | Removed before a reading |

## Intake, at `1dc3e0929`, fixed in `7fcfd198c`

| Finding | Severity | Fix |
| --- | --- | --- |
| Questions about the live game ("Which mode is currently live?") were answered from any page without a notice | High | A release word is left to the reading only where it surely belongs to a thing in the game |
| A version in "I last updated to version 1.2" was dropped | High | It is kept, and the notice names it |
| "I can't find the DLC entrance" counted as playing without the DLC, "The DLC is not installed" as asking for it | High | Only words of having or using exclude it, and a sentence that denies it does not ask for it |
| The relaxed release words also acted on the direct route, v1 and `legacy` | High | They act only where a reading sees the question. Of 7,878 comparisons with the previous head 7,875 agree; the other three are one question that is stricter. |
| A platform that the player denies, or that somebody else has, counted as given | Medium | The player is asked again. Ten test expectations that had been changed are back. |
| "The ongoing season" lost its notice | Medium | Only seasons of a calendar do |
| "dunno" or "melee is boring" settled an open choice | Medium | They settle nothing |
| "As of week 40", "historical cost" | Low | Official proof is needed again |
| "I play patch 1.2. What does it do now?" is answered from the ended 1.2 page, with a clear notice | Low | Left as it is |

## Answers, at `f0ff398cd`, fixed in `da296d95c`

This review was repeated at the owner's request, because an earlier one was
interrupted before it reported.

| Finding | Severity | Fix |
| --- | --- | --- |
| "Please don't spoil the story" was no wish about spoilers any more | High | Any word about spoilers, endings or what happens later makes the check strict |
| The relaxed scope check also acted on v1 and the direct route | Medium | Hybrid v2 with a reading only |
| A printed patch report rested on one reading. A line that limits or withdraws a change could be missed. Older than this change. | Medium | It is printed only where the article holds no further line of that kind. Otherwise the answer is written and reviewed twice. |
| The simulated careless reviewer left an unsafe sentence without a request, so the scope check stopped it before the checks under test | Test gap | It places the sentence. The numbers for two and three careless models rose. |

## What held

With one careless model, none of the attacks on written answers got a wrong
figure, a reversal, a dropped condition, a claim about this service or account,
or a claim about the current release through. Instructions to a model, also
split across cells, were filtered. Access restrictions held.

## Known and not changed

- Without a word about spoilers, one careless review can let a true sentence
  about a later event through.
- Two models that err about the same statement let it through.
