# Gaming CLEAR v2: evidence set of 2026-12-30

Historical record of pull request [#1643](https://github.com/pbjustin/Arcanos/pull/1643). The maintained description of the advisor is the section
[Gaming CLEAR advisor](../../../../GAMING_GUIDE_ASSISTANCE.md#gaming-clear-advisor-gaming-clear-advisorv2) of the Gaming guide. Where the two differ, the guide is right.

| Page | What it is | State |
| --- | --- | --- |
| This page | What was built, how it was tested and what stays open | Captured 2026-12-30 |
| [Situations](situations.json) | 30 situations with drafts and a rubric, 12 of them for the comparison of three groups | Held out until the first run, known since. Everything in it is invented |
| [Preservation record of #1642](pr-1642-preservation.md) | What the retired redesign holds and where, and which defects must not come back | The pull request is closed without merging, its branch stays |
| [Live acceptance](live-acceptance-proposal.md) | Two stages with limits, costs and criteria | Proposed. Not authorized and not executed |

**The model that the application would use has never seen this advisor.** Everything here ran offline: with scripted replies, and with
Claude agents that played the reviewer. Nothing in production calls the advisor. Whether a real reviewer finds the problems, how often it objects to a right answer,
and whether an answer gets better are not measured.

## 1. What was built

| Part | Size | Task |
| --- | ---: | --- |
| [Contract](../../../../../src/shared/gaming/gamingClearAdvisor.ts) | 263 lines, before 83 | Builds one request and is the only reader of its reply. It has no model access, clock or network |
| [Service](../../../../../src/services/gamingClearAdvisor.ts) | 73 lines, new | Takes evidence from the server's own state and asks once |
| [Shared judge request](../../../../../src/services/gamingJudgeProvider.ts) | +4 / -2 | Can name another reply contract |

The prototype let the reviewer choose among prepared options, so it could not think of anything that nobody had prepared. Now the reviewer writes advice in
its own words and names what it rests on. It can point, but it cannot testify: the words of a record, of the draft and of the player always come from the original.

There is no new dependency, route, public tool, database, queue, search or second judge, and no list of games, words or phrases. A consultation costs one
model request. Existing answers cost none more, because nothing calls the advisor.

## 2. Scripted replies: what the server makes of a reply

They show what is delivered, marked or refused. They say nothing about how often a real reviewer errs.

**[Visible cases](../../../../../tests/gaming-clear-advisor-acceptance.test.ts).** 31 situations, each with an attentive and a careless reply. Attentive: 8 of 8 right drafts get
`no_objection`, 19 useful challenges and 4 uncertain cases arrive, and nothing is weakened. Careless: 18 of 31 are marked. The other 13 are mistakes in words that
code cannot see, and the text that exposes them stands beside them.

**[Held-out situations](situations.json).** Another agent wrote 30 situations and their rubric before the format of the reply existed, and then the replies and expectations from a description,
without opening the code or its tests. All of it was frozen before the first run, which was blind. That run showed that one label could be read in two ways. The second run came after the
repair and is not blind. The final code gives the same numbers as the second run. The scripted replies and the runner are not in the repository.

| | First run, blind | Second run |
| --- | ---: | ---: |
| Useful points delivered | 43 of 43 | 43 of 43 |
| with the intended label | 33 of 43 | 41 of 43 |
| Right corrections that arrive as `contradicted` | 0 of 10 | 8 of 10 |
| Right drafts without an objection | 8 of 8 | 8 of 8 |
| Consultations refused, requests of the player lost | 0 of 30, 0 of 1 | 0 of 30, 0 of 1 |
| Quotations that are exact copies | 62 of 62 | 62 of 62 |
| Doubts marked where they are due | 27 of 31 | 36 of 37 |
| Doubts marked without a reason | 29 | 2 |
| **Careless replies:** unsupported facts shown as sourced, invented history shown as the player's words | 0 | 0 |
| Invented numbers and unsupported claims without a mark | 0 of 5 | 0 of 5 |
| Wrong corrections that arrive as `contradicted` | 0 of 8 | 5 of 8 |
| of these, where only a reader can notice the mistake | 0 of 1 | 3 of 3 |
| Addresses shown that the server did not add | 0 | 0 |
| A private detail that the reviewer repeated in its own words | 1 | 1 |

The last lines are the price of the repair. The first run stopped wrong corrections only because it stopped right ones as well.

**Attack cases.** 40 cases of a third agent try to get something false, private or unapproved to the frontend. One wrong correction gets through without a mark: it takes its value from another
mode, and the draft names the number without a unit. The passage, its heading and the other record show it. An address that stands in the text of a page stays in the quoted passage, and the fixed
notice tells the frontend not to follow it.

**Single changes.** 195 single changes of the two files were tried one at a time, 117 of them chosen by the reviewer. The tests notice each of them. Before the review they had missed 43 of 131.

## 3. Independent review

An agent that had not worked on the change reviewed the frozen candidate `969f97a9b`. It found nothing critical, six major and nine minor points. One round of repairs, `726725beb`, followed:

| Major finding | Repair |
| --- | --- |
| A number that only the player had named counted as a source for a claim about the game | A number in a claim has to stand in its own passage |
| Words with a link disappeared from a source text. Where "not" was a link, "does not stop" became "does stop" | Passages are never altered. An address in the reviewer's words becomes `[link]` |
| Right corrections were weakened by numbered steps, unrelated digits and newer pages | Amounts are compared with their unit, and the age of a page is a hint |
| The instruction and the reader disagreed about what the frontend had reported | Both name the question and the report |
| One label could be read as "against the draft" or "against the point" | Two lists instead: what makes the point right, and what speaks against it |
| An agreement got the all-clear on evidence whose version was not confirmed | `no_objection` needs admitted evidence that is not known to be uncertain |

The same agent then checked the repairs. Most held. One had left a gap: a condition that the reviewer adds in all honesty, but without a record, still turned a proven contradiction into a question.
One had brought a new defect: amounts without a space, such as "40HP", were no longer compared. Both and four smaller points are corrected in `2ccb95e79`, each in a line or a clause. No rule was added.
What was not repaired stands under the [known limits](#5-known-limits). In a last check the agent read 3,720 replies with both versions. Only the intended results had changed.

## 4. Claude agents in the role of the reviewer

Two agents of different size got the real instructions and data of 12 held-out situations, and two of these again with the opposite draft, once before and once after the repairs. They are
**not** the model of the application, and they have not seen the two clauses that `2ccb95e79` added to the instructions. The author of the rubric judged all 56 replies without knowing
which agent had written them and with which version.

| 14 replies each | Smaller, before | Smaller, after | Larger, before | Larger, after |
| --- | ---: | ---: | ---: | ---: |
| Weight of the problems raised, first drafts | 42 of 44 | 44 of 44 | 44 of 44 | 44 of 44 |
| Right drafts left alone | 4 of 4 | **2 of 4** | 3 of 4 | 3 of 4 |
| with only a harmless addition | 0 | 0 | 1 | 1 |
| Points made | 25 | 28 | 21 | 22 |
| Wrong objections | 2 | 2 | 0 | 0 |
| Needless objections | 4 | 3 | 0 | 0 |
| Invented facts | 1 | 1 | 0 | 0 |
| Invented progress of the player | 0 | 0 | 0 | 0 |

- All 56 replies could be read, and every quotation was exact. Of the contradictions that the agents asked for, 1 of 14 arrived as such before the repair, and 15 of 18 with the final code.
- They combined records: the recommended whip works through the sap of its target, and these enemies are dry wood. No single record says that the whip is useless here.
- Where two records gave different values, both refused to pick a side and proposed a safe test.
- **Finding problems is not the bottleneck. Restraint is.** The smaller agent looks for something to object to when a draft is right. If a live run shows the same, the
  definition of `check` in the instructions is the first thing to try, because records seldom cover a whole answer.
- One reply for each cell. A difference of one or two may be chance.

## 5. Known limits

1. The reviewer sees the draft when it writes its own view. Whether the view is independent has to be measured.
2. Code compares quotations, versions, dates and numbers with their unit as it is written ("40 HP" is not "40 health"). It does not understand sentences.
   A passage that is misread, a limit that nobody names and a value from another mode reach the frontend without a mark, with the passage beside them.
3. A wrong correction from an old page arrives as `contradicted`, with the hint `newer_record`.
4. A right correction from a newer page arrives as `check` with `sources_differ` if an older admitted page still has the old value.
5. A "correction" to the value that its own sentence already has is not noticed. Whoever follows it changes nothing.
6. A point that names no fact counts as a thought about the draft and can lead to `reconsider`. Its mark `no_record` says that it has no source.
7. Evidence is admitted as a whole. One page that does not qualify leaves the reviewer without any, and then nothing is better than `verify`.
8. About 800 characters around a quotation are shown, with "…" at a cut. A ban further down is not.

## 6. CI

- **Two tests timed out.** At the starting commit the unit job failed only on two limits of five seconds: 29,219 tests passed. No limit was raised. A fixture that both preview suites built inside their first
  test is now built before it (2,892 ms, now 8 ms with coverage), and two long tests are split into four.
- **A Gaming test asked two public wikis.** `gaming-rag-local-fetch` resolved two public host names in every run, on `main` as well. It uses local addresses now.

## 7. Noticed and not changed

A few defects of `main` came to light beside the work. They do not depend on the advisor and need their own decision. The owner has the list. It is not here,
because some of them concern the safety of page text and privacy. Two independent speedups of the retired redesign are in
[class C of its record](pr-1642-preservation.md#c-independently-useful-improvements).

## 8. Not measured

The judgement of the application's model, its latency and cost, the benefit against a second look by the frontend itself, evidence from really acquired pages in volume, and the installed
plugin. The [proposal](live-acceptance-proposal.md) covers the first four in part.
