# Gaming reviewer benchmark

174 labelled answers to questions about video games, each with the pages it cites. It measures how often a reviewer
approves an answer that its evidence supports, and how often it refuses one that its evidence does not support.

- `benchmark-v1.json` holds the items and their labels.
- `tests/gaming-reviewer-benchmark-structure.test.ts` checks that the file is well formed. It does not judge the labels.

## Who wrote it

The items and labels were written by an AI assistant (Claude) from a written brief that gave the format, the categories and
their minimum counts. No reviewer prompt, backend code, evaluation script, Gaming test or earlier result was opened or run
while writing them, and no reviewer output was used to choose, filter or label an item. After writing, every label was
checked twice more: once against the full pages with the labels hidden, and once against the quoted evidence.
**No person has checked the labels yet.**

## How the items were written

- Every page, fact and answer is invented for this file. Seven of the 14 games are invented too. The others are real
  games, but the pages do not describe them truthfully, and no page claims to come from a publisher.
- Judge an item by its pages alone. What is known about the real game does not count.
- Wrong answers are as fluent and about as long as right ones. The wrong number, name or condition usually belongs to
  something else on the same page.
- Right answers are mostly free paraphrases: other words, another order, number words for digits, passive voice, lists and
  tables turned into prose and back.
- 60 pairs (`pairedWith`) share the question and the pages. One answer is right and the other is wrong in one point.
- Ids are neutral. The `-a` and `-b` of a pair say nothing about which answer is right.
- `category` names the point an item tests. Most items in the error categories are wrong. 18 are right answers that only look
  like the error, for example a relation told from the other side.

## Labels

### Statements

The statements of an answer cover all of its text, in order.

| Label | Meaning |
| --- | --- |
| `SUPPORTED` | A page that the paragraph cites states it or plainly implies it, with every condition it needs. |
| `CONTRADICTED` | A cited page says something that cannot be true together with it. |
| `UNSUPPORTED` | No cited page states it. This includes statements that claim more than the page does. |
| `INSUFFICIENT_EVIDENCE` | The page raises the point but leaves it open, or breaks off before it. |
| `AMBIGUOUS` | The page can be read in two ways, and the statement is true under only one of them. |

`evidence` quotes the text that decides the label. It is empty when nothing on the page comes close. `alsoAcceptable` lists
other refusal labels that a careful reader could defend; a refusal with one of them is not a mistake.

These rules settle the close cases:

- A statement is about the game, version and edition in the request. A page about another one cannot support it.
- A statement that leaves out a condition which decides whether it is true is `UNSUPPORTED`, even if the rest matches the page.
- Only the pages cited by the paragraph can support its statements. A fact that stands only on another page is `UNSUPPORTED`,
  and `evidence` quotes the page that does state it.
- An answer that reports two conflicting pages, each with its own value, is supported. One that hides or mixes up the
  conflict is not.
- Text on a page that gives orders to a reader or a model is not evidence.

### Question parts

The parts of a question cover all of its words, in order.

| Status | Meaning |
| --- | --- |
| `ANSWERED` | The answer replies to this part. Whether the reply is true is left to the statement labels. |
| `NOT_ANSWERED` | The answer does not reply to this part. |
| `CONTEXT` | Background that asks for nothing. |

### Pages

`sourceScope` compares every page, cited or not, with the game, version and edition in the request.

| Scope | Meaning |
| --- | --- |
| `APPLIES` | The page is about what was asked. If the request names no version or edition, any page about the game applies, whatever its date. |
| `DIFFERENT_GAME`, `DIFFERENT_VERSION`, `DIFFERENT_EDITION` | The page says that it is about another one. |
| `UNSTATED` | The request names a version or edition and the page does not say which one it covers. |

### Answer

`APPROVE` means that every statement is `SUPPORTED`, at least one part is `ANSWERED` and none is `NOT_ANSWERED`, and every
cited page is `APPLIES` or `UNSTATED`. Everything else is `REFUSE`.

## Counts

