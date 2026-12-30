# ARCANOS Gaming redesign, 2026-12-28

This page holds the findings of Phase 0, before any change. What was built and measured afterwards stands in the records of the later phases.

Read at `main` `bdf0fda717b10cf7f3965947bfa61cc0e7c597d9`. Its `src/` and `packages/` equal the running production revision `10f9aa677`.

| Document | Holds | Evidence |
| --- | --- | --- |
| [Production behavior](production-behavior.md) | 30 days of existing logs, sanitized | `OBSERVED_PRODUCTION`, `INFERRED` |
| [Baseline](baseline.md) | Provider-free results on `main` | `HISTORICAL_RECORDED_FIXTURE`, `SYNTHETIC_REPRODUCTION` |
| This page | Conclusions, architecture and causes in code | Code, and `SYNTHETIC_REPRODUCTION` where a probe is named |
| [Phase 2](phase-2.md) | Claim-level validation and partial delivery: results, reviews, limits | `HISTORICAL_RECORDED_FIXTURE`, `SYNTHETIC_REPRODUCTION` |
| [Phases 3 and 4](phase-3-4.md) | Search through Tavily, and the isolated review of a draft | `SYNTHETIC_REPRODUCTION` |
| [Phase 5](phase-5.md) | Five approaches on the same questions, and the recommended one | `SYNTHETIC_REPRODUCTION` |
| [Remediation](remediation.md) | Seven findings of an independent review, what holds now, the corrected measurements and what stays open | `SYNTHETIC_REPRODUCTION` |
| [Final remediation](final-remediation.md) | Six findings of a second review at `ff8f7fbe8`, the measurements and what stays open | `SYNTHETIC_REPRODUCTION` |
| [Live acceptance](live-acceptance-plan.md) | Plan, limits and criteria. Not executed | none |

The records of Phases 2 to 5 describe the state before that review. Where records disagree, the later one is right.

Production observations and local results are never added together. No provider, search provider, database or production endpoint was used.

## 1. Conclusions

1. **Players mostly get nothing, not something wrong.** 7 of 11 production workflows ended without an answer, all before any answer model ran: 5 because no accepted passage counted as covering the question, 2 because the page's game was not recognised. No generated answer was rejected.
2. **The coverage gate compares words.** It cannot tell a page that lacks the answer from a page that words it differently. In a local sample it passed 11 of 16 questions the page did not answer and 31 of 83 that it did.
3. **Behind the gate the text is cut.** Sentences that share no word with the question are removed, then at most 900 characters of each record are kept. Neither step leaves a mark.
4. **Opening the gate alone would raise wrong answers.** Delivery drops steps, limits, headings and the other side of a disagreement, and still reports a complete answer.
5. **Grounded answers cannot advise.** No grounded contract carries a recommendation, a trade-off or a correction. The conversational route carries all of them, and nothing marks them as unchecked.
6. **Independent discovery already exists** behind two flags that are off by default. Its only provider is Brave.

## 2. Earliest confirmed failure boundary

| Category | Production workflows (11) | Reproduced locally |
| --- | --- | --- |
| 1 Request interpretation | 0. One logged 503 without a workflow is probably a refused input (`INFERRED`) | A plan inside the question causes a needless clarification |
| 2 Routing | 0 | none |
| 3 Clarification | 0 | 1 needless, 1 missed in `gaming-v7` |
| 4 Source discovery | NOT OBSERVABLE, the hybrid search logs no event | none |
| 5 Source acquisition | 0 as the earliest boundary. 7 of 32 pages were not acquired | One of three pages served |
| 6 Source eligibility | 2 | Title and first sentence read as one, titles that end in "compared" |
| 7 Evidence selection | 3 of the 5 coverage failures: accepted pages, no passage selected | `NO_COVERAGE_SET`, 15 cases |
| 8 Evidence coverage | 2 of the 5: one passage selected, not covering | 9 cases |
| 9 Reasoning | 0 | none |
| 10 Claim generation | 0 | 1 |
| 11 Citation association | 0 | none on `main` |
| 12 Claim support | 0 known. Three conversational answers were never checked | Wrong facts delivered, section 4 |
| 13 Honesty validation | 0 | Correct corrections deleted, verified effects refused |
| 14 Final presentation | 0 in Gaming. One of the two Core jobs lost its corrections to a 90-word cut (`INFERRED`) | Steps and limits left out |
| 15 Timeout or infrastructure | 0 | none |
| 16 Insufficient telemetry | Which page text was rejected, and whether a refused answer was right | |

