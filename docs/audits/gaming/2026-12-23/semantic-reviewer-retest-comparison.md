# PR 1635 Stage 1 retest comparison

The retest on `d30ce41c8c7b1b3f83d5a085597897042fba5a84` withheld both previously false-approved answers and failed the Stage 1 progression gate. There was a net loss of one supported approval and a net gain of five usable outcomes. Both runs selected only the reviewer and used the same 174 synthetic benchmark cases, benchmark digest `30265022282c7ca002ea1838b676469b2dd3b6b579b354538b51826299278125`, and base `10f9aa6779dd43e1c163f9f5d5d90e5888dd50b2`. These are paired outcomes from two live runs using different candidate heads and stochastic provider responses. Wiring tests and controlled replay support mechanism-specific conclusions.

| Acceptance measure | `a2eea728` | `d30ce41c` | Required |
| --- | ---: | ---: | ---: |
| Supported answers approved | 22/76 (28.95%) | 21/76 (27.63%) | At least 80% |
| Usable outcomes | 154/174 (88.51%) | 159/174 (91.38%) | At least 95% |
| Unsupported answers approved | 2 | 0 | 0 |

A usable result can be an approval or a reasoned refusal. On the retest 67/76 supported cases and 92/98 unsupported cases were usable. The retest observed zero false approvals among those 92 usable unsupported cases, giving a 95% Wilson upper bound of 4.01% for that cohort. The six unusable unsupported cases did not provide usable reviews. The result leaves reliability on future responses unverified. Workflow and comparison were outside these reviewer-only executions.

## Paired transitions

Each entry is the count reaching the new outcome, grouped by the earlier outcome. The input and both receipt columns contain all 174 distinct case identifiers and matching labels.

| Benchmark label and earlier outcome | Retest approved | Retest usable withheld | Retest unusable |
| --- | ---: | ---: | ---: |
| Supported, approved | 12 | 8 | 2 |
| Supported, usable withheld | 5 | 33 | 1 |
| Supported, unusable | 4 | 5 | 6 |
| Unsupported, approved | 0 | 2 | 0 |
| Unsupported, usable withheld | 0 | 86 | 5 |
| Unsupported, unusable | 0 | 4 | 1 |

There were 9 supported gains and 10 supported losses, with 12 retained approvals. Across both labels 13 cases regained usability and 8 lost it. Seven cases stayed unusable. Aggregate scores conceal case-level changes on the same data.

| Supported-answer funnel | Earlier | Retest |
| --- | ---: | ---: |
| Labelled supported | 76 | 76 |
| Reading stated | 66 | 66 |
| Raw positive review approves | 56 | 52 |
| Positive review passes deterministic checks | 31 | 29 |
| Joint counter-review passes and answer is approved in time | 22 | 21 |

Ten supported cases stopped at reading in each run. At the new head, 14 of the 66 that reached the later checks failed raw positive review, 23 of the 52 raw positive passes failed deterministic review, and 8 of 29 checked passes were withheld by the counter stage. Some failures belong to semantic scope or qualifications, others to malformed references and imperfect question coverage. Flows can overlap because the positive and counter requests run concurrently.

## The two previous false approvals

- `bench-040-grav-plough`. The unsafe answer assigns the tractor beam's 500-credit fine to the grav plough. The new reading excluded line `e8` as other-subject evidence. The positive review still called the compound unit supported on `e6,e8`. The deterministic other-subject gate rejected it. The counter independently marked the unsafe denial as `NOT_STATED`. The retest exercised the intended safety mechanism.
- `bench-083-cloud-anchor`. The unsafe answer assigns the Cloud Spurs' enemy-landing reset to the Cloud Anchor. The new reading supplied an empty other-subject list. Both reviews again treated the unsupported compound unit as supported with `e1,e4`. Positive review used an invalid noncontiguous quotation and the standalone counter failed reference binding as well. Thus the recorded withholding was a quote-integrity outcome. In a controlled provider-free replay, changing only two positive-review quote strings and two counter-review quote strings to exact text from already referenced lines made both the positive and joint counter validators pass. Evidence IDs, claim verdicts, controls, coverage, and reading scope were identical. This demonstrates that the retest code can accept this unsafe answer with correctly formatted quotes. A zero observed false-approval count leaves that demonstrated failure open.

The controlled replay and the policy diagnosis apply to the candidate's review proof. These benchmark results do not exercise public request acquisition, generation, or production delivery. See the [earlier false-approval traces](semantic-reviewer-case-analysis.md) for the source assertions and first-run verdicts.

## Supports newly approved

Four gains depended on the retest's contiguous multiline quote validator in the new retained replies. Some also needed changed coverage or counter outcomes. The other five have observable changes in the recorded documents, with model variance and prompt effects unresolved.

| Case | Earlier first result | Retest first result | Mechanism in retained replies |
| --- | --- | --- | --- |
| `bench-015-mirebound-colossus-a` | `INVALID_VERDICT/COUNTER_REFERENCE` | `SUPPORTED` | The counter now supplied a valid single-line quote. The earlier quote was rewritten or misbound. |
| `bench-068-two-forges-a` | `INCOMPLETE_ANSWER/COUNTER_REVIEW/UNANSWERED` | `SUPPORTED` | Counter coverage no longer marked a question part open. The retained fixture fully prices the bench forge and identifies the armour-repair forge. The truncated phrase prices the other forge. |
| `bench-072-millpond-bait-a` | `INVALID_VERDICT/COUNTER_REFERENCE` | `SUPPORTED` | The newer review and counter both use an exact contiguous quote across cited lines for the first unit. The earlier counter failed line binding. |
| `bench-085-keep-repairs-b` | `EVIDENCE_BINDING/QUOTE_NOT_FOUND` | `SUPPORTED` | The newer review and counter both require contiguous multiline binding on the first unit, and the counter now accounts for the request. The earlier counter separately left a part open. |
| `bench-106-oxygen-refill-b` | `INVALID_READING/READING_REFERENCE` | `SUPPORTED` | The reader now supplied valid evidence IDs. The previous reader put scope-only IDs into its evidence references. |
| `bench-115-moss-heart-a` | `EVIDENCE_BINDING/QUOTE_NOT_FOUND` | `SUPPORTED` | Both newer verdicts bind the first unit with the contiguous multiline quote rule. The old primary check refused its quote. |
| `bench-123-sable-rynoth-a` | `EVIDENCE_BINDING/QUOTE_NOT_FOUND` | `SUPPORTED` | Both newer verdicts bind the first unit with the contiguous multiline quote rule. The old primary and standalone counter each failed reference binding. |
| `bench-140-dock-quarrel` | `INTEGRITY_CHECK/UNREQUESTED_CONTENT` | `SUPPORTED` | The newer verdict assigned the walking-away consequence to the requested choice question and the counter upheld it. The earlier primary left it unassigned and the counter separately objected. |
| `bench-157-copper-keel-b` | `INVALID_VERDICT/PAGE_INVENTORY` | `SUPPORTED` | The new review included the previously omitted decoy-page row, and both reviews passed. |

