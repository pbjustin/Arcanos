# ARCANOS CLI Execution Contract (v1)

This is the Python CLI governance contract. Its trust enum and guard are
`daemon-python/arcanos/cli/trust_state.py:TrustState` and
`daemon-python/arcanos/cli/governance.py:assert_allowed`; state hydration lives
in `daemon-python/arcanos/cli/state.py`. It does not make the TypeScript CLI's
in-memory `exec.start` scaffold a real executor. See
[CLI overview](CLI_OVERVIEW.md) and the
[Local Agent bridge](LOCAL_AGENT_CAPABILITY_BRIDGE.md) for those distinct paths.

## Authority

- The backend owns its operation authorization and confirmations.
- The CLI selects the conversation route and enforces local action policy.
- Local inference can propose an action. Execution still requires the action's
  policy and authorization checks.

## Trust States

- **FULL** requires a configured backend client and a valid, fresh cache from
  the authenticated daemon registry. The cache can remain fresh during a
  transient transport failure.
- **DEGRADED** applies when there is no backend client or the registry cache
  is missing, invalid, or stale.
- **UNSAFE** records a denied backend confirmation attempt when recomputation
  cannot establish `FULL` trust.

## Invariant
- No confirmation-required action may execute outside FULL trust.