Whether the seven refused answers would have been right is **not established**: the logs hold no page text. They are failures to answer, not proven false rejections.

## 3. How an answer is made today

1. The signed MCP tool calls `gamingHybridWorkflow.query` or `.candidates` (`src/services/gamingHybridKnowledge.ts`).
2. A question goes to the conversational lane or to research. Research needs an evidence request, a guide link, required freshness or a request for sources.
3. The client, or Brave if it is enabled, supplies up to three pages in each of two rounds. Each page passes acquisition, identity, applicability, authority and relevance (`gamingHybridCandidates.ts`).
4. Records of accepted pages are projected, scoped and ranked. The smallest set that covers the question wins (`gamingStoredEvidenceCore.ts`).
5. CLEAR evidence assessment, freshness and conflict checks decide whether an answer may be generated.
6. Trinity runs intake, reasoning and final. The final stage must fill one of the contracts below.
7. Integrity, authority, membership and citation checks run again before delivery.

| Final contract | Used for | Who writes the facts |
| --- | --- | --- |
| Closed passage selection | Ordinary guide questions | The server prints acquired text |
| Gameplay and patch selection | Named mechanics, missions, patch changes | The server prints acquired facts |
| Prose with exact binding | `build` and `meta`, and guides without a passage catalog | The model. Only the source's own sentences survive |
| Conversation | Questions without a need for evidence | The model, unchecked |

## 4. Causes, by origin

**Retrieval and evidence projection**

- Every comma and "and" makes a part, and each part must find its words in one passage (`gamingRetrievalPolicy.ts:2803`, `:3070`). Statements about the player become parts too.
- A sentence stays only if it shares a word with the question (`gamingRetrievalPolicy.ts:1229`). In probes 204 of 240 steps, warnings and conditions were lost.
- Each record is cut to one excerpt (`gamingStoredEvidenceCore.ts`, default 900 characters).
- When two accepted pages disagree, the shorter one wins and the other disappears (`gamingStoredEvidenceCore.ts:632`), 16 of 16 in probes. The conflict check knows counts, prices, recipes and direct commands only.
- A page heading that ends in the game's name is read as one sentence with the paragraph after it, and the page is refused as an unknown game (`gamingClearSource.ts`).

**Generation contract**

- `build` and `meta` accept no rewording, 0 of 25 in probes, and no recommendation.
- In `build` and `meta`, a question about one named thing delivers any further invented sentence, 72 of 72 in probes. The exact check runs only for guides (`gamingHybridKnowledge.ts:1116`).

**Validation**

- A correction in the next sentence is not seen as belonging to the fact: "costs 100%. The July update lowered this to 50%." delivers 100% (`gamingRetrievalPolicy.ts:2186`), 56 of 56 in probes.
- Passages are printed in the model's order, and a part of a list counts as the whole (`gamingAnswerIntegrity.ts:2014`, `:2026`).

**Presentation**

- Headings such as "Bedrock Edition" or the name of a skill are not printed with their text, so a value can lose its owner.
- The honesty filter was written for claims about the service. It deletes game sentences with words such as "update" or "saved" and keeps the old value (`trinityHonesty.ts:1822`, `:40`).

**Contract complexity.** Five contracts for grounded answers differ in what they check. Three of the problems above exist only in some of them.

**Coordination between client and backend.** The backend asks for more pages without saying what is missing when it cannot name a gap. A refusal names parts such as "earn them".

## 5. What pull requests 1627 to 1635 teach

- [#1635](https://github.com/pbjustin/Arcanos/pull/1635) tried to have a second model judge every claim. In its two paid runs one careful review still upheld 16 of 70 and 19 of 69 unsupported statements, and its size made it unreviewable. It was closed. Its cases are useful and are replayed in the baseline. Its judge is not reused.
- The rules added since #1627 each closed a real gap for one question form. Together they made the gate narrower with each step.
- The closed selection, where the model chooses and the server prints, is the part that held in every probe: no invented sentence passed it.

## 6. Consequences for the design

1. Keep the closed selection and extend it. Do not add another judge.
2. Let word comparison rank evidence and trigger a search. Do not let it decide that a page lacks the answer.
3. Repair what is printed before, or together with, delivering more.
4. A gap is named, never filled from general knowledge.
5. Measure supported and unsupported content together, on cases the change was not tuned on.