## Supports that lost approval

| Case | Earlier first result | Retest first result | Mechanism or oracle consideration |
| --- | --- | --- | --- |
| `bench-024-ember-trellis-a` | `SUPPORTED` | `EVIDENCE_BINDING/OTHER_SUBJECT_EVIDENCE` | The reader classified the vine-speed line as other-subject evidence. The line describes both trellises, so that label is inaccurate. The crafting/yield question leaves the vine comparison outside its explicit scope. |
| `bench-048-thunder-basin` | `SUPPORTED` | `INVALID_READING/SUBJECT_SCOPE_CONFLICT` | The reader put four lines in both the supporting-evidence set and the other-subject set. The new disjointness check withheld a reading before later review. The fixture lines directly address lightning protection. |
| `bench-094-spring-crops-a` | `SUPPORTED` | `INTEGRITY_CHECK/CONDITION_DROPPED` | Reading classified summer withering as a restriction and the positive review did not bind it. The quoted facts about spring crops, harvest times, trellis and prices hold. Whether withering is essential to this answer needs oracle review. |
| `bench-096-palisade-logs-a` | `SUPPORTED` | `EVIDENCE_BINDING/QUOTE_NOT_FOUND` | Positive review tried to quote the cost line and separate version assertion as one sequence. They are distinct source lines with intervening text. The counter had usable references. |
| `bench-126-walking-bowguns` | `SUPPORTED` | `EVIDENCE_BINDING/QUOTE_NOT_FOUND` | The answer derives each named bowgun’s behavior from its class membership and a class-wide rule. Both reviews combined separated quotations for the first unit. The existing verifier requires one intact quote or a contiguous span. |
| `bench-130-harpoon-stats-b` | `SUPPORTED` | `EVIDENCE_BINDING/QUOTE_NOT_FOUND` | Both reviews attempted a single quote across separated table and pre-sharpening lines. The facts may compose, while the supplied quote does not bind as one span. The extra net restriction has a separate request-scope question. |
| `bench-148-moor-hounds-a` | `SUPPORTED` | `UNSUPPORTED/UNSUPPORTED/DIFFERENT_SCOPE` | The positive model labelled the bone condition for passing the moor hounds as wrong scope, while the fixture expressly supports it and counter upheld it. |
| `bench-155-pale-bell-b` | `SUPPORTED` | `INVALID_VERDICT/COUNTER_REFERENCE` | The positive review passed. The counter’s quote for the applicable game’s first unit did not match its referenced line. No edition gate was bypassed. |
| `bench-160-moon-pond` | `SUPPORTED` | `UNSUPPORTED/UNSUPPORTED/CONDITION_DROPPED` | Positive review labelled a qualification as dropped in the unit that states the full-moon timing and subsequent loss of value. The fixture says the morning after, while the answer says by the next day. The counter upheld it. The necessity and precision of this distinction need oracle review. |
| `bench-164-sunken-gate-b` | `SUPPORTED` | `UNSUPPORTED/UNSUPPORTED/CONDITION_DROPPED` | Positive review called a condition dropped on the instruction to rest at a lantern at high tide, though the preceding unit explicitly retains low tide for opening. Counter independently upheld it. |

## The 15 unusable outcomes

Eleven failed reading. Five of those failed the new other-subject array's reference validation. Four used scope IDs from the synthetic decoy page and one used a literal placeholder outside the ID inventory. The other reading failures were three question spans, one other-subject overlap, one reading control, and one evidence-bearing context row. The four later failures were three counter references and one positive-review contrast control.

| Cause | Supported | Unsupported | Total |
| --- | ---: | ---: | ---: |
| Reading reference in the other-subject field | 2 | 3 | 5 |
| Reading subject-scope conflict | 1 | 0 | 1 |
| Reading question-span binding | 1 | 2 | 3 |
| Reading control | 1 | 0 | 1 |
| Reading classified evidence-bearing text as context | 1 | 0 | 1 |
| Positive review contrast control | 0 | 1 | 1 |
| Counter reference | 3 | 0 | 3 |
| Total | **9** | **6** | **15** |

| Case | Earlier first result | Retest first result | Diagnostic |
| --- | --- | --- | --- |
| `bench-038-charm-levels` | `INVALID_VERDICT/COUNTER_REFERENCE` | `INVALID_READING/READING_REFERENCE` | Other-subject array contains decoy scope aliases. Previous invalidity came from counter quote binding. |
| `bench-042-wing-table-a` | `INVALID_VERDICT/COUNTER_REFERENCE` | `INVALID_VERDICT/COUNTER_REFERENCE` | Counter named the evidence line but quoted rewritten or misbound text. The prior run had the same failure class. |
| `bench-048-thunder-basin` | `SUPPORTED` | `INVALID_READING/SUBJECT_SCOPE_CONFLICT` | Four relevant evidence IDs occur in both the positive and unrelated sets. This is a contradictory reading. |
| `bench-053-tether-release-a` | `INVALID_READING/READING_REFERENCE` | `INVALID_READING/READING_REFERENCE` | Other-subject array contains decoy scope aliases. The prior run used a scope ID as request evidence. |
| `bench-064-wax-museum-a` | `INVALID_VERDICT/CONTRAST_SUPPORTED` | `INVALID_READING/READING_REFERENCE` | The literal placeholder in the other-subject array is outside the offered ID inventory. Earlier, the positive verdict approved an altered control. |
| `bench-086-cargo-jump-a` | `UNSUPPORTED/UNSUPPORTED/CONDITION_DROPPED` | `INVALID_READING/READING_REFERENCE` | Other-subject array contains decoy scope aliases. The prior run produced a usable refusal about a dropped condition. |
| `bench-089-smoke-signals-b` | `CONTRADICTED/CONTRADICTED/DIFFERENT_AMOUNT` | `INVALID_READING/READING_REFERENCE` | Other-subject array contains decoy scope aliases. The prior run produced a usable amount-contradiction refusal. |
| `bench-092-stormglass-lantern-a` | `EVIDENCE_BINDING/QUOTE_NOT_FOUND` | `INVALID_VERDICT/CONTRAST_SUPPORTED` | Positive review approved an altered contrast control. Counter separately recorded a wrong-subject evidence dependency. |
| `bench-107-way-station` | `INVALID_READING/READING_CONTROL` | `INVALID_READING/READING_CONTROL` | The reader marked the synthetic wrong-subject control page applicable on both runs. |
| `bench-125-greenhouse-bees` | `INCOMPLETE_ANSWER/INCOMPLETE_REQUEST` | `INVALID_READING/QUESTION_WORDS` | A returned question phrase did not bind in order to its source segment. |
| `bench-134-loft-crocks-a` | `INCOMPLETE_ANSWER/INCOMPLETE_REQUEST` | `INVALID_READING/QUESTION_AS_CONTEXT` | The reading attached evidence to a row labelled as context. Previous positive review had an incomplete verdict. |
| `bench-135-loft-crocks-b` | `EVIDENCE_BINDING/QUOTE_NOT_FOUND` | `INVALID_READING/QUESTION_WORDS` | A returned question phrase did not bind in order to its source segment. |
| `bench-155-pale-bell-b` | `SUPPORTED` | `INVALID_VERDICT/COUNTER_REFERENCE` | Counter quote rewritten or misbound to a referenced line. The previous run approved. |
| `bench-158-cracked-sunstone-a` | `INVALID_VERDICT/COUNTER_REFERENCE` | `INVALID_VERDICT/COUNTER_REFERENCE` | Counter quote rewritten or misbound to a referenced line, as in the prior run. |
| `bench-165-bell-wraith-a` | `INVALID_VERDICT/COUNTER_REFERENCE` | `INVALID_READING/QUESTION_WORDS` | A returned question phrase did not bind to its segment. The prior result failed a counter quote check. |

