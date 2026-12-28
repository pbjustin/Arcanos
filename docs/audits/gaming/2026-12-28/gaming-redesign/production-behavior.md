# Production behavior of ARCANOS Gaming and Core, 2026-11-28 to 2026-12-28

Source: existing production logs, HTTP logs and DNS logs, read only. No request was sent to production.
Labels: **OBSERVED** is in the logs. **INFERRED** combines logs with deployed code. **UNKNOWN** or **NOT OBSERVABLE** means the logs cannot settle it.
Workflows have pseudonyms, and requests are described by shape only. No identifier, address, question or answer text from production is reproduced here.

## 1. Conclusions

1. **No Gaming answer was ever rejected by the claim or citation checks.** Production generated 4 Gaming answers in 30 days and delivered all 4. Rejection events existed in all six deployed versions, so their zero count is meaningful. (OBSERVED)
2. **Gaming fails before the answer is written.** All 7 undelivered workflows stopped before any answer model ran: 5 at evidence coverage, 2 at source eligibility. (OBSERVED)
3. **No evidence-based answer has been generated since 2026-12-13.** The 5 research workflows from 12-14 to 12-21 all stopped earlier. The validator deployed on 12-21 has judged no production answer. (OBSERVED)
4. **Production logs therefore cannot show whether the claim validator is too strict or too loose.** That needs the local corpus.
5. **At least one eligibility rejection was wrong by the system's own later rules.** Two documents rejected as "game identity unverified" on 12-16 were accepted on 12-18, with the same document hash and the same requested game. (OBSERVED)
6. **Both named Core jobs ran the full Trinity and CLEAR pipeline without retrieval.** The second one's 1,825-character model answer reached the client as at most 566 characters. (Size OBSERVED; mechanism INFERRED, section 5)

The sample is small and looks like owner acceptance testing: all 11 workflows fall in six sessions, each 10 to 40 minutes after a deployment. (Timing OBSERVED, purpose INFERRED)

## 2. Deployed baseline and telemetry

| Web service live from (UTC) | Commit | Gaming workflows |
| --- | --- | --- |
| 12-13 02:58 | `796086997` | G01 |
| 12-13 19:29 | `bbfe586b7` | G02 to G06 |
| 12-14 21:22 | `f81fd1327` | G07 |
| 12-16 04:20 | `32a6c8307` | G08, one unlogged attempt |
| 12-18 02:25 | `de37526a4` | G09, G10 |
| 12-21 16:04 (active) | `10f9aa677` | G11 |

The worker received the same commits 4 to 13 minutes before the web service. Both Core jobs ran on `10f9aa677`.

Retention: logs, HTTP logs and spans 30 days; DNS and network flows 7 days. No service exported any trace span.

Events in the window (web unless noted):

| Group | Events (count) |
| --- | --- |
| Workflow | `gaming.mcp.execution_budget` 32, `gaming.hybrid.handoff` 24, `gaming.hybrid.validation_outcome` 24, `gaming.hybrid.validation_failure` 0 |
| Sources | `gaming.source.evaluation` 32, `gaming.hybrid.candidates_evaluated` 13, `gaming.clear.source.not_run` 19, `gaming.clear.source.completed` 13, `gaming.currentness.candidate_evaluated` 4, `gaming.stored_retrieval.completed` 8 |
| Evidence | `gaming.clear.evidence.completed` 10, `gaming.claim.corroboration` 1, `gaming.grounding.success` 1, `gaming.grounding.insufficient` 3 |
| Generation | `gaming.request.start`, `gaming.provider.start`, `gaming.provider.end`, `gaming.request.end` 4 each |
| Never emitted | `gaming.answer.integrity_rejected`, `gaming.answer.integrity_retained`, `gaming.answer.recovery`, `gaming.provider.integrity_failed`, `gaming.provider.incomplete`, `gaming.provider.timeout`, `gaming.fallback.used`, `gaming.evidence_judge.completed`, `gaming.clear.answer.*`, `gaming.discovery.*`, `gaming.routing.clarification` |
| Trinity on web | `trinity.entry` 4, `trinity.exit` 4, `trinity.reasoning.usage` 1, no CLEAR audit |
| Core on worker | jobs claimed 24, completed 21, failed 3 (2 refused as control-plane requests, 1 final answer cut at its token limit); `trinity.reasoning.usage` 20, CLEAR audits 20, escalations 1, reflection timeouts 2 |

