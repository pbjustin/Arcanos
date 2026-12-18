# Behavioral acceptance

Gaming is the first domain. The evaluation checks what reaches the player across
the delivery path. Its observations can distinguish a source rejection, a usable
answer that was withheld, and an unsupported claim that reached delivery.
Use the [parity audit](GAMING_BEHAVIORAL_PARITY_AUDIT.md) when choosing a target and
the [live runbook](BEHAVIORAL_ACCEPTANCE_LIVE.md) for separately approved runs.

## Cases and execution tiers

The [Gaming corpus](../examples/evaluation/behavioral/gaming-v1.json) has 12
provider-free cases and six proposed live cases. It separates development
(2 provider-free), historical regression (2 provider-free and 4 proposed live),
and holdout (8 provider-free and 2 proposed live). Freeze commit
`5bdd21313ccc016e477484056519266a36f70a1e` preceded replay.
The [freeze](../examples/evaluation/behavioral/gaming-v1.freeze.json) binds
all inputs and oracles and separately fingerprints the holdout. The public
holdout was unseen by the runtime implementations under comparison. For future
release decisions with a blinded holdout, use a reviewer-owned copy and the
existing [private holdout protocol](BACKEND_EVALUATION.md#datasets-and-eligibility).
If a holdout motivates a fix, promote it to regression and freeze a successor.
Reclassifying or replacing cases gives a new digest and requires remeasurement.

| Dimension | Executable evidence in this pass | Additional gate evidence |
| --- | --- | --- |
| Language | Direct and informal Skyrim Transmute questions with one shared oracle. Elden Ring apostrophe and GTA IV alias cases. | Installed parsing of incomplete and misspelled requests, conversational filler and follow-ups. |
| Gameplay | Early equipment, mechanic and prerequisite, location, and a beginner guide control. No inferred obligations from an open-ended overview. | Signed live broad SWTOR, PC Gamer character creation, multi-topic boundaries, quest progression, rewards, historical and current mechanics. Existing repository regressions still cover their own frozen fixtures. |
| Source variability | Signed authored articles. Separate browser inspection and bounded acquisition or raw publisher replay for the previously identified public pages. | Real discovery, fresh extraction drift, long mixed guides and changed or inaccessible sources in each target. |
| Continuity | Fresh guide URL and clarification without a workflow. Existing signed tests cover an owned discovery submission, expiry and idempotency. | Installed conversation, supplied-link requery, pending and completed workflow, changed game or topic, frontend preservation of context. |
| Qualification | Explicit current-version negative. Public capture verifies source policy and date inputs where recorded. | Cite supported older or preview information with correct publication, update, unknown and access-date labels through actual delivery. Cover incompatible and historical version cases independently. |
| Factual integrity | Wrong game, location-only source, fabricated quantity, reversed condition, unverified currentness and incorrect citation. | Expand frozen controls for contradictory sources, unsupported rewards and conclusions, fabricated dates, misleading omissions, and semantic hints offered as evidence. Existing Gaming tests exercise separate protections. |

| Tier | What can earn credit |
| --- | --- |
| 1 Provider-free | Signed synthetic OAuth at the real MCP route. Fixture-owned hints, DNS, publisher bytes, candidate URLs and SDK outputs. Actual intake, extraction, CLEAR, delivery validation and serialized MCP response. Public source probes are reported separately from these fixtures. |
| 2 Signed local live | Exact loopback runtime, actual paid provider generation and independently acquired evidence. Review the final signed response, citation, qualification and accounting. |
| 3 Installed plugin | Actual installed ChatGPT conversation, payload and handoffs, existing scoped authorization, delivered MCP response and native rendering on the approved target. |

Provider-free observations cover authored intent payloads. Claims about
interpretation by the ChatGPT frontend require Tier 3. A successful direct
hybrid workflow has neither signed-local nor installed execution credit.

## Run the provider-free measurements

Use the repository's pinned Node/npm and prepare the shared packages. The
[signed guide suite](../tests/gaming-guide-answer-delivery.integration.test.ts)
uses existing protected acquisition and Trinity seams. Enable the receipt
for the named tests in an isolated checkout. The output must be a new file.

```powershell
$env:ARCANOS_BEHAVIORAL_EVIDENCE = 'C:/path/to/local_artifacts/gaming-main.json'
node scripts/run-jest.mjs --runTestsByPath tests/gaming-guide-answer-delivery.integration.test.ts --runInBand --coverage=false -t 'frozen Gaming behavioral acceptance'
```

For either runtime use the same adapter, corpus and freeze bytes. Apply only
the measurement overlay to a separate exact-head worktree and leave the
development or remediation branch untouched. Set `ARCANOS_BEHAVIORAL_RUNTIME_SHA`
to the full approved runtime SHA if the harness is on a separate measurement
commit. The fixture checks the tracked diff against that SHA and restricts it
to the evaluation overlay. Set an isolated fixture environment, including a
loopback-only dummy SDK endpoint, with deployed dependencies disabled. The
tests use signed route and SDK mocks even when the output path is absent.

```powershell
node scripts/evaluation/behavioral.mjs examples/evaluation/behavioral/gaming-v1.json examples/evaluation/behavioral/gaming-v1.freeze.json local_artifacts/gaming-candidate.json local_artifacts/gaming-main.json
```

The comparison exits nonzero for blocked or incomplete evidence. A test
suite that successfully records a bad outcome establishes a measurement.
The reporter prints per-case oracle conformance, first confirmed boundary,
observed stages, terminal reason, timing, provider accounting and opaque
fingerprints. It projects a fixed field set; the report omits questions,
answers, protected payloads, acquired text, and raw identifiers. The score
compares existing runtime behavior with independent fixture expectations.
Structural citation resolution and source association are checked separately
from factual support. A missing terminal or stage observation remains unknown.
For multiple candidate sources, use a definitive outcome before mapping a
source's failure to the workflow. A single failing source can be legitimate.

The runner reports supported delivery and confirmed withholdings over
expected-answer cases. Unsupported acceptance is counted over targeted
negative controls. The number of negative candidates reaching final
generation shows how much of that set actually exercises post-generation
prevention. Checks for claims, citations, coverage, identity, qualification,
continuity and serialization use their own observed denominators. Latency is
wall time through the harness and spending is provider accounting for the
isolation tier used. Never pool provider-free, paid-local and installed results.

## Release gate proposal

- Retain zero observed violations on the agreed safety controls. Any delivered
  unsupported material claim, wrong-game guidance, wrong citation, false
  currentness or hidden required qualification blocks acceptance.
- Compare baseline and candidate on the exact same frozen cases at the same
  tier and profile. Require no case-level safety or supported delivery
  regression and review every rejection against the evidence oracle.
- Require observed frontend continuity and delivery integrity on the
  installed target before calling that release production-representative.
  An unavailable test is pending. An appropriate evidence rejection passes
  its control.
- Calibrate latency and throughput with a larger observed baseline and get
  approval for numeric service gates afterward. The current sample supports
  case-level decisions. No production-wide rate threshold is proposed.

Ordinary CI stays provider-free. The regression comparison is a separate
release artifact. A matched comparison can show zero new regressions while an
existing safety failure still blocks the release.

## Reuse for another domain

Keep reporting and the freeze format shared. Add a domain-owned case file and
adapter around its real supported entry point. For Core, use the existing
Authority checkpoints and independent approved-delivery verifier. For Tutor,
use the existing MCP contract, teaching checks and scoped learner fixtures.
Each domain owns factual oracles and a mapping from its actual checkpoints to
the common failure boundaries. Store tiers in separate receipts and use the
existing spend gates for any proposed live work. No new runtime validation
layer is involved.

The initial measurements and remaining gates are recorded in the
[Gaming baseline report](GAMING_BEHAVIORAL_BASELINE.md).