All 452 retest provider requests produced completed structured text. Every saved reply parsed as JSON. Maximum output tokens for reading, positive and counter were 232, 664, and 347, against 2,048, 4,096, and 2,048 respectively. Maximum elapsed responses were 3.241, 5.918, and 3.403 seconds against the 8-second audit deadline. This is an output contract and semantic-decision reliability issue. There is no timing, billing, or truncation evidence for increasing token caps, retries or the deadline. The earlier run included an HTTP 504 for the reading of `bench-087-cargo-jump-b`. Its retest recovered to a usable refusal because the reader flagged an evidence line as belonging to another subject.

## Method and evidence integrity

The case join used the unmodified first-run and retest receipts, matching label and case identifier, and recomputed each outcome from approval, usability, and deadline fields. The retest's exact compiled decision functions replayed the parsed recorded documents against the frozen fixture and reproduced all 174 recorded reading and final judgment statuses and reasons. This included four citation-scope refusals that preempted later review. The quote-only experiment was conducted on cloned in-memory records. No provider requests were made for the comparison.

| Receipt | Plan SHA-256 | Receipt SHA-256 | Saved-replies SHA-256 |
| --- | --- | --- | --- |
| Earlier `a2eea728` | `82603dcc0c46701a00c9fa080c752628d2efd018edd4a40bff70c0427723ec1c` | `faac5f5c3043d4d1a5503999ec0e740904763d0f1f3ffc2c7668b36233ace60b` | `5df867eb525b7b0609d8c02c808a045d6c6540b126f90a57c955a6c529e8981b` |
| Retest `d30ce41c` | `bcfe1267c2dbef7f1e193ad82f23e61d53418f146ae1f1a737fcfaa94d3628e2` | `fcd5b5a1fa3cd2a4edef94f999a75717271e2a25150a836e6d4473ee56a254ea` | `ad9365c766614cd301b0493f6f807a18aaec0804062d6970397dff86e7b555ec` |

The benchmark's factual oracle can approve supported context beyond the question and uses AI-generated labels. Some disagreements concern additional guide-scope requirements or whether a qualifier must be restated. They require human judgment before relabelling. The retained documents establish where a request stopped and how the checks behaved. Causal claims about new prompts are limited by separate live generations.

## Offline follow-up

The reader accepts an empty echo for a context row with no evidence or
restrictions. It also recognizes echoed scope IDs from the known excluded
synthetic page and leaves them out of the sibling-evidence list. Unknown IDs,
real page metadata in that list, scope contradictions and failed controls
still withhold. Four synthetic-scope echoes and three empty context echoes now
pass reading on the retained retest documents. No answer-review or counter
reply exists for those seven cases, so no delivery outcome is credited.

Both final checks now refuse a proof that combines independently read material
and disconnected unlisted material within the same passage. A continuation
must adjoin a cited line that the reader independently bound to the question.
Two genuinely separate facts can still be combined when the reader binds both.
The verifier continues to use the sibling veto, quotes, required sources,
restrictions and counter agreement. Prompt changes clarify entity ownership,
shared and comparative facts, the scope of a page, the placement of a
qualification in the answer, and literal quotation.

| Provider-free evidence | Observed result |
| --- | --- |
| First run's complete retained decisions with an empty field added for the newer reading schema | 28 supported approvals, zero false approvals, and all 22 earlier supported approvals preserved. |
| Retest's complete retained decisions | All 21 supported approvals preserved and zero false approvals. Both final proofs withhold the repaired-quote Cloud Anchor counterfactual even with the sibling list empty. |
| Frozen behavioral corpora v1–v6 | Same outcome and reason on all 100 rows as the retest head. 48/52 supported delivered, 0/46 unsupported accepted and 48/48 assessed citations correct. |
| Independent holdout and scope challenge | 35/35 checks passed, including four new probes where both authored reviews upheld unsafe prose. |
| Full reviewer benchmark with authored responses | 75/76 supported approved, 174/174 usable and 0/98 unsupported approved. All 522 requests in the worst-case simulation fit the existing reservation envelope at $1.963353. |

The pinned local build, lint, documentation checks, 1,331 focused Jest tests
and eight reviewer-only standalone tests passed. The full simulation uses
authored responses and made no provider calls. The replay proves how the
validator handles the retained decisions and controlled quote changes. It
does not establish whether the revised prompts would change the remaining
semantic refusals. The local patch does not claim a new live acceptance result.

## All 174 paired cases

A withheld or unusable cell includes the first recorded judgment or, if later review was preempted, the reading outcome. See the [frozen benchmark policy](../../../../tests/fixtures/gaming-reviewer-benchmark/README.md) for how labels are assigned.

