# Gaming language simplification evidence

Captured 15 December 2026 for [draft PR #1627](https://github.com/pbjustin/Arcanos/pull/1627). This directory is a historical provider-free assessment. The [Gaming guide](../../../../GAMING_GUIDE_ASSISTANCE.md) governs current behavior. Preserve this snapshot when adding future results.

- The [simplification report](ARCANOS_GAMING_LANGUAGE_RULE_SIMPLIFICATION_REPORT.md) contains the checked revisions, architecture, test results, limitations and inventory justification tables.
- The [inventory](inventory.csv) pairs original and final source coordinates with a classification and justification ID. Rows for calls and prompt roles are counted separately from language expressions.
- The [case comparison](comparison.csv) records baseline, first exposure and post-fix replay outcomes for each of 50 synthetic cases. The blind column refers to the respective panel’s first exposure. A path of `before_generation` means no inference stage ran.

Only local provider-free tests and the draft PR update were performed for this work. No installed plugin change, live inference or deployment was performed.
