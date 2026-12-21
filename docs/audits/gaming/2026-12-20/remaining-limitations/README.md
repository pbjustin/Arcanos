# Gaming remaining-limitations closeout

Captured 20 December 2026 for draft PRs
[#1629](https://github.com/pbjustin/Arcanos/pull/1629) and
[#1631](https://github.com/pbjustin/Arcanos/pull/1631). This directory is a
historical, provider-free record of the work on the limitations that the
[implementation and acceptance report](../../2026-12-19/review-implementation/arcanos-claude-implementation-and-acceptance-report.md)
left open. The [Gaming guide](../../../../GAMING_GUIDE_ASSISTANCE.md) governs
current behavior, and the [integration note](../../../../GAMING_1631_INTEGRATION.md)
governs the merge plan. Preserve this snapshot when adding later results.

- The [block-text test changes](block-text-test-changes.md) record how the
  passage catalog reads block text after the heading extraction fix (review
  finding R8): every test expectation that changed and why the earlier one
  became invalid, the tests that pass without a change, and the evidence that
  the delivered gameplay facts, their order and their citations are kept.
- The [replay receipts](receipts/README.md) hold new provider-free receipts of
  the six frozen corpora for `main`, the head of #1631 and the corrected
  candidate, all made with the same replay adapter, with the totals for each
  runtime and their comparison.

Only local provider-free checks were performed. No PR branch, merge,
deployment, Railway setting, installed plugin or production setting was
changed, and no live inference or paid provider call was made.