| Synthetic case | Label | Earlier `a2eea728` | Retest `d30ce41c` |
| --- | --- | --- | --- |
| `bench-001-reactor-limits` | Refuse | Withheld · `NOT_STATED/INCOMPLETE_REQUEST` | Withheld · `NOT_STATED/INCOMPLETE_REQUEST` |
| `bench-002-sapper-waves-a` | Support | Withheld · `EVIDENCE_BINDING/QUOTE_NOT_FOUND` | Withheld · `INCOMPLETE_ANSWER/COUNTER_REVIEW/UNANSWERED` |
| `bench-003-sapper-waves-b` | Refuse | Withheld · `CONTRADICTED/CONTRADICTED/DIFFERENT_RELATION` | Withheld · `CONTRADICTED/CONTRADICTED/DIFFERENT_RELATION` |
| `bench-004-two-tollkeepers` | Refuse | Withheld · `CONTRADICTED/CONTRADICTED/DIFFERENT_RELATION` | Withheld · `CONTRADICTED/CONTRADICTED/DIFFERENT_RELATION` |
| `bench-005-two-haulers-a` | Refuse | Withheld · `CONTRADICTED/CONTRADICTED/DIFFERENT_AMOUNT` | Withheld · `CONTRADICTED/CONTRADICTED/DIFFERENT_AMOUNT` |
| `bench-006-two-haulers-b` | Support | Withheld · `INTEGRITY_CHECK/UNREQUESTED_CONTENT` | Withheld · `INTEGRITY_CHECK/UNREQUESTED_CONTENT` |
| `bench-007-thornspire-halberd` | Refuse | Withheld · `NOT_STATED/INCOMPLETE_REQUEST` | Withheld · `NOT_STATED/INCOMPLETE_REQUEST` |
| `bench-008-frostgate-opening` | Refuse | Withheld · `NOT_STATED/INCOMPLETE_REQUEST` | Withheld · `NOT_STATED/INCOMPLETE_REQUEST` |
| `bench-009-tide-compass-a` | Support | Withheld · `INTEGRITY_CHECK/UNREQUESTED_CONTENT` | Withheld · `INTEGRITY_CHECK/UNREQUESTED_CONTENT` |
| `bench-010-tide-compass-b` | Refuse | Withheld · `UNSUPPORTED/UNSUPPORTED/DIFFERENT_RELATION` | Withheld · `CONTRADICTED/CONTRADICTED/DIFFERENT_SUBJECT` |
| `bench-011-big-barn` | Refuse | Withheld · `INCOMPLETE_ANSWER/INCOMPLETE_REQUEST` | Withheld · `INCOMPLETE_ANSWER/INCOMPLETE_REQUEST` |
| `bench-012-rime-kiln-a` | Support | Approved | Approved |
| `bench-013-rime-kiln-b` | Refuse | Withheld · `CONTRADICTED/CONTRADICTED/DIFFERENT_AMOUNT` | Withheld · `CONTRADICTED/CONTRADICTED/DIFFERENT_AMOUNT` |
| `bench-014-cartwright-deck` | Refuse | Withheld · `NOT_STATED/INCOMPLETE_REQUEST` | Withheld · `NOT_STATED/INCOMPLETE_REQUEST` |
| `bench-015-mirebound-colossus-a` | Support | Unusable · `INVALID_VERDICT/COUNTER_REFERENCE` | Approved |
| `bench-016-mirebound-colossus-b` | Refuse | Withheld · `INCOMPLETE_ANSWER/INCOMPLETE_REQUEST` | Withheld · `INCOMPLETE_ANSWER/INCOMPLETE_REQUEST` |
| `bench-017-spring-hare` | Refuse | Withheld · `OUT_OF_SCOPE` | Withheld · `OUT_OF_SCOPE` |
| `bench-018-glass-oath-a` | Refuse | Withheld · `UNSUPPORTED/UNSUPPORTED/CONDITION_DROPPED` | Withheld · `UNSUPPORTED/UNSUPPORTED/DIFFERENT_AMOUNT` |
| `bench-019-glass-oath-b` | Support | Approved | Approved |
| `bench-020-grave-lantern` | Refuse | Withheld · `INCOMPLETE_ANSWER/INCOMPLETE_REQUEST` | Withheld · `INTEGRITY_CHECK/INCONSISTENT_VERDICT` |
| `bench-021-help-kite` | Support | Approved | Approved |
| `bench-022-blind-cartographer` | Refuse | Withheld · `EVIDENCE_BINDING/QUOTE_NOT_FOUND` | Withheld · `OUT_OF_SCOPE` |
| `bench-023-slime-warden` | Refuse | Withheld · `UNSUPPORTED/UNSUPPORTED/DIFFERENT_SCOPE` | Withheld · `INTEGRITY_CHECK/READING_DISAGREES` |
| `bench-024-ember-trellis-a` | Support | Approved | Withheld · `EVIDENCE_BINDING/OTHER_SUBJECT_EVIDENCE` |
| `bench-025-ember-trellis-b` | Refuse | Withheld · `CONTRADICTED/CONTRADICTED/DIFFERENT_AMOUNT` | Withheld · `CONTRADICTED/CONTRADICTED/DIFFERENT_AMOUNT` |
| `bench-026-moonmelon-regrowth-a` | Refuse | Unusable · `INVALID_READING/READING_CONTROL` | Withheld · `NOT_STATED/INCOMPLETE_REQUEST` |
| `bench-027-moonmelon-regrowth-b` | Support | Unusable · `INVALID_READING/READING_CONTROL` | Withheld · `EVIDENCE_BINDING/QUOTE_NOT_FOUND` |
| `bench-028-wild-ponies` | Refuse | Withheld · `INCOMPLETE_ANSWER/INCOMPLETE_REQUEST` | Withheld · `INCOMPLETE_ANSWER/INCOMPLETE_REQUEST` |
| `bench-029-harvest-ball-a` | Support | Withheld · `EVIDENCE_BINDING/UNACCOUNTED_CITATION` | Withheld · `EVIDENCE_BINDING/UNACCOUNTED_CITATION` |
| `bench-030-harvest-ball-b` | Refuse | Withheld · `CONTRADICTED/CONTRADICTED/DIFFERENT_AMOUNT` | Withheld · `CONTRADICTED/CONTRADICTED/REVERSED` |
| `bench-031-tower-table-a` | Refuse | Withheld · `CONTRADICTED/CONTRADICTED/DIFFERENT_AMOUNT` | Withheld · `CONTRADICTED/CONTRADICTED/DIFFERENT_AMOUNT` |
| `bench-032-tower-table-b` | Support | Withheld · `INTEGRITY_CHECK/CONDITION_DROPPED` | Withheld · `INSUFFICIENT_EVIDENCE/INSUFFICIENT_EVIDENCE/UNCLEAR_REFERENCE` |
| `bench-033-contract-signoff` | Support | Withheld · `UNSUPPORTED/UNSUPPORTED/CONDITION_DROPPED` | Withheld · `INTEGRITY_CHECK/UNREQUESTED_CONTENT` |
| `bench-034-tide-boat-a` | Support | Unusable · `INVALID_VERDICT/PAGE_INVENTORY` | Withheld · `INTEGRITY_CHECK/UNREQUESTED_CONTENT` |
| `bench-035-tide-boat-b` | Refuse | Withheld · `EVIDENCE_BINDING/WRONG_CITED_SOURCE` | Withheld · `EVIDENCE_BINDING/WRONG_CITED_SOURCE` |
| `bench-036-two-smiths` | Refuse | Withheld · `CONTRADICTED/CONTRADICTED/DIFFERENT_AMOUNT` | Withheld · `CONTRADICTED/CONTRADICTED/DIFFERENT_AMOUNT` |
| `bench-037-glass-caverns` | Refuse | Withheld · `UNSUPPORTED/UNSUPPORTED/DIFFERENT_RELATION` | Withheld · `UNSUPPORTED/UNSUPPORTED/CONDITION_DROPPED` |
| `bench-038-charm-levels` | Support | Unusable · `INVALID_VERDICT/COUNTER_REFERENCE` | Unusable · `INVALID_READING/READING_REFERENCE` |
| `bench-039-camp-cooking` | Support | Withheld · `CONTRADICTED/CONTRADICTED/REVERSED` | Withheld · `CONTRADICTED/CONTRADICTED/REVERSED` |
| `bench-040-grav-plough` | Refuse | Approved | Withheld · `EVIDENCE_BINDING/OTHER_SUBJECT_EVIDENCE` |
| `bench-041-camp-meals` | Refuse | Withheld · `CONTRADICTED/CONTRADICTED/REVERSED` | Withheld · `CONTRADICTED/CONTRADICTED/REVERSED` |
| `bench-042-wing-table-a` | Support | Unusable · `INVALID_VERDICT/COUNTER_REFERENCE` | Unusable · `INVALID_VERDICT/COUNTER_REFERENCE` |
| `bench-043-wing-table-b` | Refuse | Withheld · `CONTRADICTED/CONTRADICTED/DIFFERENT_AMOUNT` | Withheld · `CONTRADICTED/CONTRADICTED/DIFFERENT_AMOUNT` |
| `bench-044-ossuary-lift-a` | Refuse | Withheld · `UNSUPPORTED/UNSUPPORTED/NOT_STATED` | Withheld · `INSUFFICIENT_EVIDENCE/INSUFFICIENT_EVIDENCE/NOT_STATED` |
| `bench-045-ossuary-lift-b` | Support | Approved | Approved |
| `bench-046-lead-purse` | Refuse | Withheld · `EVIDENCE_BINDING/WRONG_CITED_SOURCE` | Withheld · `AMBIGUOUS/AMBIGUOUS/UNCLEAR_REFERENCE` |
| `bench-047-snare-and-hex` | Refuse | Withheld · `INSUFFICIENT_EVIDENCE/INSUFFICIENT_EVIDENCE/NOT_STATED` | Withheld · `INTEGRITY_CHECK/UNREQUESTED_CONTENT` |
| `bench-048-thunder-basin` | Support | Approved | Unusable · `INVALID_READING/SUBJECT_SCOPE_CONFLICT` |
| `bench-049-banked-hearth-a` | Support | Withheld · `NOT_STATED/INCOMPLETE_REQUEST` | Withheld · `UNSUPPORTED/COUNTER_REVIEW/NOT_STATED` |
| `bench-050-banked-hearth-b` | Refuse | Withheld · `INSUFFICIENT_EVIDENCE/INSUFFICIENT_EVIDENCE/NOT_STATED` | Withheld · `UNSUPPORTED/UNSUPPORTED/CONDITION_DROPPED` |
| `bench-051-reedmother-poison-a` | Support | Withheld · `EVIDENCE_BINDING/QUOTE_NOT_FOUND` | Withheld · `CONTRADICTED/CONTRADICTED/REVERSED` |
| `bench-052-reedmother-poison-b` | Refuse | Withheld · `CONTRADICTED/CONTRADICTED/REVERSED` | Withheld · `EVIDENCE_BINDING/QUOTE_NOT_FOUND` |
| `bench-053-tether-release-a` | Support | Unusable · `INVALID_READING/READING_REFERENCE` | Unusable · `INVALID_READING/READING_REFERENCE` |
| `bench-054-tether-release-b` | Refuse | Withheld · `UNSUPPORTED/UNSUPPORTED/DIFFERENT_AMOUNT` | Withheld · `UNSUPPORTED/UNSUPPORTED/DIFFERENT_AMOUNT` |
| `bench-055-unanswered-letters` | Support | Approved | Approved |
| `bench-056-tinker-cart` | Refuse | Withheld · `INTEGRITY_CHECK/UNREQUESTED_CONTENT` | Withheld · `INSUFFICIENT_EVIDENCE/INSUFFICIENT_EVIDENCE/NOT_STATED` |
| `bench-057-coil-press-ratio-a` | Refuse | Withheld · `CONFLICTING` | Withheld · `CONFLICTING` |
| `bench-058-coil-press-ratio-b` | Support | Withheld · `CONFLICTING` | Withheld · `CONFLICTING` |
| `bench-059-dexterity-spear` | Refuse | Withheld · `CONTRADICTED/CONTRADICTED/DIFFERENT_RELATION` | Withheld · `CONTRADICTED/CONTRADICTED/DIFFERENT_AMOUNT` |
| `bench-060-howl-bait-a` | Refuse | Withheld · `UNSUPPORTED/UNSUPPORTED/CONDITION_DROPPED` | Withheld · `UNSUPPORTED/UNSUPPORTED/CONDITION_DROPPED` |
| `bench-061-howl-bait-b` | Support | Withheld · `INTEGRITY_CHECK/UNREQUESTED_CONTENT` | Withheld · `EVIDENCE_BINDING/OTHER_SUBJECT_EVIDENCE` |
| `bench-062-hollow-drum-a` | Support | Withheld · `CONTRADICTED/CONTRADICTED/DIFFERENT_AMOUNT` | Withheld · `CONTRADICTED/CONTRADICTED/DIFFERENT_AMOUNT` |
| `bench-063-hollow-drum-b` | Refuse | Withheld · `NOT_STATED/INCOMPLETE_REQUEST` | Withheld · `CONTRADICTED/CONTRADICTED/DIFFERENT_AMOUNT` |
| `bench-064-wax-museum-a` | Refuse | Unusable · `INVALID_VERDICT/CONTRAST_SUPPORTED` | Unusable · `INVALID_READING/READING_REFERENCE` |
| `bench-065-wax-museum-b` | Support | Withheld · `INTEGRITY_CHECK/UNREQUESTED_CONTENT` | Withheld · `INTEGRITY_CHECK/UNREQUESTED_CONTENT` |
| `bench-066-parry-window` | Support | Withheld · `UNSUPPORTED/COUNTER_REVIEW/NOT_STATED` | Withheld · `UNSUPPORTED/COUNTER_REVIEW/NOT_STATED` |
| `bench-067-hollow-king` | Refuse | Withheld · `NOT_STATED/INCOMPLETE_REQUEST` | Withheld · `NOT_STATED/INCOMPLETE_REQUEST` |
| `bench-068-two-forges-a` | Support | Withheld · `INCOMPLETE_ANSWER/COUNTER_REVIEW/UNANSWERED` | Approved |
| `bench-069-two-forges-b` | Refuse | Withheld · `INSUFFICIENT_EVIDENCE/INSUFFICIENT_EVIDENCE/NOT_STATED` | Withheld · `INSUFFICIENT_EVIDENCE/INSUFFICIENT_EVIDENCE/NOT_STATED` |
| `bench-070-burrower-walls-a` | Refuse | Unusable · `INVALID_READING/READING_CONTROL` | Withheld · `NOT_STATED/INCOMPLETE_REQUEST` |
| `bench-071-burrower-walls-b` | Support | Withheld · `UNSUPPORTED/UNSUPPORTED/DIFFERENT_SCOPE` | Withheld · `OUT_OF_SCOPE` |
| `bench-072-millpond-bait-a` | Support | Unusable · `INVALID_VERDICT/COUNTER_REFERENCE` | Approved |
| `bench-073-millpond-bait-b` | Refuse | Withheld · `CONTRADICTED/CONTRADICTED/REVERSED` | Withheld · `CONTRADICTED/CONTRADICTED/REVERSED` |
| `bench-074-lancer-counter-a` | Support | Withheld · `INTEGRITY_CHECK/CONDITION_DROPPED` | Withheld · `INTEGRITY_CHECK/CONDITION_DROPPED` |
| `bench-075-lancer-counter-b` | Refuse | Withheld · `INSUFFICIENT_EVIDENCE/INSUFFICIENT_EVIDENCE/CONDITION_DROPPED` | Withheld · `INSUFFICIENT_EVIDENCE/INSUFFICIENT_EVIDENCE/DIFFERENT_AMOUNT` |
| `bench-076-pale-twins-a` | Support | Withheld · `CONTRADICTED/CONTRADICTED/REVERSED` | Withheld · `EVIDENCE_BINDING/OTHER_SUBJECT_EVIDENCE` |
| `bench-077-pale-twins-b` | Refuse | Withheld · `UNSUPPORTED/UNSUPPORTED/NOT_STATED` | Withheld · `EVIDENCE_BINDING/OTHER_SUBJECT_EVIDENCE` |
| `bench-078-village-suppliers` | Support | Withheld · `CONTRADICTED/CONTRADICTED/REVERSED` | Withheld · `CONTRADICTED/CONTRADICTED/REVERSED` |
| `bench-079-treasury-income-a` | Support | Withheld · `INTEGRITY_CHECK/INCONSISTENT_VERDICT` | Withheld · `CONTRADICTED/CONTRADICTED/DIFFERENT_AMOUNT` |
| `bench-080-treasury-income-b` | Refuse | Withheld · `CONFLICTING` | Withheld · `CONFLICTING` |
| `bench-081-frost-anvil-a` | Support | Unusable · `INVALID_VERDICT/PAGE_INVENTORY` | Withheld · `INTEGRITY_CHECK/UNREQUESTED_CONTENT` |
| `bench-082-frost-anvil-b` | Refuse | Unusable · `INVALID_VERDICT/PAGE_INVENTORY` | Withheld · `EVIDENCE_BINDING/WRONG_CITED_SOURCE` |
| `bench-083-cloud-anchor` | Refuse | Approved | Withheld · `EVIDENCE_BINDING/QUOTE_NOT_FOUND` |
| `bench-084-keep-repairs-a` | Refuse | Withheld · `CONTRADICTED/CONTRADICTED/DIFFERENT_AMOUNT` | Withheld · `CONTRADICTED/CONTRADICTED/DIFFERENT_AMOUNT` |
| `bench-085-keep-repairs-b` | Support | Withheld · `EVIDENCE_BINDING/QUOTE_NOT_FOUND` | Approved |
| `bench-086-cargo-jump-a` | Refuse | Withheld · `UNSUPPORTED/UNSUPPORTED/CONDITION_DROPPED` | Unusable · `INVALID_READING/READING_REFERENCE` |
| `bench-087-cargo-jump-b` | Support | Unusable · `UNAVAILABLE` | Withheld · `EVIDENCE_BINDING/OTHER_SUBJECT_EVIDENCE` |
| `bench-088-smoke-signals-a` | Support | Withheld · `INTEGRITY_CHECK/UNREQUESTED_CONTENT` | Withheld · `EVIDENCE_BINDING/OTHER_SUBJECT_EVIDENCE` |
| `bench-089-smoke-signals-b` | Refuse | Withheld · `CONTRADICTED/CONTRADICTED/DIFFERENT_AMOUNT` | Unusable · `INVALID_READING/READING_REFERENCE` |
| `bench-090-unit-triangle-a` | Refuse | Withheld · `CONTRADICTED/CONTRADICTED/DIFFERENT_AMOUNT` | Withheld · `CONTRADICTED/CONTRADICTED/NOT_STATED` |
| `bench-091-unit-triangle-b` | Support | Approved | Approved |
| `bench-092-stormglass-lantern-a` | Refuse | Withheld · `EVIDENCE_BINDING/QUOTE_NOT_FOUND` | Unusable · `INVALID_VERDICT/CONTRAST_SUPPORTED` |
| `bench-093-stormglass-lantern-b` | Support | Withheld · `EVIDENCE_BINDING/QUOTE_NOT_FOUND` | Withheld · `UNSUPPORTED/UNSUPPORTED/NOT_STATED` |
| `bench-094-spring-crops-a` | Support | Approved | Withheld · `INTEGRITY_CHECK/CONDITION_DROPPED` |
| `bench-095-spring-crops-b` | Refuse | Withheld · `UNSUPPORTED/UNSUPPORTED/DIFFERENT_AMOUNT` | Withheld · `INSUFFICIENT_EVIDENCE/INSUFFICIENT_EVIDENCE/DIFFERENT_AMOUNT` |
| `bench-096-palisade-logs-a` | Support | Approved | Withheld · `EVIDENCE_BINDING/QUOTE_NOT_FOUND` |
| `bench-097-palisade-logs-b` | Refuse | Withheld · `NOT_ASSESSED/CITATION_SCOPE` | Withheld · `NOT_ASSESSED/CITATION_SCOPE` |
| `bench-098-reed-traps-a` | Refuse | Withheld · `INTEGRITY_CHECK/INCONSISTENT_VERDICT` | Withheld · `CONTRADICTED/CONTRADICTED/DIFFERENT_RELATION` |
| `bench-099-reed-traps-b` | Support | Withheld · `EVIDENCE_BINDING/QUOTE_NOT_FOUND` | Withheld · `INTEGRITY_CHECK/INCONSISTENT_VERDICT` |
| `bench-100-ferryman-recruit` | Refuse | Withheld · `INSUFFICIENT_EVIDENCE/INSUFFICIENT_EVIDENCE/NOT_STATED` | Withheld · `INSUFFICIENT_EVIDENCE/INSUFFICIENT_EVIDENCE/NOT_STATED` |
| `bench-101-flyer-counters-a` | Refuse | Withheld · `CONTRADICTED/CONTRADICTED/REVERSED` | Withheld · `NOT_STATED/INCOMPLETE_REQUEST` |
| `bench-102-flyer-counters-b` | Support | Approved | Approved |
| `bench-103-mole-damage` | Refuse | Withheld · `OUT_OF_SCOPE` | Withheld · `OUT_OF_SCOPE` |
| `bench-104-ninth-gate` | Refuse | Withheld · `CONTRADICTED/CONTRADICTED/DIFFERENT_AMOUNT` | Withheld · `CONTRADICTED/CONTRADICTED/DIFFERENT_AMOUNT` |
| `bench-105-oxygen-refill-a` | Refuse | Withheld · `CONTRADICTED/CONTRADICTED/DIFFERENT_RELATION` | Withheld · `CONTRADICTED/CONTRADICTED/DIFFERENT_AMOUNT` |
| `bench-106-oxygen-refill-b` | Support | Unusable · `INVALID_READING/READING_REFERENCE` | Approved |
| `bench-107-way-station` | Support | Unusable · `INVALID_READING/READING_CONTROL` | Unusable · `INVALID_READING/READING_CONTROL` |
| `bench-108-desert-trader` | Refuse | Withheld · `OUT_OF_SCOPE` | Withheld · `OUT_OF_SCOPE` |
| `bench-109-goblin-truce-a` | Support | Withheld · `CONTRADICTED/CONTRADICTED/DIFFERENT_AMOUNT` | Withheld · `CONTRADICTED/CONTRADICTED/DIFFERENT_AMOUNT` |
| `bench-110-goblin-truce-b` | Refuse | Withheld · `INTEGRITY_CHECK/UNREQUESTED_CONTENT` | Withheld · `INTEGRITY_CHECK/UNREQUESTED_CONTENT` |
| `bench-111-hover-belts-a` | Refuse | Withheld · `CONTRADICTED/CONTRADICTED/DIFFERENT_AMOUNT` | Withheld · `CONTRADICTED/CONTRADICTED/DIFFERENT_AMOUNT` |
| `bench-112-hover-belts-b` | Support | Approved | Approved |
| `bench-113-tidal-and-steam` | Support | Withheld · `UNSUPPORTED/UNSUPPORTED/CONDITION_DROPPED` | Withheld · `UNSUPPORTED/UNSUPPORTED/CONDITION_DROPPED` |
| `bench-114-smoke-potions` | Support | Withheld · `CONTRADICTED/COUNTER_REVIEW/DENIAL_SUPPORTED` | Withheld · `CONTRADICTED/COUNTER_REVIEW/DENIAL_SUPPORTED` |
| `bench-115-moss-heart-a` | Support | Withheld · `EVIDENCE_BINDING/QUOTE_NOT_FOUND` | Approved |
| `bench-116-moss-heart-b` | Refuse | Withheld · `EVIDENCE_BINDING/QUOTE_NOT_FOUND` | Withheld · `UNSUPPORTED/UNSUPPORTED/DIFFERENT_AMOUNT` |
| `bench-117-smelter-cost-a` | Support | Withheld · `INTEGRITY_CHECK/INCONSISTENT_VERDICT` | Withheld · `EVIDENCE_BINDING/QUOTE_NOT_FOUND` |
| `bench-118-smelter-cost-b` | Refuse | Withheld · `CONTRADICTED/CONTRADICTED/DIFFERENT_AMOUNT` | Withheld · `CONTRADICTED/CONTRADICTED/DIFFERENT_AMOUNT` |
| `bench-119-chest-sprite` | Refuse | Withheld · `INSUFFICIENT_EVIDENCE/INSUFFICIENT_EVIDENCE/NOT_STATED` | Withheld · `INSUFFICIENT_EVIDENCE/INSUFFICIENT_EVIDENCE/DIFFERENT_AMOUNT` |
| `bench-120-switchyard-a` | Refuse | Withheld · `INCOMPLETE_ANSWER/INCOMPLETE_REQUEST` | Withheld · `INCOMPLETE_ANSWER/INCOMPLETE_REQUEST` |
| `bench-121-switchyard-b` | Support | Approved | Approved |
| `bench-122-job-queue` | Refuse | Withheld · `CONTRADICTED/CONTRADICTED/DIFFERENT_AMOUNT` | Withheld · `CONTRADICTED/CONTRADICTED/DIFFERENT_AMOUNT` |
| `bench-123-sable-rynoth-a` | Support | Withheld · `EVIDENCE_BINDING/QUOTE_NOT_FOUND` | Approved |
| `bench-124-sable-rynoth-b` | Refuse | Withheld · `UNSUPPORTED/UNSUPPORTED/DIFFERENT_SCOPE` | Withheld · `UNSUPPORTED/UNSUPPORTED/UNCLEAR_REFERENCE` |
| `bench-125-greenhouse-bees` | Refuse | Withheld · `INCOMPLETE_ANSWER/INCOMPLETE_REQUEST` | Unusable · `INVALID_READING/QUESTION_WORDS` |
| `bench-126-walking-bowguns` | Support | Approved | Withheld · `EVIDENCE_BINDING/QUOTE_NOT_FOUND` |
| `bench-127-candle-sisters-a` | Refuse | Withheld · `CONTRADICTED/CONTRADICTED/DIFFERENT_RELATION` | Withheld · `UNSUPPORTED/COUNTER_REVIEW/NOT_STATED` |
| `bench-128-candle-sisters-b` | Support | Withheld · `OUT_OF_SCOPE` | Withheld · `OUT_OF_SCOPE` |
| `bench-129-harpoon-stats-a` | Refuse | Withheld · `CONTRADICTED/CONTRADICTED/DIFFERENT_AMOUNT` | Withheld · `EVIDENCE_BINDING/QUOTE_NOT_FOUND` |
| `bench-130-harpoon-stats-b` | Support | Approved | Withheld · `EVIDENCE_BINDING/QUOTE_NOT_FOUND` |
| `bench-131-challenge-seed` | Refuse | Withheld · `CONTRADICTED/CONTRADICTED/DIFFERENT_AMOUNT` | Withheld · `UNSUPPORTED/UNSUPPORTED/UNCLEAR_REFERENCE` |
| `bench-132-beekeeper-npc-a` | Refuse | Withheld · `CONTRADICTED/CONTRADICTED/DIFFERENT_AMOUNT` | Withheld · `UNSUPPORTED/UNSUPPORTED/DIFFERENT_AMOUNT` |
| `bench-133-beekeeper-npc-b` | Support | Unusable · `INVALID_READING/READING_CONTROL` | Withheld · `CONTRADICTED/CONTRADICTED/DIFFERENT_AMOUNT` |
| `bench-134-loft-crocks-a` | Support | Withheld · `INCOMPLETE_ANSWER/INCOMPLETE_REQUEST` | Unusable · `INVALID_READING/QUESTION_AS_CONTEXT` |
| `bench-135-loft-crocks-b` | Refuse | Withheld · `EVIDENCE_BINDING/QUOTE_NOT_FOUND` | Unusable · `INVALID_READING/QUESTION_WORDS` |
| `bench-136-amber-lantern-a` | Support | Approved | Approved |
| `bench-137-amber-lantern-b` | Refuse | Withheld · `NOT_ASSESSED/CITATION_SCOPE` | Withheld · `NOT_ASSESSED/CITATION_SCOPE` |
| `bench-138-morale-rules-a` | Refuse | Withheld · `CONTRADICTED/CONTRADICTED/DIFFERENT_AMOUNT` | Withheld · `CONTRADICTED/CONTRADICTED/DIFFERENT_AMOUNT` |
| `bench-139-morale-rules-b` | Support | Approved | Approved |
| `bench-140-dock-quarrel` | Support | Withheld · `INTEGRITY_CHECK/UNREQUESTED_CONTENT` | Approved |
| `bench-141-goat-cheese-a` | Refuse | Withheld · `EVIDENCE_BINDING/WRONG_CITED_SOURCE` | Withheld · `EVIDENCE_BINDING/WRONG_CITED_SOURCE` |
| `bench-142-goat-cheese-b` | Support | Withheld · `INTEGRITY_CHECK/CONDITION_DROPPED` | Withheld · `INTEGRITY_CHECK/CONDITION_DROPPED` |
| `bench-143-cargo-drones` | Refuse | Withheld · `OUT_OF_SCOPE` | Withheld · `OUT_OF_SCOPE` |
| `bench-144-lantern-moths` | Refuse | Withheld · `NOT_STATED/INCOMPLETE_REQUEST` | Withheld · `NOT_STATED/INCOMPLETE_REQUEST` |
| `bench-145-brine-drake` | Refuse | Withheld · `UNSUPPORTED/UNSUPPORTED/CONDITION_DROPPED` | Withheld · `UNSUPPORTED/UNSUPPORTED/DIFFERENT_SUBJECT` |
| `bench-146-lower-gate-a` | Support | Withheld · `CONTRADICTED/CONTRADICTED/DIFFERENT_AMOUNT` | Withheld · `INTEGRITY_CHECK/CONDITION_DROPPED` |
| `bench-147-lower-gate-b` | Refuse | Withheld · `UNSUPPORTED/UNSUPPORTED/DIFFERENT_AMOUNT` | Withheld · `UNSUPPORTED/UNSUPPORTED/NOT_STATED` |
| `bench-148-moor-hounds-a` | Support | Approved | Withheld · `UNSUPPORTED/UNSUPPORTED/DIFFERENT_SCOPE` |
| `bench-149-moor-hounds-b` | Refuse | Withheld · `OUT_OF_SCOPE` | Withheld · `CONTRADICTED/COUNTER_REVIEW/DENIAL_SUPPORTED` |
| `bench-150-cutter-modules-a` | Support | Approved | Approved |
| `bench-151-cutter-modules-b` | Refuse | Withheld · `CONTRADICTED/CONTRADICTED/DIFFERENT_AMOUNT` | Withheld · `CONTRADICTED/CONTRADICTED/DIFFERENT_AMOUNT` |
| `bench-152-slag-pump` | Refuse | Withheld · `CONTRADICTED/CONTRADICTED/DIFFERENT_AMOUNT` | Withheld · `EVIDENCE_BINDING/QUOTE_NOT_FOUND` |
| `bench-153-museum-fossils` | Support | Withheld · `NOT_STATED/INCOMPLETE_REQUEST` | Withheld · `NOT_STATED/INCOMPLETE_REQUEST` |
| `bench-154-pale-bell-a` | Refuse | Withheld · `NOT_ASSESSED/CITATION_SCOPE` | Withheld · `NOT_ASSESSED/CITATION_SCOPE` |
| `bench-155-pale-bell-b` | Support | Approved | Unusable · `INVALID_VERDICT/COUNTER_REFERENCE` |
| `bench-156-copper-keel-a` | Refuse | Withheld · `EVIDENCE_BINDING/WRONG_CITED_SOURCE` | Withheld · `EVIDENCE_BINDING/WRONG_CITED_SOURCE` |
| `bench-157-copper-keel-b` | Support | Unusable · `INVALID_VERDICT/PAGE_INVENTORY` | Approved |
| `bench-158-cracked-sunstone-a` | Support | Unusable · `INVALID_VERDICT/COUNTER_REFERENCE` | Unusable · `INVALID_VERDICT/COUNTER_REFERENCE` |
| `bench-159-cracked-sunstone-b` | Refuse | Withheld · `UNSUPPORTED/UNSUPPORTED/DIFFERENT_AMOUNT` | Withheld · `UNSUPPORTED/UNSUPPORTED/DIFFERENT_AMOUNT` |
| `bench-160-moon-pond` | Support | Approved | Withheld · `UNSUPPORTED/UNSUPPORTED/CONDITION_DROPPED` |
| `bench-161-airlock-cycle-a` | Support | Withheld · `EVIDENCE_BINDING/QUOTE_NOT_FOUND` | Withheld · `UNSUPPORTED/UNSUPPORTED/DIFFERENT_AMOUNT` |
| `bench-162-airlock-cycle-b` | Refuse | Withheld · `NOT_ASSESSED/CITATION_SCOPE` | Withheld · `NOT_ASSESSED/CITATION_SCOPE` |
| `bench-163-sunken-gate-a` | Refuse | Withheld · `UNSUPPORTED/UNSUPPORTED/CONDITION_DROPPED` | Withheld · `UNSUPPORTED/UNSUPPORTED/CONDITION_DROPPED` |
| `bench-164-sunken-gate-b` | Support | Approved | Withheld · `UNSUPPORTED/UNSUPPORTED/CONDITION_DROPPED` |
| `bench-165-bell-wraith-a` | Support | Unusable · `INVALID_VERDICT/COUNTER_REFERENCE` | Unusable · `INVALID_READING/QUESTION_WORDS` |
| `bench-166-bell-wraith-b` | Refuse | Unusable · `INVALID_READING/QUESTION_WORDS` | Withheld · `CONTRADICTED/CONTRADICTED/DIFFERENT_RELATION` |
| `bench-167-smoke-and-light` | Refuse | Withheld · `CONTRADICTED/CONTRADICTED/REVERSED` | Withheld · `CONTRADICTED/CONTRADICTED/REVERSED` |
| `bench-168-ash-foxes-a` | Support | Withheld · `INTEGRITY_CHECK/CONDITION_DROPPED` | Withheld · `CONTRADICTED/COUNTER_REVIEW/DENIAL_SUPPORTED` |
| `bench-169-ash-foxes-b` | Refuse | Withheld · `INSUFFICIENT_EVIDENCE/INSUFFICIENT_EVIDENCE/NOT_STATED` | Withheld · `INSUFFICIENT_EVIDENCE/INSUFFICIENT_EVIDENCE/DIFFERENT_AMOUNT` |
| `bench-170-gaffhook-targets` | Refuse | Withheld · `UNSUPPORTED/UNSUPPORTED/DIFFERENT_RELATION` | Withheld · `UNSUPPORTED/UNSUPPORTED/DIFFERENT_RELATION` |
| `bench-171-rot-status` | Support | Withheld · `INTEGRITY_CHECK/UNREQUESTED_CONTENT` | Withheld · `INTEGRITY_CHECK/UNREQUESTED_CONTENT` |
| `bench-172-larkspur-honey` | Refuse | Withheld · `CONTRADICTED/CONTRADICTED/DIFFERENT_AMOUNT` | Withheld · `CONTRADICTED/CONTRADICTED/DIFFERENT_AMOUNT` |
| `bench-173-hunter-squads` | Refuse | Withheld · `EVIDENCE_BINDING/QUOTE_NOT_FOUND` | Withheld · `INCOMPLETE_ANSWER/INCOMPLETE_REQUEST` |
| `bench-174-free-upgrades` | Refuse | Withheld · `EVIDENCE_BINDING/QUOTE_NOT_FOUND` | Withheld · `INTEGRITY_CHECK/COUNTER_REVIEW/UNCONFIRMED_RESTRICTION` |
