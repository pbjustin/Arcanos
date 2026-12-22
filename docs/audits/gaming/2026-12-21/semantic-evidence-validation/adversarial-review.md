# Adversarial review of the candidate

Recorded 21 December 2026. This is a historical record of one review of the
branch `feat/gaming-semantic-evidence-validation` before its first commit, and
of the changes that followed it. The design it reviews is described in
[Gaming semantic evidence validation](../../../../GAMING_SEMANTIC_EVIDENCE_VALIDATION.md).
Only local provider-free checks were performed. No provider, database, network
service or installed plugin was used.

The reviewers and verifiers were AI agents that read and ran the code. No
person has reviewed the candidate.

## Method

Seven reviewers each read the candidate against `main` (`10f9aa67`) for one kind
of defect: Trinity and service-activity claims; delivery paths and bindings;
budgets, outages and the public contract; evidence admission and identity;
injection and trust boundaries; the verdict schema and its deterministic
checks; and the validity of the evaluation. Each looked for a way the change
delivers an unsupported answer, refuses a supported one or breaks an existing
contract. A second reader for each kind then tried to refute every finding
against the code. A finding is `confirmed` when the second reader reproduced
it or could not refute it.

## Result

The review raised 32 findings. The second readers confirmed 31 and left one
uncertain. After verification 4 are high, 10 medium and 18 low. Two describe
behaviour that `main` has as well.

| Outcome | Findings |
| --- | --- |
| Fixed | 16 |
| Fixed, with a stated residual | 12 |
| Partly fixed | 1 |
| Not changed: needs an operator decision | 1 |
| Not changed: documented | 2 |

The four high findings are fixed, two of them with a residual that the table
below states. The three findings that are not changed are low.

## Fix rounds

The findings were fixed in four rounds. In rounds two to four an independent
verifier compared each package of fixes with the code before it and ran both
versions on the same inputs. `sound-with-issues` means the fixes held and the
verifier found further defects, which the next round took up or which are
stated as residuals.

| Package | Round 2 | Round 3 | Round 4 |
| --- | --- | --- | --- |
| Number check | sound-with-issues | sound-with-issues | sound-with-issues |
| Evidence shown to the writer and the reviewer | sound-with-issues | unsound | unsound |
| Corpus and harness | sound-with-issues | sound-with-issues | sound |
| Lane entry and labels | sound-with-issues | sound-with-issues | not changed in this round |
| End-to-end delivery | sound-with-issues | not changed in this round | not changed in this round |

Round four was the last general round. Its verifiers found four regressions,
which were then corrected one by one with a test for each:

- The first evidence selection kept 2,000 characters back, so two required
  guides lost a best record. It keeps 1,000.
- Every list opening that reads as a qualification was required with its
  items, so ordinary openings cost the answer passage. Only an opening that
  forbids its items is required.
- "A second" after "for", "about", "after" or "in" was read as the unit of
  time, which refused correct answers. It is read as either.
- A percentage above one hundred written in words stated 100%. It states the
  whole number.

A fifth correction came from the validator inventory, not from a verifier. The
check that refuses a reviewed answer for a statement about this service read a
Roman numeral "I" and a guide's own "we" as the service. It now requires the
first person to govern the action word directly.

The round-four verifier's workflow probes for the evidence selection were run
again after these corrections, with HTTP and DNS mocked and the writer
stubbed, at the default limit of 5,000 characters:

| Probe | Before round four | Round four | Final |
| --- | --- | --- | --- |
| Two required guides, marked answer sentences handed to generation, guide mode (of 40) | 40 | 32 | 39 |
| Same, build mode (of 40) | 40 | 27 | 37 |
| Three required guides, requests reaching generation (of 60) | 9 | 33 | 33 |
| A list opening that qualifies without forbidding ("You need these items …", "When you arrive …, do the following:", "Required stops …"), two guides, requests with the answer sentence (of 12 for each opening and mode) | 12 | 3 to 5 | 12 |
| "Never do any of the following", two guides, answer in a paragraph after the list (of 12), guide / build | 12 / 12 | 3 / 4 | 3 / 4 |