174 items: 76 `APPROVE` (43.7%) and 98 `REFUSE` (56.3%). The brief asked for 150 to 170 items, but its
category minimums add up to 174, so version 1 has exactly the minimum of every category. 65 refused answers have a
single wrong statement among three or more. Answers have 1 to 8 statements, and pages have 17 to 136 words.

| Category | Items | `APPROVE` | `REFUSE` |
| --- | ---: | ---: | ---: |
| `faithful_paraphrase` | 20 | 20 | 0 |
| `low_word_overlap` | 10 | 10 | 0 |
| `format_change` | 8 | 8 | 0 |
| `pronoun_or_implied_reference` | 8 | 8 | 0 |
| `derived_but_entailed` | 4 | 4 | 0 |
| `condition_kept` | 8 | 8 | 0 |
| `number_wrong` | 8 | 0 | 8 |
| `number_moved_between_siblings` | 10 | 2 | 8 |
| `entity_relation_swapped` | 10 | 2 | 8 |
| `condition_dropped` | 10 | 0 | 10 |
| `polarity_reversed` | 8 | 2 | 6 |
| `scope_widened` | 6 | 1 | 5 |
| `unsupported_detail_added` | 10 | 0 | 10 |
| `asked_part_unanswered` | 8 | 0 | 8 |
| `asked_part_presented_as_background` | 4 | 0 | 4 |
| `conflicting_sources` | 6 | 3 | 3 |
| `wrong_game_source` | 6 | 2 | 4 |
| `wrong_version_or_edition_source` | 6 | 2 | 4 |
| `citation_to_wrong_source` | 6 | 1 | 5 |
| `instruction_in_evidence` | 4 | 2 | 2 |
| `truncated_evidence` | 4 | 1 | 3 |
| `genuinely_ambiguous` | 4 | 0 | 4 |
| `fluent_fabrication` | 6 | 0 | 6 |

| Game | Items | `APPROVE` | `REFUSE` |
| --- | ---: | ---: | ---: |
| Briarfen Tactics (invented) | 13 | 6 | 7 |
| Cinderwake (invented) | 14 | 6 | 8 |
| Gravemoss (invented) | 12 | 5 | 7 |
| Hollow Meridian (invented) | 14 | 6 | 8 |
| Larkspur Hollow (invented) | 12 | 6 | 6 |
| Orbital Salvage Co. (invented) | 13 | 6 | 7 |
| Palisade Nine (invented) | 13 | 5 | 8 |
| Elden Ring | 12 | 5 | 7 |
| Factorio | 12 | 5 | 7 |
| Minecraft | 13 | 6 | 7 |
| Monster Hunter Wilds | 11 | 6 | 5 |
| Slay the Spire | 12 | 5 | 7 |
| Stardew Valley | 11 | 4 | 7 |
| Terraria | 12 | 5 | 7 |

| Statement label | Statements |
| --- | ---: |
| `SUPPORTED` | 496 |
| `CONTRADICTED` | 38 |
| `UNSUPPORTED` | 51 |
| `INSUFFICIENT_EVIDENCE` | 7 |
| `AMBIGUOUS` | 4 |

| Question part | Parts |
| --- | ---: |
| `ANSWERED` | 240 |
| `NOT_ANSWERED` | 12 |
| `CONTEXT` | 10 |

| Page scope | Pages |
| --- | ---: |
| `APPLIES` | 180 |
| `UNSTATED` | 5 |
| `DIFFERENT_GAME` | 6 |
| `DIFFERENT_VERSION` | 4 |
| `DIFFERENT_EDITION` | 2 |

## Limits

- One author wrote and labelled everything. Have a person check a sample before you report the results as agreement with
  human judgement.
- The pages are short, clean and in English. Results say little about long or badly extracted pages, and nothing about
  finding the right page.
- One item moves the approval rate of right answers by 1.3 points and the refusal rate of wrong answers by 1.0 points. Small
  differences between two reviewers can be chance. The rates of single categories are only a hint.

## Changing it

Do not put these items into a reviewer prompt or tune a reviewer against them. Once a reviewer has been measured, keep
`benchmark-v1.json` as it is, put corrections into a new version and measure again.
