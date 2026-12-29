/**
 * Why a request was refused or could not finish, in plain words. The CLI prints this next to the code.
 * Scripts read the code. A code without an entry here is printed alone.
 */
const EXPLANATIONS = Object.freeze({
  LIVE_VALIDATION_SOURCE_INVALID: '--source takes local, commit, main or one full 40-character commit SHA.',
  LIVE_VALIDATION_SOURCE_WITH_PR: 'Choose one source: --pr for a pull request, or --source without --pr and --commit-sha.',
  LIVE_VALIDATION_SOURCE_PAID_FORBIDDEN: 'A paid run on this computer needs --pr and a plan made for that PR, because it brings a provider key here. '
    + 'A commit without a PR can be paid only with --target railway, where the key stays in the provider guard. Uncommitted work is never paid.',
  LIVE_VALIDATION_SOURCE_PR_BOUND: 'These belong to one specific PR and need --pr: gaming-coordinated-1631, core-context-preservation, core-context-diagnostic, '
    + 'core-replacement-authority and the --gaming-version options.',
  LIVE_VALIDATION_SOURCE_UNAVAILABLE: 'GitHub did not return this commit of pbjustin/Arcanos. Check your connection, and that a SHA is complete and pushed.',
  LIVE_VALIDATION_SOURCE_FOREIGN: 'GitHub knows this commit, but it is neither in main nor the newest one of a branch of pbjustin/Arcanos. It can come from a fork, so it is not run. '
    + 'If it is an older commit of a branch, check it out here and use --source commit.',
  LIVE_VALIDATION_SOURCE_NOT_ON_GITHUB: 'Railway builds a commit from GitHub, so uncommitted or unpushed work stays on this computer. Use --target local, or commit and push first.',
  LIVE_VALIDATION_SNAPSHOT_CONFLICTED: 'The checkout has an unfinished merge. Resolve it first, because its files have no single content.',
  LIVE_VALIDATION_SNAPSHOT_SECRET_FOUND: 'A changed file contains what looks like a credential, so no copy was made. Remove it, or mark it as an example.',
  LIVE_VALIDATION_SNAPSHOT_UNSTABLE: 'Files changed while the snapshot was taken. Repeat the command when they are saved.',
  LIVE_VALIDATION_SNAPSHOT_CANDIDATE_CONFLICT: '--source local makes its own copy of the uncommitted work, so --candidate-dir cannot name another one.',
  LIVE_VALIDATION_UNIVERSAL_ARGUMENT_INVALID: 'An option is unknown, repeated, without its value or not possible together with the others. docs/LIVE_VALIDATION.md shows every combination.',
  LIVE_VALIDATION_SELECTION_INVALID: 'A domain or profile is unknown, or these cannot be selected together. docs/LIVE_VALIDATION.md lists them.',
  LIVE_VALIDATION_SUITE_UNKNOWN: 'There is no suite with this name. docs/LIVE_VALIDATION.md describes the suites that exist.',
  LIVE_VALIDATION_SUITE_PROVIDER_FREE: 'A suite never calls a provider, so there is nothing to authorize or to rehearse. Use --profile for that.',
  LIVE_VALIDATION_SUITE_SELECTION_CONFLICT: 'Use --suite alone. --domain and --profile select other checks.',
  LIVE_VALIDATION_RESOURCE_UNAVAILABLE: 'A selected check needs a disposable service that could not be started here. The report names it and the reason.',
  LIVE_VALIDATION_RAILWAY_DEFERRED: 'Railway runs need exactly one registered hosted profile or suite. Name it with --suite, --profile or --domain.',
  LIVE_VALIDATION_CANDIDATE_CHANGED: 'The checked-out code changed during the run. Evidence from after that point belongs to no selected commit, so the run does not count.',
  LIVE_VALIDATION_CANDIDATE_SHA_MISMATCH: 'The candidate directory is not a clean checkout of the selected commit.',
  LIVE_VALIDATION_OFFLINE_GATE_FAILED: 'At least one mandatory check failed.',
  LIVE_VALIDATION_OFFLINE_GATE_BLOCKED: 'At least one mandatory check gave no valid result.',
  LIVE_VALIDATION_OFFLINE_INCOMPLETE: 'At least one mandatory check did not run, so the result is incomplete.',
  LIVE_VALIDATION_REHEARSAL_FAILED: 'The checks passed, but a rehearsal did not.',
  LIVE_VALIDATION_EXECUTION_FAILED: 'The paid run ended, but at least one profile did not pass.',
  LIVE_VALIDATION_EXECUTION_INCOMPLETE: 'A domain or profile that you selected did not run. The report names the reason.',
  LIVE_VALIDATION_LOCAL_BUILD_MISMATCH: 'The files of --candidate-dir are not exactly the selected commit and its own build. Check it out with core.autocrlf=false and build it with RAILWAY_GIT_COMMIT_SHA set to its commit, or leave the option out.',
  LIVE_VALIDATION_REPORT_DESTINATION_OCCUPIED: 'The evidence directory already contains a result or a candidate. Nothing in it was changed. Name another one with --evidence-dir.',
  LIVE_VALIDATION_RESOURCE_CLEANUP_FAILED: 'A disposable service could not be proven stopped. The report names it.',
  LIVE_VALIDATION_CANCELLED: 'The run was cancelled.'
});

/** `more` adds the explanations of another part, such as the hosted runs. */
export function explainValidationCode(code, detail, more = {}) {
  const text = EXPLANATIONS[code] ?? more[code];
  return text && detail ? `${text} (${detail})` : text;
}