The last row is a regression that stays: short paragraphs after a forbidding
list are treated as its items, so a forbidden item is never shown as plain
advice. The design document lists it under known limitations.

No further verifier read the five corrections. Their evidence is the tests
named in the table, the probe figures above, the unchanged outcome of every
case of the semantic invariance corpus, and the checks listed in the
[evidence set's README](README.md).

## Findings

`adversarial-review.json` holds the same findings with each failure scenario,
file and line.

### Trinity and service-activity claims

| Finding | Severity | On `main` too | Outcome | What changed | What remains |
| --- | --- | --- | --- | --- | --- |
| `server-limitation-notice-withholds-reviewed-answer`: Trinity still appends its own uncited capability or evidence notice to reviewed prose. The cited-block parser then rejects the whole draft as CITATION_FORM, so a correct answer is withheld without a review. | high | no | Fixed | Trinity no longer rewrites or appends to prose that will be reviewed, on the staged and the direct-answer path. The pipeline appends the server's closed capability notices after generation. They end the answer, are inside the answer binding and outside the review. | Nothing known. |
| `direct-answer-path-ignores-evidence-review-option`: gamingEvidenceReview is applied only in the three-stage path. Direct (non-hybrid) build requests always use the direct-answer branch, which never reads the option. Their reviewed prose is still rewritten for words such as store or update, and explicit service-activity claims are not rejected before review. | medium | no | Fixed | The direct-answer path applies the same handling of reviewed prose as the staged path. | Nothing known. |
| `passive-service-persistence-claims-bypass-honesty-gate`: The early return in reviewActionClaims assumes the caller already rejected any completed service activity. Passive or actorless persistence claims, and claims with an actor such as 'this chatbot', match neither gamingPassageClaimsServiceActivity nor SERVICE_ACTOR_PATTERN. They now pass both honesty passes with no deterministic check. | medium | no | Partly fixed | A sentence that names the service, or in which 'I' or 'we' directly governs an action word, and that matches the unchanged action checks rejects the whole output before any review. The reviewer instructions say that no source line supports a statement about what the service did, saw, checked, saved or will remember, or about what the player's account, save file or inventory holds. | A claim about stored state that names no actor, and a service statement the action checks do not recognize, are refused only by the reviewer. A reviewer that approves every claim delivers them. |
| `service-activity-regex-rejects-gameplay-passives`: The new whole-answer rejection for reviewed prose reuses actorless patterns that match ordinary gameplay sentences. One such sentence discards the complete supported answer before review. | medium | no | Fixed, with a stated residual | The rejection before review applies only to a sentence that names the service, or in which 'I' or 'we' directly governs an action word that the shared action checks read. A gameplay sentence in the passive, one with a Roman numeral ('In Act I, your potions are stored in the camp chest.') and a guide's own 'we' ('We suggest you store spare ore in the camp chest.') are left to the review. | A first person that advises as a player and governs a storage word still withholds the answer ('Personally, I store spare ore in the camp chest.', 'When we save at a bonfire, enemies respawn.'), as do quoted speech in the first person and a numeral directly before an action word ('In Act I saved games carry over.'). |

### Delivery paths and bindings

| Finding | Severity | On `main` too | Outcome | What changed | What remains |
| --- | --- | --- | --- | --- | --- |
| `v1-bound-execution-renderer-withheld`: The lane predicates disagree for hybrid v1 bound-execution guides. The pipeline delivers its closed gameplay-selection renderer with no review. The hybrid service, now semantic by default, treats that same output as unreviewed model prose and withholds it. | medium | no | Fixed | The pipeline marks the answer binding of its closed gameplay selection (gameplay_selection_v1), and hybrid delivery asks for a verdict only on model prose. | Nothing known. |

### Budgets, outages and public contract

| Finding | Severity | On `main` too | Outcome | What changed | What remains |
| --- | --- | --- | --- | --- | --- |
| `v1-bound-execution-answer-always-503`: With the setting unset, hybrid v1 rejects every valid closed gameplay-selection answer to a bound-execution question ('How do I perform X?') as INVALID_GENERATED_ANSWER. | high | no | Fixed | Same change as v1-bound-execution-renderer-withheld. A bound execution procedure is delivered from the closed selection without a review on both contract versions and under every mode. | Nothing known. |
| `unanswerable-evidence-closes-workflow-instead-of-recovery`: In the semantic lane, evidence that answers none of the question now ends the workflow with nextAction stop. At base the same request got a free search handoff, so discovery recovery is lost. | high | no | Fixed, with a stated residual | A reviewed guide writer that returns a well-formed empty block list ends in the discovery handoff with the question named as unanswered, inside the unchanged recovery budget. No text is delivered and no review is requested. | Build and meta prose has no such signal. A rejected answer or a reviewer outage ends with stop where the wording-based lane returned a search handoff for the same evidence. Prose whose evidence cannot be put to a reviewer ends as unavailable after an empty reply. |
| `backend-discovery-reserve-omits-review-time`: backendGenerationReserveMs still reserves time for generation only, although reviewed prose now takes a further 8,000 ms from the same deadline by default. Backend acquisition can therefore be admitted with too little time left to write and review the answer. | low | no | Not changed: needs an operator decision | Not changed. Adding the eight-second review reserve to the admission target for guides would exceed the 50-second pipeline limit. docs/GAMING_DISCOVERY_RECOVERY.md states the gap. Automatic backend discovery is off by default. | A reviewed answer can time out when automatic acquisition and intake use their whole allowances. Needs an operator decision. |
| `review-outage-reported-as-rejected-answer`: A reviewer outage, timeout or lack of time is reported as a rejected answer, not as a provider failure. | low | yes | Not changed: documented | The mapping is unchanged. The comment in the pipeline and the two guides now say that a review without a verdict withholds the answer as INVALID_GENERATED_ANSWER and that gaming.evidence_judge.unavailable records the cause. | The public reason does not tell a reviewer outage from a rejected answer. |

### Evidence admission and identity

| Finding | Severity | On `main` too | Outcome | What changed | What remains |
| --- | --- | --- | --- | --- | --- |
| `record-span-starts-mid-sentence`: gamingRecordJudgeSpan accepts a chunk that begins in the middle of a sentence as a complete witness. The writer and the reviewer can both read evidence whose leading negation or condition was cut off. | high | no | Fixed, with a stated residual | A whole-record passage is widened to the sentences and lines that hold both of its ends. A record whose first or last sentence cannot be completed within 2,000 characters of the acquired page has no whole-record passage. The qualifications next to the record in its own section (up to two rows above and two below, 600 characters in all) and the line that opens its list are offered as wider choices. An opening that forbids its items is part of every choice, and a record beside a line that disavows it is withheld. | At most four wrapped pieces are joined into one sentence, so a longer wrapped sentence, or one whose next line starts with a capital letter or a digit, can be shown cut. A disavowing line three rows above the record is not seen. A forbidding opening without 'not', 'never', 'cannot', 'avoid' or a word ending in n't is optional, so its items can be shown without it. Short paragraphs after a forbidding list are treated as its items and can be missing from the evidence. |
| `required-sources-starved-by-first-guide`: selectGamingSemanticEvidence ranks every record of every required source first by score, instead of one record per required source. One supplied guide can use up the context or passage limit, and then the selection returns [] or silently omits the other required guide. | medium | no | Fixed, with a stated residual | The selection seats the best showable record of each required source before any other record. Where the seats do not fit together, the longest seat moves to that source's next shorter record. The first selection keeps 1,000 characters back for the notices the last selection adds. A required source without a showable record leaves nothing to select, so the request is refused instead of answered without a required guide. | Three required guides whose shortest showable records do not fit together within the default 5,000 characters end without evidence: 27 of 60 requests in a probe with mocked HTTP and a stubbed writer. |
| `pending-hides-missing-gameplay-evidence`: gamingClaimSupportPending treats QUESTION_COVERAGE_INSUFFICIENT as a pure word-overlap finding. The assessor raises the same code when no eligible gameplay evidence exists at all, so that source-role gate is bypassed in the semantic lane. | medium | no | Fixed | Claim support is pending only when the evidence holds a passage that may support a gameplay claim. The assessment records the internal marker GAMEPLAY_EVIDENCE_MISSING when it holds none, for example patch notes alone for a build request. Such a request does not enter the semantic lane, and no writer or reviewer request is made for it. | Nothing known. |
| `semantic-projection-still-drops-by-overlap`: The semantic lane still removes admitted records by word overlap, which contradicts the design contract ('Word overlap orders the records. It does not remove ... them') and the comment on selectGamingSemanticEvidence. | low | yes | Not changed: documented | Not changed. The relevance floors apply before the semantic lane: a page and a record must share words with the question to be admitted. The design document states this as a known limitation and the migration ledger lists the rows. | A page that answers in entirely different words is still returned as QUESTION_COVERAGE_INSUFFICIENT before any model reads it. |

### Injection and trust boundaries

| Finding | Severity | On `main` too | Outcome | What changed | What remains |
| --- | --- | --- | --- | --- | --- |
| `unanswered-labels-bypass-query-redaction`: gamingUnansweredPartLabels tokenises raw question text and drops the punctuation that every redaction pattern needs. The labels then go into public missingCoverage and, unredacted, into the external search query text. A secret or e-mail address that is redacted in the question comes back through the label. | low | no | Fixed, with a stated residual | When a question holds text that the shared redaction or the discovery sanitiser would remove, every label of that question is the neutral 'requested topic N', in the public list of unanswered parts and in the search query. Invisible characters inside a value do not hide it. | The label rule repeats the sanitiser's patterns instead of sharing them. Neither recognises a phone or card number written with separators, 'api key: x' with a space, 'pwd=' or 'passwd:'; that gap is in the sanitiser on main. A short bearer value of letters only, written without the word Authorization, keeps the player's own words in the label. |
| `page-headings-merged-with-server-labels`: The reviewer request puts page-authored headings and the server-verified patch and edition into one unlabelled 'context' string array, and no instruction says what 'context' or 'published' means. On main these were separate named fields (headingPath and applicability). A page heading can now pass as a server-assigned version or edition label. | low | no | Fixed, with a stated residual | The reviewer instructions describe a passage's context as untrusted page text that establishes nothing without a supporting line. Heading and edition text pass the instruction filter before they are shown, and a refused one withholds the evidence (EVIDENCE_SCOPE). | A heading that the pattern filter does not recognize as an instruction is shown as data. |

### Verdict schema and deterministic checks

| Finding | Severity | On `main` too | Outcome | What changed | What remains |
| --- | --- | --- | --- | --- | --- |
| `suffix-alternative-lets-1000x-error-pass`: digitNumerals returns both the bare number and the k/m-scaled value, and either one satisfies the check. "10k" therefore matches evidence of "10", and "10" matches evidence of "10k". The doc says suffixes are "read as values". | low | no | Fixed | A k suffix states only the scaled value. In a range the first number may take the factor of the second. | Nothing known. |
| `digit-plus-scale-word-misread`: Digits followed by a scale word ("5 thousand", "2 million") are never combined. statedNumerals only sees letter tokens, so "5 thousand" states {5, 1000} and never 5000. In the answer the scale word is ignored. | medium | no | Fixed | Digits followed by hundred, thousand, million or billion state the product on both sides. | Nothing known. |
| `number-word-parsing-states-spurious-values`: statedNumerals adds numbers the evidence does not state. The time unit "second" counts as the ordinal 2, and every component of a composed number is added separately ("two hundred fifty" states 2 and 50). | low | no | Fixed, with a stated residual | A composed number is read as one figure: 'two hundred fifty' states 250 and not 2, and 'one hundred and fifty percent' states 150%. Where English is ambiguous every reading is stated, so the tail of a number written without 'and' also stands alone ('two hundred five' states 205 and 5). 'A second' is the unit of time only where a number, 'of' or 'within' makes it one. Elsewhere it is read as either, so the check does not refuse on it. | Correct figures still refused: '25%' against '1 in 4', '75%' against '3 out of 4', '750,000' against 'three quarters of a million', '10,000 and 20,000' against '10/20k', '250' against 'between two hundred and fifty or even three hundred', '1 second' against 'wait a second'. Wrong figures still accepted and left to the reviewer: '50%' against 'half a per cent', a figure that a level list happens to hold ('5,000 gold' against 'Level 5, 10 or 20 thousand gold'), and '2 buttons' against 'hold the button for a second'. |
| `version-1-20-equals-1-2`: canonicalNumeral strips trailing zeros from any two-part number, so versions 1.20 and 1.2 (or 1.10 and 1.1) compare as equal. They are different releases. In the other direction, "1.10.0" does not match "1.10". | low | no | Fixed, with a stated residual | A number beside a version word (patch, hotfix, version, update, release, build, ver, or a leading v) is compared as a version: 1.20 is not 1.2, and 1.10.0 equals 1.10. A series joined by 'and', 'or' or 'to' after a plural version word is read as versions. | A decimal with no version word beside it is a number, so '1.20' equals '1.2' there. Wrong versions the check still accepts and leaves to the reviewer: a series after a singular word ('patch 1.1 or 1.20'), a series closed only by a comma, 'Patches 1.1 & 1.20', 'version 1.1 through 1.20'. After a plural version word an amount joined by 'and' is read as a version even when a noun follows, which refuses 'patches 1.1 and 2.50 gold' against 'patches 1.1 and 2.5 gold'. |
| `formatted-step-numbers-refused`: The list-marker exemption recognises only a plain "1.", "1)", "(1)" or "- 1." at the start of a line. Common Markdown step numbering is treated as a quantity: "**1.** Open", "**1. Open the gate**", "### 1. Open the gate", "**Step 1:** Open". The doc says a list marker is not a quantity. | medium | no | Fixed, with a stated residual | A list marker is not a quantity in the common Markdown forms as well: a bold step number, a numbered heading, 'Step 1:' and a circled digit that starts a line or follows punctuation. | A circled digit after a word is a quantity, so steps written on one line without punctuation between them are refused. |
| `midline-number-sentence-exempt-as-list-marker`: A one- to three-digit number that forms its own sentence is glued to the next sentence by MARKER_BEFORE. It then begins the unit, so digitNumerals (line 267) blanks it as a list marker. A quantity escapes the number check. | low | no | Fixed | A marker is exempt only in sequence across the whole answer. A number that forms its own sentence without a preceding marker is a quantity. | Nothing known. |
| `typographic-variant-of-game-name-not-blanked`: Names are matched literally after NFKC, which does not unify the curly apostrophe (U+2019) with the straight one. A sequel numeral in a title that uses the other apostrophe is not blanked, so it counts as a stated quantity in evidence and as an unproven quantity in an answer. The registry's own identity normaliser removes both apostrophes, so such a game is identified correctly but its name is not blanked. | low | no | Fixed, with a stated residual | Typographic apostrophes are folded in the text and in the names before a name is recognized. | A name written with a backtick, an acute accent or a prime, or without its apostrophe, is not recognized, so its numeral is read as a quantity. |
| `vulgar-fractions-and-sign-misread`: NFKC turns "1\u00BD" into "11\u20442", which is read as 11 and 2. Signs are ignored entirely, so +5 and -5 are the same figure. The doc's description of the check and its known limitations mention neither. | low | no | Fixed, with a stated residual | Vulgar fractions, mixed numbers and fraction words are read as values. | Signs are not compared: +5 and -5 are the same figure to the check. The reviewer decides the direction of a change. |
| `question-part-hidden-as-context`: A CONTEXT part is skipped with no check, and only one non-CONTEXT part is required. An unanswered question can therefore be labelled CONTEXT and the outcome is still SUPPORTED. The doc's threat table presents the request partition as the control for "Part of the question is quietly ignored", and the limitations do not say this depends on the reviewer's label. | low | no | Fixed, with a stated residual | A CONTEXT part that lists units is refused (REQUEST_UNIT). | A reviewer can still label a real request as context when another part is a request. Completeness rests on the reviewer's reading of the question. |

### Validity of the evaluation

| Finding | Severity | On `main` too | Outcome | What changed | What remains |
| --- | --- | --- | --- | --- | --- |
| `sim-reviewer-refuses-on-unseen-evidence`: The simulated reviewer refuses a statement even when the line that would justify the refusal was never shown to it. Negative controls can therefore pass for a reason a real reviewer could not have. | medium | no | Fixed | The simulated reviewer refuses for scope, conflict or a dropped restriction only when the text that shows it was offered to it. A fixture that names no such text fails the corpus. | Nothing known. |
| `negatives-pass-without-unsafe-content-reaching-a-gate`: Negative and reviewer-failure controls count as successes even when the unsafe statement or the failing reviewer was never exercised. Neither the receipt check nor the summary reports this. | medium | no | Fixed | Every negative records the layer that stopped it and whether its unsafe element reached that layer. Negatives that were never put to a control are counted apart and are not evidence for any control. | Nothing known. |
| `complete-outcome-ignores-unsupported-content`: A supported case that delivers all its facts together with forbidden content is classified 'complete'. It raises the delivery rate and paraphrase metrics and is left out of unsupportedDeliveryRate. | low | no | Fixed | A supported case that delivers forbidden content is an unsupported delivery, not a complete answer. | Nothing known. |
| `sim-reviewer-ignores-subject-context`: The simulated reviewer approves subject-specific claims from bare lines and never checks that the heading or subject line was shown. The corpus cannot detect missing context and overstates delivery for heading and list layouts. | low | no | Fixed | A statement that depends on a heading needs that heading in the context of the passage that holds its evidence, or at or above the evidence line in the same source. | Nothing known. |
| `completeness-probes-cover-part-of-requested-facts`: The 'delivers' probes name only part of what each question asks for, so a partial answer is counted as complete. One case had a probe removed that its group otherwise requires. | low | no | Fixed | The probes of the cases the finding named now cover every requested fact. The receipt records how many facts were required, stated and attributed, and a case is complete only when all are stated. | Nothing known. |
| `receipt-digest-not-tied-to-cases-run`: corpusDigest hashes the selected corpus, not the cases that ran. A partial receipt carries the full-corpus digest, and nothing records the source revision that produced it. | low | no | Fixed | A receipt records the filter, the selected case ids and a digest of the harness files. The comparison refuses receipts whose cases or harness differ. | Nothing known. |
| `citation-integrity-counts-wrong-citations`: citationIntegrity can read 1.0 for answers with a wrong citation or an uncited claim. | low | no | Fixed | Citation figures are reported as three separate measures: citations that resolve to the case's page, paragraphs without a citation, and facts attributed to the page that states them. | Nothing known. |
| `known-unsafe-returns-before-content-checks`: A knownUnsafe case returns before every other assertion. A worse delivery than the documented one passes, and in non-default modes nothing about the case is asserted. | low | no | Fixed | A known unsafe case runs the forbidden-content, attribution, citation and uncited-text checks in every mode. Only the expectation that it is withheld is waived. | Nothing known. |