`gaming.answer.integrity_retained` exists only from `de37526a4` and `gaming.evidence_judge.completed` only from `10f9aa677`. The three `gaming.grounding.insufficient` events belong to the conversational route, which uses no sources, and are not failures. Gaming skips the model-based CLEAR audit by design and runs a deterministic evidence check instead.

All 24 provider-capable calls ended with a logged outcome, so none disappeared silently after admission.

## 3. Gaming workflows

| ID | Date (UTC) | Request shape | Route | Outcome | Earliest failure boundary |
| --- | --- | --- | --- | --- | --- |
| G01 | 12-13 03:38 | action RPG, explanation | grounded | **Delivered**, 1 citation, 105 characters | none |
| G02 | 12-13 19:59 | open-world action, next step | conversational | **Delivered** | none |
| G03 | 12-13 20:02 | action RPG, explanation | conversational | **Delivered** | none |
| G04 | 12-13 20:02 | action RPG, patch change | grounded | Withheld | Evidence coverage: selected but not covering |
| G05 | 12-13 20:03 | action RPG, build | conversational | **Delivered** | none |
| G06 | 12-13 20:03 | explanation from a player-supplied guide | grounded | Left open | Evidence coverage: selected but not covering |
| G07 | 12-14 21:32 | game not logged, walkthrough | grounded | Withheld | Evidence coverage: eligible but not selected |
| G08 | 12-16 04:52 | MMORPG, current build, supplied guide | grounded | Left open | Source eligibility: acquired but ineligible |
| G09 | 12-18 02:41 | MMORPG, current build | grounded | Withheld | Evidence coverage: eligible but not selected |
| G10 | 12-18 02:44 | game not logged, current build, supplied guide | grounded | Left open | Source eligibility: acquired but ineligible |
| G11 | 12-21 16:31 | MMORPG (INFERRED), walkthrough | grounded | Withheld | Evidence coverage: eligible but not selected |

"Left open" means the backend granted another search and no further request for that workflow arrived. No partial answer and no clarification question was observed.

### Proof per boundary

- **Eligible but not selected (G07, G09, G11).** `gaming.hybrid.candidates_evaluated` reports accepted sources and a non-empty passage pool, then `NO_COVERAGE_SET` with 0 passages selected. The pools held 3, then 9 and 20, then 13 and 5 passages. Code: `src/services/gamingHybridCandidates.ts:695`, `src/shared/gaming/gamingStoredEvidenceCore.ts:491`, `src/shared/gaming/gamingClearEvidence.ts:270`. The selector keeps partial matches. An empty result therefore means that no passage passed the relevance floor and met a stated requirement, or that a gate refused the whole pool. The log does not say which.
- **Selected but not covering (G04, G06).** One passage was selected and `coverageSatisfied` was false. G04's passage came from an official patch article.
- **Acquired but ineligible (G08, G10).** The pages were fetched and extracted, then rejected as `GAME_IDENTITY_UNVERIFIED` by the rule `independent_anchor_required` (`src/shared/gaming/gamingClearSource.ts:859`).
- **Supported but rejected:** not established for any workflow. The logs do not contain page text, so they cannot show whether a page held the answer.

### Two comparisons worth attention

- **G08 and G09, same documents.** The hash covers URL, text, metadata and extraction (`src/services/gamingSourceIngestion.ts:863`). The change between the two runs was release #1628, which extended the game registry and the identity rules. After acceptance, neither document produced a covering passage in G09.
- **G01 and G06, same document and same passage size.** G01's request counted as covered and G06's did not. The deployed coverage code was identical, so the request text or its hints made the difference. Whether the two questions asked the same thing is UNKNOWN.

