# Gaming evidence delivery integration for PR #1631

[PR #1631](https://github.com/pbjustin/Arcanos/pull/1631) integrates the
CLEAR v11 and qualified delivery work in
[PR #1629](https://github.com/pbjustin/Arcanos/pull/1629) and the frozen
evaluation in [PR #1630](https://github.com/pbjustin/Arcanos/pull/1630). The
integrated line starts from #1631 at
`a1422b23358671b1ac948aa347537b504e52571f`, which already contained #1629 at
`650738250f49ce79ebcb548b012f637a6409494c`. It merges #1629 at
`b7285fc127f7dbe4928cffff7df60ab45075618c` and #1630 at
`7a8054547a408abf7bb00b76a9de9c8178cdd24c`. Its last runtime change is
`3f69f9c4a1a5af2584b707183b5c53d4068f76db`, which withholds unassessed build
and meta statements. `456a9929f791a3088cddec8d69c232a648ce7fdc` converts one
more test suite; later commits change only documentation and evaluation
overlays. The Gaming retrieval policy's native preview semantic digest was
recalculated for this combination.

## Evidence and answer validation

| Request or failure | Cause | Combined behavior |
| --- | --- | --- |
| Execute a named mechanic | Acquired evidence satisfied coverage even when the draft changed the documented action or order. | The closed Gameplay selection contains the intact, attributable sequence with prerequisites and timing. The model selects a complete sequence. Backend rendering and Trinity honesty checks validate the resulting cited answer. |
| Give an action subject to a necessary condition | The legacy claim matcher could overlook rewrites of the action or purpose, including passive and split clauses. | The existing evidence-claim catalog binds the condition and action to the same selected record and purpose. This also keeps a relevant adjacent restriction attached. A missing or conflicting prerequisite blocks the affected instruction. |
| Upgrade a weapon early in Elden Ring | The timing phrase fell outside the typed request and generic matching missed the armament terminology. | An early upgrade requires independent support for the upgrade action and its early availability. The source keeps the access timing attached to its method. |
| Convert iron ore with Skyrim Transmute Mineral Ore | Contiguous conditions excluded the direct answer, and contextual clauses added irrelevant requirements to the conversational variant. | The named mechanic and stated input bind to the documented output. The attached silver-ore priority stays visible. A competing result or a passage about a different input cannot establish this claim. |
| Broad PC Gamer and GTA4.TV guides | Introductory player context and introductory phrasing could turn into extra required topics. | The retained PC Gamer extraction and protected replay of the retained GTA4.TV bytes established identity and coverage. PC Gamer's retained raw capture was incomplete. Both results measure evidence selection. |
| SWTOR overview and Swtorista follow-up | Qualification and citations come from the acquired, selected passages. | The captured public replay delivered the official overview with documented 8.0 scope. Swtorista delivered its documented preview with source dates and released-version compatibility left unverified. A fresh URL without a question requested clarification. |
| Ordinary guide question without a dedicated contract | Model prose was compared with evidence sentence by sentence, so a supported answer could be withheld for its wording. | The model selects eligible acquired passages from a closed catalog or states typed facts that the backend compares with the passage's own facts. The backend prints the selected passages with their citations. A part the passages do not answer is named in a notice; when no part is answered, nothing is delivered. |

For identified execution requests, the closed selector requires one complete,
unambiguous acquired sequence. It withholds delivery when the sequence depends
on a split structured field or cannot be associated with the referenced
mechanic. Conditioned actions need a selected passage binding the necessary
condition to the intended result. Paraphrased questions can reach these
selectors. Final delivery uses the bound evidence and its citations. Unknown
applicability still needs its source-specific qualification, and an explicit
currentness requirement still needs independent current-version support. The
[Gaming guide assistance](GAMING_GUIDE_ASSISTANCE.md) contract describes the
resulting presentation and authority checks.

## Frozen behavioral acceptance

Six frozen corpora were replayed provider-free with one replay adapter,
digest `6ca8336cbcd26d6aafe02b8d5bafcdd9ab64a2512f8a4b3181334543564a95b4`
over four files. The candidate is the integrated runtime `456a992`. The
baseline is `main` `de37526a4bc0728013062e47f728c5f6eb285f9d` with the same
adapter and corpora laid over its runtime. Each receipt names its runtime
commit and adapter digest, and the reporter refuses to compare receipts made
by different replay code.

| Corpus | Rows | Supported delivered, `main` | Supported delivered, integrated | Unsupported delivered, `main` | Unsupported delivered, integrated | Rows improved | Rows regressed |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| v1 | 12 | 2/5 | 5/5 | 2/6 | 0/6 | 7 | 0 |
| v2 | 27 | 2/12 | 12/12 | 3/14 | 0/14 | 19 | 0 |
| v3 | 20 | 3/11 | 11/11 | 1/9 | 0/9 | 15 | 0 |
| v4 | 12 | 1/7 | 7/7 | 1/5 | 0/5 | 10 | 0 |
| v5 | 7 | 0/4 | 4/4 | 0/3 | 0/3 | 5 | 0 |
| v6 | 22 | 5/13 | 11/13 | 2/9 | 0/9 | 9 | 0 |

The six corpora hold 100 rows but 67 distinct cases, because a promoted
holdout reappears as regression. Across the rows, supported delivery rose
from 13/52 to 50/52 and unsupported delivery fell from 9/46 to 0/46. The v2
to v5 cases were seen while the runtime changes were developed. The sixth
corpus was frozen before its first replay, which delivered 6 of its 8 new
supported holdout rows; see the
[corpus history](BEHAVIORAL_ACCEPTANCE.md#corpus-history).

No corpus shows a row regression or a safety failure. The reporter's status
is `no_observed_regression` for v1, `blocked` for v2 to v5 and `incomplete`
for v6. Each blocking row is a negative withheld at coverage although its
oracle expected it to reach the final check. That outcome is safe, but the
final check was not exercised. Two v6 control pairs were not observed in
their declared shape. Two supported v6 holdout rows are withheld by both
runtimes: the evidence filter does not offer a refuelling sentence, and a
filler word becomes a required request term. These results replace an
earlier replay of the original v1 archive at
`3a428c362657d2bccd1ec37891dac1c6292d839c` against the previous combination.

The [successor regression map](../examples/live-validation/gaming-1631-successor-regressions.json)
promotes diagnosed cases without editing the frozen archive. The
[coordinated live proposal](../examples/live-validation/gaming-coordinated-1631.proposal.json)
adds a separately selected Minecraft holdout and names the heads above. The
[paired live proposal](BEHAVIORAL_ACCEPTANCE_LIVE.md) is bound to `main` and
`456a992`. Neither proposal has been executed. Paid execution requires a
runtime-specific digest, a reviewed executor using the existing admission and
spending safeguards, and operator approval. Installed-plugin acceptance is a
separate check.

## Merge order

Do not merge #1629 on its own or ahead of #1631. On its own, #1629 still
delivers statements that no check assessed, as `main` does. In the
independent review its head `e46ceb19` delivered 11 of the 37 frozen
unsupported answers, against 7 for `main`. #1631 is the change that withholds
them, so the two land as one unit. The simplest way is to merge #1631, which
has the #1629 and #1630 heads above as merge parents, and to close #1629 and
#1630 as included. If the reviewers want separate merges, keep Gaming
deployment paused from the #1629 merge until #1631 is merged. #1630 changes
only the evaluation, so its position does not change any answer.

A squash merge of #1631 delivers the same tree without that ancestry, and the
other two then close by hand. If either of the other two is squash-merged
first, #1631 needs a reconciliation merge with the new `main`, a refreshed
native preview pin if guarded source changed, and a rerun of the Gaming suites
and the six replays on the refreshed head. The method belongs to the
reviewers. The constraint on #1629 holds whichever they choose.

The [implementation and acceptance report](audits/gaming/2026-12-19/review-implementation/arcanos-claude-implementation-and-acceptance-report.md)
traces each finding of the independent review to its commits and tests, and
records the validation performed and what remains open. The
[remaining-limitations closeout](audits/gaming/2026-12-20/remaining-limitations/arcanos-claude-remaining-limitations-closeout.md)
records the later work on those open limitations and the decisions still
needed.

The [CLEAR v11 rollout and rollback procedure](GAMING_GUIDE_ASSISTANCE.md)
continues to govern any eventual deployment. Plan the Gaming write pause,
queue drain and compatible rollback reader separately. This integration does
not authorize those operations or an installed-plugin instruction update.
