# Review of the earlier semantic evidence judge branch

Recorded 21 December 2026. This file reviews the branch
`claude/moved-session-87fcmm` at tip
`58b871501d25787d49c70ae501ac2f0a407fe3fa`: 19 commits that are not on `main`,
with merge-base `0a047a970ef2aca43a76c17b49289d8c82d9958e`. The review was
read-only, at base revision `10f9aa677`. The candidate, which is the change
this evidence set belongs to, keeps several of the branch's design principles
and rebuilds three of its test and measurement ideas in another form. It
takes none of the branch's code, tests or fixtures, and it does not make the
check the branch was built for.

The branch was not merged, rebased or cherry-picked. No commit of it is in the
candidate's history. It remains on the remote at its tip, as read from the
local remote-tracking reference.

## What the branch holds

- A judge named `gaming-evidence-judge/v2`. Its job is to decide, before an
  answer is written, whether one acquired passage supports an answer to the
  question. It replies `yes`, `no` or `partial`, and for `yes` and `partial`
  it copies the sentence it relied on. Only an accepted `yes` may reach the
  answer step.
- A transport that takes the model call as a parameter, a judge that replays
  recorded verdicts, a labelled evaluation set built from the frozen test
  corpora, and a report of where the wording rules and a judge disagree.
  No model is bound and no delivery path calls any of it.
- A design note in `docs/GAMING_GUIDE_ASSISTANCE.md` that says which wording
  rules the judge should replace and which checks stay in code.
- Separate work: new readings that prove a page's game, a Railway promotion
  check for the Gaming CLEAR policy version (CLEAR is the backend's assessment
  of sources and evidence), more wording rules, a report of where each negative
  test case stopped, and wording for `AGENTS.md` and the Gaming plugin.

## What main already had

- A judge named `gaming-evidence-judge/v1`, in
  `src/services/gamingEvidenceJudge.ts`. Its job is to decide, after an answer
  is written, whether each statement is supported by the passages it cites.
- One request on the routine audit model, no retries, eight seconds, and an
  approval bound to the exact answer and evidence. It ran only when
  `ARCANOS_GAMING_EVIDENCE_JUDGE=required` was set, and only for evidence that
  the word-overlap measure had already accepted.
- Verdicts had to repeat the answer's text in order and quote the evidence
  byte for byte.

`main` and the branch therefore each carry a different judge under nearly the
same name. The one on `main` reviews a finished answer. The one on the branch
screens a passage before there is an answer.

## Decision for each piece

The rows follow the review's preservation table. ADAPT means use after changes,
PORT means bring over as it is, and SKIP means leave.