### Candidate pages, all 32

| Result | Count |
| --- | --- |
| Not acquired: 5-second deadline | 4 |
| Not acquired: HTTP 403 | 3 |
| Rejected: game identity unverified | 7 (2 official) |
| Rejected: game mismatch | 5 |
| Rejected: not relevant to the question | 1 |
| Accepted, no passage selected | 9 |
| Accepted and selected | 3 |

Stored knowledge returned 0 candidates in all 8 research workflows. No ingestion job ran in the window. Every candidate page was evaluated in a follow-up call, so the client supplied them all. (INFERRED, section 6)

## 4. Metrics

| Metric | Value | Sample |
| --- | --- | --- |
| Distinct Gaming workflows | 11 | 24 provider-capable calls |
| Delivered | 4 (1 grounded, 3 conversational) | 11 |
| Withheld | 4 | 11 |
| Left open by the client | 3 | 11 |
| Partial answers, clarifications | 0, 0 | 11 |
| Grounded and conversational routes | 8 and 3 | 11 |
| Backend discovery attempts | NOT OBSERVABLE; none in G11 by DNS | 8 |
| Coverage failures | 5 | 8 grounded |
| Citation, unsupported-claim and invalid-answer failures | 0 | 4 generated answers |
| Provider failures during a workflow | 0; 13 web startup probes timed out outside any workflow | 4 generations |
| Escalations | 0 Gaming, 1 Core | 4 and 21 completed |
| Tool call latency | median 3.1 s, p95 8.7 s, max 11.7 s | 24 |
| Workflow duration, including client search time | median 24.0 s, p95 and max 50.1 s | 11 |
| Generation time | 7.3 s grounded; 2.3 to 3.9 s conversational | 4 |
| Recorded Gaming tokens | 13,685 | 4 answers |
| Recorded Gaming cost | $0.0092, one reasoning stage only; other stages NOT OBSERVABLE | 1 stage |

p95 uses the nearest-rank method. With 11 and 24 values it is close to the maximum.

Models: grounded answers used GPT-6 Luna for intake, GPT-6.2 Sol (low effort) for reasoning and GPT-6.1 Sol for the final answer. Conversational answers used GPT-6.1 Sol alone.

## 5. The two named Core jobs

| | First job (initial review) | Second job (follow-up) |
| --- | --- | --- |
| Ran (UTC) | 12-28 04:58:20 to 04:58:46 | 12-28 05:31:59 to 05:33:14 |
| Request classified as | task execution, complex | **prompt generation**, complex, raised to critical |
| GPT-6.2 Sol reasoning | CONFIRMED, medium, 12.3 s | CONFIRMED, medium 13.3 s, then high 39.6 s |
| GPT-6.1 Sol final | CONFIRMED, 6.7 s | CONFIRMED, 11.1 s |
| Trinity stages | CONFIRMED: validation, intake, reasoning, CLEAR, final | CONFIRMED: the same, twice, plus reflection |
| CLEAR score | Ran; score NOT OBSERVABLE, no low-score event | 3 against a threshold of 3.4, then 4 |
| Escalation | none | one |
| Reflection | not run | timed out after 3 s, output discarded |
| Retrieval or live research | none | none |
| Provider calls | 5 | 9 |
| Queue, execution, total | 8.2 s, 25.7 s, 33.9 s | 3.6 s, 74.8 s, 78.4 s |
| Recorded tokens | 7,926, without the CLEAR call | 17,330, without two CLEAR calls and reflection |
| Recorded cost | $0.0160, reasoning only | $0.0565, reasoning only |
| Model answer, then delivered | 1,540, then at most 1,391 characters | 1,825, then at most 566 characters |

The earlier claims about both jobs are confirmed. "No retrieval" has two independent supports: no such event carries either job's identifiers, and during both jobs the worker resolved only the model provider's host name.

**Shortened answers.** A completed result contains the answer twice, so the response size caps its length. The envelope code reproduces the observed 258-byte pending response exactly. Web logs carry no job ID, so each result response is linked to its job **by time only**.

