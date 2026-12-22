# Pull request #1634: preservation record

Lifecycle: historical. Captured 21 December 2026 (UTC). This file records
the final state of [pbjustin/Arcanos#1634](https://github.com/pbjustin/Arcanos/pull/1634)
and what its successor keeps. It is not updated after the successor opens.

## Final state

| | |
| --- | --- |
| Title | Answer multi-part Gaming questions about one named subject |
| Branch | `fix/gaming-live-evidence-coverage`, kept on the remote |
| Head | `5c284b1e14bf18fdc5a77cefe4edea38789da584` |
| Commits | `22362a4c2f81ec095317723f9e0ba691991cf6c0`, `5c284b1e14bf18fdc5a77cefe4edea38789da584` |
| Base | `main` at `10f9aa6779dd43e1c163f9f5d5d90e5888dd50b2` |
| Closed | 2026-12-21T21:25:10Z, not merged |
| Record on the pull request | [closing comment](https://github.com/pbjustin/Arcanos/pull/1634#issuecomment-7927080908) |

After the closure, `refs/heads/fix/gaming-live-evidence-coverage` and
`refs/pull/1634/head` were read from the remote and both resolved to the head
above. Nothing that was already merged was reverted.

## Why it was closed

The change made the failed question pass by teaching the backend how three
particular answers are worded: a character-creation sentence for "how do I
start", a "split into N categories" lead with label lines for "what
activities", and four sentence frames with a marked list for "what can I
earn". Each was guarded by lists of status, pointer and hedge words. That is
the mechanism that caused the failure. Each further page layout needs another
reader, and a supported answer in other words is still rejected.

## Root causes it recorded

All four are present on `main` at the base revision.

1. The question loses its subject. It is split on commas and "and", and each
   clause keeps only its own words. "what types of activities are involved"
   and "what can I earn by completing them" become requirements with no
   subject, "them" has no antecedent, and the alias "SWTOR" stays a required
   word.
2. One excerpt for each record. A record is cut to a single excerpt of at most
   1,200 characters, chosen by shared question words, before any support
   decision.
3. Lists have no structure after extraction. Headings, paragraphs and list
   items all become bare lines.
4. "Classic" in a title reads as a different game. "SWTOR Classic and Expert
   Venture Rewards" is rejected with `GAME_MISMATCH`, although the game
   registers no editions. The pull request pinned that rejection in a test.

## Regression results it recorded

These figures are from the pull request description. They were not run again
for this record.

- Build, `tsc --noEmit` and lint: clean, with 0 lint errors and 76 warnings
  that are also on `main`.
- Full Jest at `22362a4c2`: 29,004 passed, 461 skipped and 38 failed of
  29,503. The same 38 fail on `main`, in five suites outside Gaming.
- All 271 Gaming suites: 10,365 passed, 196 skipped, 0 failed.
- PostgreSQL 18.6 Gaming suites: 193 of 193. `gaming-authority-http`: 2 of 2.
- Frozen behavioral corpora v1 to v6: supported answers delivered 52 of 52 and
  unsupported answers accepted 0 of 46, on both the head and `main`.
- Its new end-to-end scenarios: supported answers delivered 8 of 8 against
  0 of 8 on `main`; unsupported or integrity cases delivered 0 of 10 on both.
- No paid provider call was made. The proposed one-workflow live check, with a
  cap of USD 0.75, was never run.

One replay was made for this record on 21 December 2026. The pull request's
end-to-end suite, `tests/gaming-live-evidence-coverage.integration.test.ts`,
run unchanged against `main` at `10f9aa677`, fails 14 of its 18 scenarios and
passes 4. For the exact failed question, `main` admits the official page as
one 1,974-character record that holds every part of the answer, selects no
evidence from it and returns `QUESTION_COVERAGE_INSUFFICIENT` for all three
parts.

## Limitations it recorded

- A follow-up made only of filler words, such as "what can I get for
  completing it?", is dropped.
- A heading and a list item look the same after extraction.
- A list that ends a page is withheld, and so is a list longer than eight
  items.
- A record under a release heading is withheld when the question names no
  release.
- "Classic" in a page title still gives `GAME_MISMATCH`.
- Two sources that give different reward lists are not detected as a conflict.
- Every page in its suites is synthetic. No live behavior was measured.

## What the successor keeps

- The exact failed question with its semantic-assistance payload, the
  synthetic SWTOR pages and the signed MCP test harness. They are the
  `swtor-regression` group of the semantic invariance corpus,
  `tests/testUtils/semanticCorpus/swtorRegression.ts`.
- Every scenario that pins a safety property: another game is rejected, a
  page without game identity is unverified and not a mismatch, an unsupported
  claim is never printed, a fabricated evidence identifier stops the answer,
  contradictory sources stop the answer, a missing part withholds the answer,
  the recovery budget is respected, and version and limit qualifications stay
  with the facts they bound.
- The root-cause analysis above.

## What the successor does not carry forward

- The three support readers for start, activities and rewards, their status,
  pointer and hedge word lists, and the closed list of follow-up question
  frames. None of that code is on the successor branch, which starts from
  `main` at the base revision.
- Test expectations that recorded a false rejection as correct behavior. They
  are rewritten in the `swtor-regression` group as cases that must be
  delivered: a question beside a page titled "Classic and Expert"
  (`classic-and-expert-title`; the question is answered from a second page,
  and the page with that title is still rejected, as unverified and no longer
  as another game), a reward list that was withheld because it
  could not be printed with its limit and a reward that depends on a
  subscription (`reward-list-limit-kept`, `guide-reward-update-limit-kept`),
  and a complete list that ends the page (the `article` layout, whose reward
  list is the last element of the page).