| Piece | Call in the review | What the candidate does | Where |
| --- | --- | --- | --- |
| `src/shared/gaming/gamingEvidenceJudgeCore.ts`: one-passage request, strict reply parser, normalized match of the relied sentence | ADAPT | Not carried forward. No model judges a passage for relevance before generation. An eligible request that word overlap cannot serve is sent to the semantic lane, where the answer is written from whole records and then reviewed. The reviewer quotes no evidence, so no evidence quote is matched, exactly or normalized: it returns identifiers of evidence lines that the backend issued. The only text it repeats is the player's question, in parts, which the backend compares word by word. | `routeToSemanticLane` in `src/services/gamingHybridKnowledge.ts`; `gamingClaimSupportPending` in `src/shared/gaming/gamingSemanticLane.ts`; `assessSemanticEvidenceVerdict` in `src/shared/evidence/semanticEvidence.ts` |
| `src/services/gamingEvidenceJudgeTransport.ts` | SKIP | Not carried forward. The provider module from `main` is kept, and its only change is that the caller names the output format. | `requestGamingJudge` in `src/services/gamingJudgeProvider.ts` |
| Recorded judge, `createRecordedGamingEvidenceJudge` | ADAPT | Carried forward in another form. A simulated reviewer in the tests turns readings written by the fixture's author into verdicts, and the real request and checking code handles them. It is test code only. A statement that a reading leaves out is a fixture error, not a `no`. A test that gives no reading at all gets a reviewer that supports every statement except the control. | `judgeAuthoredReading` in `tests/testUtils/gamingSemanticJudgeModel.ts`; `judgeStubbedGamingAnswer` in `tests/testUtils/gamingJudgedGeneration.ts` |
| Evaluation set and scoring, `buildGamingEvidenceJudgeEvalSet` and `scoreGamingEvidenceJudge` | ADAPT | Not carried forward. The labelled passage items (129 by the branch's count) and their scoring are absent. The candidate has its own authored corpus of whole requests, which counts unsupported deliveries but does not score a judge on passages. | Absent. The other corpus is `tests/testUtils/gamingSemanticInvarianceCorpus.ts` |
| `compareGamingEvidenceJudgeWithRules` | PORT | Carried forward in another form. The new script compares the outcome of whole requests between two or more replays of one corpus, for example `legacy` against the default mode. It does not compare verdicts passage by passage, which is what the branch's function does. | `compareSemanticCorpus` in `scripts/evaluation/gaming-semantic-corpus.mjs` |
| `tests/fixtures/gaming-evidence-judge/recorded-verdicts.json` | ADAPT | Not carried forward. The file and its seven labelled verdicts are not in the working tree. | Absent. Its two questions were already in `examples/evaluation/behavioral/gaming-v6.json` on `main` |
| `tests/gaming-evidence-judge.test.ts`, `-core.test.ts`, `-transport.test.ts` | ADAPT | Not carried forward. The file with the first name is the one from `main`, changed for the candidate's own contract. The other two do not exist. | Absent, because the code they test is absent |
| `tests/gaming-ordinary-wording-support.test.ts` | ADAPT | Not carried forward. The file does not exist, and no candidate test was found to take over its cases. Its ferry sentence also appears in a reading for a frozen v6 case, which was already on `main`. | Absent. `tests/gaming-block-passage-catalog.test.ts` on `main` has similar cases; the reading is in `tests/testUtils/gamingBehavioralReadings.ts` |
| `src/shared/gaming/gamingRetrievalPolicy.ts` changes of `1c1cac637` | SKIP | Not carried forward. The candidate does not change this file. | Absent |
| `tests/gaming-negative-control-stage-coverage.test.ts` | ADAPT | Not carried forward. No test drives the frozen negative cases to the final check under the request of their supported counterpart. Three of the four cases it used have an authored reading for the simulated reviewer. For its new corpus, the candidate names the stage at which some negative cases must stop. | Absent. The readings are in `tests/testUtils/gamingBehavioralReadings.ts`; the related field is `stopsAt` in `tests/testUtils/gamingSemanticCorpusTypes.ts` |
| `scripts/evaluation/behavioral.mjs` and its test (`4d11f6ffc`): `stoppedAt` and `intendedStage` | ADAPT | Carried forward in another form, for the new corpus only. Each case records the layer where it ended and whether its unsafe element was put to the test. The report for the frozen corpora v1 to v6 did not gain the branch's fields: the candidate only adds two files to its replay-code digest. | `layer` and `exercised` in `tests/gaming-semantic-invariance.integration.test.ts`; `negativesByLayer` in `scripts/evaluation/gaming-semantic-corpus.mjs` |
| `gamingAcquiredIdentity.ts`, `gamingClearSource.ts` and test (`35f2042ca`): welcome line and coverage sentence | ADAPT | Left for a separate change. Neither reading is in the candidate. Its own edit to `gamingClearSource.ts` is about titles, headings and body subjects that join "Classic" to another modifier. | Absent. `gamingAcquiredIdentity.ts` is unchanged |
| Design note in the branch's `docs/GAMING_GUIDE_ASSISTANCE.md` | ADAPT | Carried forward in another form. The candidate has its own contract document with a different placement for the review. It does not cite the branch. | `docs/GAMING_SEMANTIC_EVIDENCE_VALIDATION.md` |
| Closeout report and audit README | PORT | Not carried forward. The closeout report exists only on the branch, and the README under `docs/audits/gaming/2026-12-20/remaining-limitations/` is unchanged from `main`. | Absent |
| `AGENTS.md` and `integrations/arcanos-gaming/README.md` (`c2a1e72e7`) | SKIP | Not carried forward. The candidate changes neither file. | Absent. It is a policy change for the owner |

The review placed the Railway promotion check (`5cda3d8be`, `c4879ddeb`)
outside its table. It is not in the candidate either: no workflow file,
`docs/CI_CD.md` or `docs/RAILWAY_DEPLOYMENT.md` is changed, and
`scripts/railway-gaming-clear-rollout-guard.mjs` does not exist. As written on
the branch it approves policy `v10`, while the code on both sides is at `v11`.

## Design decisions taken from the branch

| Principle on the branch | Candidate | Where it is stated or enforced |
| --- | --- | --- |
| Meaning, not a wording rule, decides support, and no new wording rule of that kind is added | Followed for reviewed prose. Unreviewed prose and the closed renderers, which print acquired passages or typed facts, still use the wording rules. | "What it replaces" and "Delivery lanes" in the design document; `gamingRetrievalPolicy.ts` is unchanged |
| A wording rule whose job is transferred is deleted in the same change, not kept as a fallback or second gate | Not followed. See the paragraphs below. | "Modes and rollback" in the design document; `migration-ledger.json` |
| Nothing is removed until the judge is scored and approved | Followed for deletion. The reviewer nevertheless decides reviewed prose by default, although no live reviewer has been measured. The operator can set `legacy`. | `gamingEvidenceValidationMode` in `src/services/gamingEvidenceJudge.ts` |
| Wrong-game checks stay as safeguards that a reviewer cannot override | Followed. Identity is decided before the review and assessed again at delivery. One ambiguous "Classic" wording changed from wrong game to unverified game, and both are rejected. | `scope` in `src/services/gamingEvidenceJudge.ts`; `assessGamingClearSourceIdentity` in `src/shared/gaming/gamingClearSource.ts` |
| A passage whose source has an identity conflict, an unverified game or unverified provenance is not reviewed | Followed. No review is prepared unless identity, security and provenance are all verified, and a rejected source assessment leaves no evidence to show. | `scope`, as above; `buildGamingJudgeEvidence` in `src/shared/gaming/gamingJudgeEvidence.ts` |
| Instruction filtering, material conflicts, applicability, freshness, citations and qualifications stay in code | Followed. | "Evidence admission" and "Deterministic checks" in the design document |
| A failed, late or malformed reply is never support and is never retried | Followed. The answer is withheld. | `judgeGamingAnswer` in `src/services/gamingEvidenceJudge.ts`; `maxRetries: 0` in `src/services/gamingJudgeProvider.ts` |
| No new model authority: a model needs a server-owned role | Followed. The review uses the existing routine audit role, as the judge on `main` did. | `getClearAuditModel` in `src/services/gamingJudgeProvider.ts` |
| The local GPT-OSS runtime is not bound | Followed. The Gaming service files, the Gaming shared files and the shared evidence contract do not mention it. | `src/services/gamingJudgeProvider.ts` |

On the deletion principle, the exact state is this. The candidate deletes no
wording rule. Every rule that the branch's note names for deletion and that
exists on `main` is still defined. The other named rule, `countedImperative`,
was only ever on the branch.

`inventory-summary.json` lists 475 validators that rest wholly or partly on
wording: 419 of the base revision in the Gaming code and 56 in the shared Trinity
pipeline. In its count, 49 are skipped when the prose is reviewed and 71 only
choose the lane for an eligible request. Another 238 act before the lanes divide,
74 still apply in the semantic lane, 38 apply only in closed renderers, and 5 are
not reached. In the default mode the skipped rules
still decide prose whose evidence the reviewer cannot be shown, and under
`legacy` they decide all model prose. That is the fallback the branch argued
against. The design document calls it temporary and states a removal
condition.

## Open points the review raised

1. Placement: answered. The review comes after generation. For an eligible
   request, evidence that fails only the word-overlap measure is treated as
   pending and no longer refused.
2. Deletion list against current use: partly open. The migration ledger
   classifies each of those 475 validators, but nothing on the list is
   deleted, and `gamingJudgeEvidence.ts` still imports
   `gamingAttributableClaimText`.
3. Names: partly open. The contract is now `gaming-semantic-evidence/v1`, but
   the service file, the setting and the log events keep the "evidence judge"
   name. `gaming-judge-v2.claims.json` and its replay script keep the older
   verdict format.
4. False approvals: partly open. A control statement and a check of figures
   written in digits were added. Each supported statement must still name its
   evidence, now by line identifier instead of by quote. A wrong approval of
   one statement with valid identifiers and matching numbers is still
   delivered.
5. Accuracy: open. Only authored fixtures and a simulated reviewer were used.
   No live reviewer has been measured.
6. Cost and authorization: partly open. There is one review request for each
   reviewed answer, within the existing eight seconds and 2,048 output tokens.
   The existing Gaming live validation profiles still do not authorize it and
   run in `legacy` mode.
7. Who reports insufficient evidence: answered. `INSUFFICIENT_EVIDENCE` is a
   verdict of the reviewer. `NOT_ASSESSED` and `UNAVAILABLE` are statuses that
   only the server sets.
8. Delivery: decided, with no change to the public contract. In hybrid v2 a
   reviewer outage and an unsupported answer share `INVALID_GENERATED_ANSWER`,
   and only log events tell them apart. Supported statements are not delivered
   alone; the design document leaves partial delivery to a later, approved
   change.
9. Points the review did not confirm: open. In particular, no test of the
   branch was run against `main` or the candidate for this record.

Capture boundary: read-only inspection of the two revisions and of the candidate working tree. Nothing was executed against a provider, database or deployed service.