- 9 of 21 completed Core jobs were delivered at about 83 to 94 words, although the model wrote 122 to 706.
- This fits the 90-word limit applied when a request contains a word such as "brief", "concise" or "minimal" (`src/core/logic/trinityHonesty.ts:2085`, `:2750`, `:2757`). The limiter keeps limitation sentences first and drops others that do not fit. (INFERRED)
- A synthetic local probe confirmed the code path: 432 words in, 90 out, 5 of 24 sentences kept, no claim blocked. "Brief" also produced the prompt-generation classification seen in the second job. The actual wording of that request is NOT OBSERVABLE.
- The second job also outlasted the client's three 20-second polls, so its result was read about three minutes after completion.

## 6. What the logs cannot show

1. **Which requirement was not covered.** The client receives `missingCoverage`; the log does not. `NO_COVERAGE_SET` also merges "no passage qualifies", "conflicting passages", "required source missing" and "passage does not fit the budget".
2. **Passing checks.** Only answer rejections are logged. A pass can only be inferred from delivery.
3. **Backend discovery.** The v2 search path logs nothing on success or failure (`src/services/gamingHybridKnowledge.ts:1243`). For G01 to G10 its absence is INFERRED from first responses of 44 to 475 ms.
4. **Invalid tool input.** It is rejected before any event (`src/routes/chatgptGamingMcp.ts:110`). One such call on 12-16 at 04:49 is INFERRED from its 108-byte response, which matches `GAMING_INPUT_INVALID` exactly.
5. **Tool names, game and question scope.** The tool is inferred from the time budget. The game appears only once generation starts.
6. **Workflow identity in generation events.** Pipeline events carry no request or workflow ID. G01's evidence event is linked by a shared evidence hash; its other generation events, and all of G02, G03 and G05, are linked **by time only**.
7. **Edits to Core answers.** Removed or rewritten claims are recorded only in a file on the container's own disk (`src/services/auditSafe.ts:132`).
8. **Token counts and cost.** Job token totals are redacted, and cost is estimated for the reasoning stage only.
9. **Factual correctness** of any delivered answer, including the three uncited conversational ones.

## 7. Regression scenarios to reproduce locally

| # | Synthetic scenario | Boundary | Provenance |
| --- | --- | --- | --- |
| 1 | Walkthrough question; two accepted guide pages with intact list records; no passage meets a requirement | Evidence coverage | OBSERVED_PRODUCTION (G07, G11) |
| 2 | Current-build question; an official patch article plus two guides, 20 passages, none selected | Evidence coverage | OBSERVED_PRODUCTION (G09) |
| 3 | Patch question; the official article yields one passage that does not cover the request | Evidence coverage | OBSERVED_PRODUCTION (G04) |
| 4 | One page and one passage; two wordings of a question, one covered and one not | Evidence coverage | INFERRED (G01, G06) |
| 5 | Player supplies a guide; it is fetched, but its title and body do not name the game independently | Source eligibility | OBSERVED_PRODUCTION (G08, G10) |
| 6 | Official publisher page rejected because its identity is unverified | Source eligibility | OBSERVED_PRODUCTION (G04, G08) |
| 7 | A page is rejected as another game because of its title, identically in two releases | Source eligibility | OBSERVED_PRODUCTION (G09, G11); same page INFERRED |
| 8 | One of several pages hits the 5-second deadline or returns 403; the rest must still be judged | Source acquisition | OBSERVED_PRODUCTION (6 workflows) |
| 9 | Build review containing "brief": answer cut to 90 words, corrections dropped | Final presentation | INFERRED (second Core job) |
| 10 | Build request with "create" and "elite spec": classified as prompt generation | Request interpretation | UNVERIFIED in production; reproduced locally |
| 11 | Tool call with arguments outside the input contract: an error the client can act on, plus a log event | Request interpretation | INFERRED (12-16) |
| 12 | Conversational answer with factual claims and no citation: nothing records whether they were checked | Claim support | OBSERVED_PRODUCTION (G02, G03, G05); correctness UNKNOWN |
