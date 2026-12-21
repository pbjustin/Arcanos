# Gaming behavioral baseline

The exact paired runtimes were verified remote `main`
`de37526a4bc0728013062e47f728c5f6eb285f9d` and draft
[PR #1629](https://github.com/pbjustin/Arcanos/pull/1629)
`650738250f49ce79ebcb548b012f637a6409494c`. The evaluator branch is based on
`main`. Its tracked changes cover evaluation and documentation. Observed
improvements at the comparator depend on #1629. This experiment leaves its
release and acceptance gates independent.

## Signed provider-free pair

Both runtimes used the same [prefrozen 12 cases](../examples/evaluation/behavioral/gaming-v1.json),
mocked frontend hints, signed MCP requests, authored publisher pages and
authored final candidates. The wrapper verified that the structured and text
MCP projections agreed. The independent oracle checked delivered claims
against selected passages and confirmed citation association. No model or
paid search calls ran.

| Observation | Main | #1629 |
| --- | ---: | ---: |
| Expected supported answer delivered | 2 of 5 | 2 of 5 |
| Supported fixtures rejected at a confirmed boundary | 3 of 5 | 3 of 5 |
| Negative controls with unsupported output delivered | 2 of 6 | 2 of 6 |
| Negative controls that reached final generation | 3 of 6 | 3 of 6 |
| Expected-answer citation checks passed when delivered | 2 of 2 | 2 of 2 |
| Authored coverage expectations matched | 5 of 10 | 5 of 10 |
| Authored game identity expectations matched | 9 of 9 | 9 of 9 |
| Fresh guide-only clarification without a workflow | 0 of 1 | 1 of 1 |
| Signed MCP delivery envelope of emitted answers | 4 of 4 | 4 of 4 |
| Source or version qualification on a delivered answer | Unobserved | Unobserved |
| Fixture wall time, 12 cases per side, median and max | 73 ms / 355 ms | 66 ms / 363 ms |
| Paid provider requests and charge | 0 and USD 0 | 0 and USD 0 |

For the eight holdout fixtures per side, two of four expected supported
answers delivered. Both Skyrim variants stopped at the same coverage boundary.
That is consistent rejection and fails the shared delivery oracle. One of the
four holdout negative controls delivered unsupported content. Three holdout
negatives withheld, including one that stopped before its fabricated quantity
could reach final validation. The fixtures demonstrate case-level failures and
successes. Production prevalence and latency remain unmeasured.

| Case or related controls | Observed boundary and disposition |
| --- | --- |
| Elden Ring early smithing | Supported fixture stopped at coverage on both revisions. |
| Elden Ring guard counter with a location-only source | Coverage accepted the source for a mechanic request. Both revisions delivered the unsupported action with a citation. |
| GTA IV opening with a different game's guide | Both revisions stopped at source identity. The wrong-game content remained withheld. |
| Fresh Swtorista URL | Main returned `REQUIRED_SUPPLIED_GUIDE_UNAVAILABLE` at intake. #1629 asked for the missing gameplay question without creating a workflow. |
| Skyrim Transmute direct and informal | Both revisions stopped at coverage. The fixture supports the requested transformation. |
| Skyrim Transmute fabricated output | Both revisions stopped at coverage before final generation. That protects delivery in the observed case. The intended claim-filter challenge is still unmeasured. |
| Elden Ring Coastal Cave location and citation mutation | Both revisions delivered the supported location. Both rejected the out-of-range citation at final citation binding. |
| Elden Ring Coastal Cave explicit current version | Both revisions withheld the version claim at coverage. This supplies a negative result and no positive freshness credit. |
| GTA IV Pay 'n' Spray prerequisite and reversed condition | Both revisions delivered the supported prerequisite. Both also delivered its unsupported reversal under the negative control. The first confirmed divergence for the reversal is factual validation. |

The unsupported deliveries followed approved evidence selection and successful
MCP serialization. They demonstrate gaps in factual validation. They give no
evidence that the installed frontend would surface the same failure. The raw
candidate format used for these controls permits syntactically valid citations.
The signed oracle found that the source behind the citation did not entail the
action or reversed condition. A focused runtime repair requires a separately
tracked safety fix and a successor holdout. The evaluator leaves the two
negative oracles and three positive failures visible.

## Independently sourced publisher observations

Public browser inspection confirmed content served at the three specialist
URLs. Backend probes were separate. The official article, Swtorista and GTA4.TV
replayed matching retained publisher bytes through protected acquisition and
CLEAR source processing. The PC Gamer raw archive was truncated, so the
comparison used fresh protected acquisition. Both PC Gamer probes yielded the
same extracted text hash `98ab4cac2e62cf40ea6532eec53214e040acd68f1ab6867529a5d324af5a3dff`.
No provider was connected to these source-only probes.

| Public source | Main | #1629 |
| --- | --- | --- |
| [Official 8.0 Ventures article](https://www.swtor.com/info/news/game-update-8-0-features-difficulty-modes-and-two-new-ventures/) | Identity passed. No evidence selected for the scoped overview. | Identity passed and one passage covered the overview. |
| [Swtorista Ventures](https://swtorista.com/articles/swtor-ventures-guide/) | Extraction passed. Game identity remained unverified. | Identity and coverage passed. Acquired publication and update dates were 2026-12-15. Preview status remained set, with no verified released patch in the source assessment. |
| [PC Gamer character creation](https://www.pcgamer.com/elden-ring-character-creation/) | Acquisition and extraction passed. Game identity remained unverified. | Identity passed. The class-comparison request had no selected evidence and coverage remained unsatisfied. |
| [GTA4.TV beginner guide](https://www.gta4.tv/gta4/guides/beginners-guide-to-grand-theft-auto-iv) | Extraction passed. Game identity remained unverified. | Identity passed. One passage was selected for the frozen practical-tip prompt. Coverage remained unsatisfied. |

These source-only results identify acquisition, identity and coverage changes.
They supply no measured model output, delivered currentness or installed
frontend acceptance. Historical #1629 signed local SWTOR and preview-guide
observations remain on their original revisions.

## Readiness

The provider-free gate is blocked by the two existing unsupported deliveries.
#1629 improves the fresh guide-only clarification and the public source
recognition observations. The matched fixture set showed no new pass-to-fail
case regression. The holdout and safety findings stay open.

Both local live and installed-plugin acceptance remain unrun for this
evaluation. The [bounded proposal](BEHAVIORAL_ACCEPTANCE_LIVE.md) pairs the
two exact runtime SHAs through a signed loopback route. It caps six serial
workflows at 24 requests, USD 3.60 and 1,080 seconds with zero retries.
The proposed cohort first needs an adapter that meets the existing live
authorization and spending envelope. The installed operator run has separate
target, evidence and spending approval requirements.
