/**
 * Durable authorization and accounting for hosted validation (shared infrastructure).
 *
 * One SQLite file on the guard's own volume. Every admission and every reservation is committed before the
 * matching request leaves. Opening the file closes any run that an earlier process left open, for good, so a
 * restart can neither reset an allowance nor continue a run. Nothing is ever deleted, reopened or refunded.
 */
import { DatabaseSync } from 'node:sqlite';
import { requireHosted } from './live-validation-hosted-contract.mjs';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS runs (
  run_id TEXT PRIMARY KEY, authorization_sha256 TEXT NOT NULL UNIQUE, plan_sha256 TEXT NOT NULL UNIQUE,
  mode TEXT NOT NULL CHECK (mode IN ('rehearsal', 'paid')), boot_id TEXT NOT NULL,
  max_submissions INTEGER NOT NULL, max_requests INTEGER NOT NULL, max_spend INTEGER NOT NULL,
  max_tokens INTEGER NOT NULL, max_concurrency INTEGER NOT NULL,
  admitted_at INTEGER NOT NULL, deadline INTEGER NOT NULL CHECK (deadline > admitted_at),
  open INTEGER UNIQUE CHECK (open = 1), closed_at INTEGER, close_reason TEXT,
  CHECK ((open IS NULL) = (closed_at IS NOT NULL) AND (closed_at IS NULL) = (close_reason IS NULL))
) STRICT;
CREATE TABLE IF NOT EXISTS submissions (
  run_id TEXT NOT NULL REFERENCES runs, ordinal INTEGER NOT NULL, request_id TEXT NOT NULL, body_sha256 TEXT NOT NULL, unit TEXT NOT NULL,
  admitted_at INTEGER NOT NULL, PRIMARY KEY (run_id, ordinal), UNIQUE (run_id, request_id), UNIQUE (run_id, body_sha256), UNIQUE (run_id, unit)
) STRICT;
CREATE TABLE IF NOT EXISTS requests (
  run_id TEXT NOT NULL REFERENCES runs, ordinal INTEGER NOT NULL, stage TEXT NOT NULL, unit TEXT NOT NULL, model TEXT NOT NULL,
  input_bound INTEGER NOT NULL, output_bound INTEGER NOT NULL, cost_bound INTEGER NOT NULL, reserved_at INTEGER NOT NULL, earlier INTEGER,
  state TEXT NOT NULL CHECK (state IN ('reserved', 'settled', 'uncertain')), outcome TEXT,
  input_tokens INTEGER, output_tokens INTEGER, cost INTEGER, finished_at INTEGER,
  PRIMARY KEY (run_id, ordinal), UNIQUE (run_id, stage, unit)
) STRICT;
CREATE TABLE IF NOT EXISTS refusals (
  run_id TEXT NOT NULL REFERENCES runs, code TEXT NOT NULL, count INTEGER NOT NULL, PRIMARY KEY (run_id, code)
) STRICT;
CREATE TRIGGER IF NOT EXISTS runs_are_permanent BEFORE DELETE ON runs BEGIN SELECT RAISE(ABORT, 'permanent'); END;
CREATE TRIGGER IF NOT EXISTS runs_stay_closed BEFORE UPDATE ON runs WHEN OLD.open IS NULL BEGIN SELECT RAISE(ABORT, 'closed'); END;
CREATE TRIGGER IF NOT EXISTS submissions_are_permanent BEFORE DELETE ON submissions BEGIN SELECT RAISE(ABORT, 'permanent'); END;
CREATE TRIGGER IF NOT EXISTS requests_are_permanent BEFORE DELETE ON requests BEGIN SELECT RAISE(ABORT, 'permanent'); END;
CREATE TRIGGER IF NOT EXISTS requests_finish_once BEFORE UPDATE ON requests WHEN OLD.state <> 'reserved' BEGIN SELECT RAISE(ABORT, 'finished'); END;
`;
/** What a run has used up: the real price of finished requests, and the full reservation of every other one. */
const TOTALS = `SELECT COUNT(*) AS requests, COALESCE(SUM(state = 'reserved'), 0) AS inFlight,
  COALESCE(SUM(state = 'uncertain'), 0) AS uncertain,
  COALESCE(SUM(CASE state WHEN 'settled' THEN cost ELSE cost_bound END), 0) AS committedMicroUsd,
  COALESCE(SUM(CASE state WHEN 'settled' THEN cost ELSE 0 END), 0) AS settledMicroUsd,
  COALESCE(SUM(CASE state WHEN 'settled' THEN input_tokens + output_tokens ELSE input_bound + output_bound END), 0) AS committedTokens
  FROM requests WHERE run_id = ?`;

export function openHostedLedger({ file, bootId, now = Date.now, lockTimeoutMs = 2_000 }) {
  const db = new DatabaseSync(file, { timeout: lockTimeoutMs });
  let closed = false;
  try {
    db.exec('PRAGMA synchronous = EXTRA; PRAGMA foreign_keys = ON;');
    // The exclusive lock lasts as long as this process, so a second guard can never share the allowance. It is taken
    // before it is made permanent: two processes that both kept a shared lock would block each other for good.
    db.exec('BEGIN EXCLUSIVE; PRAGMA locking_mode = EXCLUSIVE;'); db.exec(SCHEMA); db.exec('COMMIT; PRAGMA journal_mode = DELETE;');
    requireHosted(db.prepare('PRAGMA integrity_check').get().integrity_check === 'ok', 'LIVE_VALIDATION_HOSTED_LEDGER_UNAVAILABLE');
  } catch {
    db.close();
    requireHosted(false, 'LIVE_VALIDATION_HOSTED_LEDGER_UNAVAILABLE');
  }
  const statement = new Map();
  const sql = query => { let entry = statement.get(query); if (!entry) statement.set(query, entry = db.prepare(query)); return entry; };
  /** Everything that a decision reads and writes commits together, or the decision is a refusal. */
  function atomic(work) {
    requireHosted(!closed, 'LIVE_VALIDATION_HOSTED_LEDGER_UNAVAILABLE');
    try { db.exec('BEGIN IMMEDIATE'); } catch { requireHosted(false, 'LIVE_VALIDATION_HOSTED_LEDGER_UNAVAILABLE'); }
    let result;
    try { result = work(); } catch (error) {
      try { db.exec('ROLLBACK'); } catch { /* SQLite already rolled back. */ }
      if (error?.name === 'HostedContractError') throw error;
      const replay = /UNIQUE constraint failed/u.test(error?.message ?? '');
      requireHosted(false, replay ? 'LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN' : 'LIVE_VALIDATION_HOSTED_LEDGER_UNAVAILABLE');
    }
    try { db.exec('COMMIT'); } catch { closed = true; requireHosted(false, 'LIVE_VALIDATION_HOSTED_LEDGER_UNAVAILABLE'); }
    return result;
  }
  const closeRun = (runId, reason, at) => {
    sql("UPDATE requests SET state = 'uncertain', outcome = ?, finished_at = ? WHERE run_id = ? AND state = 'reserved'").run(reason, at, runId);
    return sql('UPDATE runs SET open = NULL, closed_at = ?, close_reason = ? WHERE run_id = ? AND open = 1').run(at, reason, runId).changes === 1;
  };
  const interrupted = atomic(() => {
    const rows = sql('SELECT run_id FROM runs WHERE open = 1').all();
    for (const row of rows) closeRun(row.run_id, 'GUARD_RESTARTED', now());
    return rows.map(row => row.run_id);
  });

  /** The open run, or a refusal. An expired run is closed in its own transaction, so the closure is kept. */
  function current(runId) {
    const run = sql('SELECT * FROM runs WHERE run_id = ?').get(runId);
    requireHosted(run?.open === 1, 'LIVE_VALIDATION_RUN_CLOSED');
    return run;
  }
  function expire(runId) {
    const run = sql('SELECT deadline FROM runs WHERE run_id = ? AND open = 1').get(runId);
    if (run && now() >= run.deadline) atomic(() => closeRun(runId, 'DEADLINE', now()));
  }

  return Object.freeze({
    interrupted: Object.freeze(interrupted),
    /** Permanent admission. The plan, the authorization and the run identifier can each be used once, ever. */
    admitRun({ runId, authorizationSha256, planSha256, mode, limits, allowanceMicroUsd = 0 }) {
      return atomic(() => {
        requireHosted(!sql('SELECT 1 FROM runs WHERE run_id = ? OR authorization_sha256 = ? OR plan_sha256 = ?').get(runId, authorizationSha256, planSha256),
          'LIVE_VALIDATION_RUN_REPLAY_FORBIDDEN');
        requireHosted(!sql('SELECT 1 FROM runs WHERE open = 1').get(), 'LIVE_VALIDATION_CONCURRENCY_LIMIT');
        if (mode === 'paid') {
          // Every earlier paid run counts with its whole envelope, whatever it reported.
          const { total } = sql("SELECT COALESCE(SUM(max_spend), 0) AS total FROM runs WHERE mode = 'paid'").get();
          requireHosted(Number.isSafeInteger(allowanceMicroUsd) && total + limits.maxSpendMicroUsd <= allowanceMicroUsd,
            'LIVE_VALIDATION_HOSTED_ALLOWANCE_EXCEEDED');
        }
        const admittedAtMs = now();
        const deadlineMs = admittedAtMs + limits.durationMs;
        sql(`INSERT INTO runs (run_id, authorization_sha256, plan_sha256, mode, boot_id, max_submissions, max_requests, max_spend,
          max_tokens, max_concurrency, admitted_at, deadline, open) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`)
          .run(runId, authorizationSha256, planSha256, mode, bootId, limits.maxSubmissions, limits.maxRequests, limits.maxSpendMicroUsd,
            limits.maxTotalTokens, limits.maxConcurrency, admittedAtMs, deadlineMs);
        return { admittedAtMs, deadlineMs };
      });
    },
    /** Each reviewed question can be submitted once, whatever else the request says. */
    admitSubmission(runId, { requestId, bodySha256, unit }) {
      expire(runId);
      return atomic(() => {
        const run = current(runId);
        const { count } = sql('SELECT COUNT(*) AS count FROM submissions WHERE run_id = ?').get(runId);
        requireHosted(count < run.max_submissions, 'LIVE_VALIDATION_HOSTED_SUBMISSION_LIMIT');
        requireHosted(!sql('SELECT 1 FROM submissions WHERE run_id = ? AND (request_id = ? OR body_sha256 = ? OR unit = ?)').get(runId, requestId, bodySha256, unit),
          'LIVE_VALIDATION_HOSTED_SUBMISSION_REPEATED');
        sql('INSERT INTO submissions VALUES (?, ?, ?, ?, ?, ?)').run(runId, count + 1, requestId, bodySha256, unit, now());
        return count + 1;
      });
    },
    /** Commit the highest possible price before the request leaves. `earlier` counts the other reviewed questions in it. */
    reserve(runId, { stage, unit, model, inputTokens, outputTokens, costMicroUsd, earlier = null }) {
      expire(runId);
      return atomic(() => {
        const run = current(runId);
        const totals = sql(TOTALS).get(runId);
        requireHosted(totals.inFlight < run.max_concurrency, 'LIVE_VALIDATION_CONCURRENCY_LIMIT');
        requireHosted(!sql('SELECT 1 FROM requests WHERE run_id = ? AND stage = ? AND unit = ?').get(runId, stage, unit),
          'LIVE_VALIDATION_REGENERATION_FORBIDDEN');
        requireHosted(totals.requests < run.max_requests, 'LIVE_VALIDATION_HOSTED_REQUEST_LIMIT');
        requireHosted(totals.committedTokens + inputTokens + outputTokens <= run.max_tokens, 'LIVE_VALIDATION_HOSTED_TOKEN_LIMIT');
        requireHosted(totals.committedMicroUsd + costMicroUsd <= run.max_spend, 'LIVE_VALIDATION_HOSTED_SPEND_LIMIT');
        sql(`INSERT INTO requests (run_id, ordinal, stage, unit, model, input_bound, output_bound, cost_bound, reserved_at, earlier, state)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'reserved')`).run(runId, totals.requests + 1, stage, unit, model, inputTokens, outputTokens, costMicroUsd, now(), earlier);
        return totals.requests + 1;
      });
    },
    /** Replace a reservation by the reported price. A price above the reservation is kept as reported, and refused. */
    settle(runId, ordinal, { inputTokens, outputTokens, costMicroUsd, outcome }) {
      const within = atomic(() => {
        const row = sql("SELECT * FROM requests WHERE run_id = ? AND ordinal = ? AND state = 'reserved'").get(runId, ordinal);
        requireHosted(row, 'LIVE_VALIDATION_RUN_CLOSED');
        sql(`UPDATE requests SET state = 'settled', outcome = ?, input_tokens = ?, output_tokens = ?, cost = ?, finished_at = ?
          WHERE run_id = ? AND ordinal = ?`).run(outcome, inputTokens, outputTokens, costMicroUsd, now(), runId, ordinal);
        return inputTokens <= row.input_bound && outputTokens <= row.output_bound && costMicroUsd <= row.cost_bound;
      });
      requireHosted(within, 'LIVE_VALIDATION_HOSTED_USAGE_ABOVE_RESERVATION');
    },
    /** The outcome is unknown, so the full reservation stays for good. */
    abandon(runId, ordinal, outcome) {
      atomic(() => sql("UPDATE requests SET state = 'uncertain', outcome = ?, finished_at = ? WHERE run_id = ? AND ordinal = ? AND state = 'reserved'")
        .run(outcome, now(), runId, ordinal));
    },
    refuse(runId, code) {
      atomic(() => sql('INSERT INTO refusals VALUES (?, ?, 1) ON CONFLICT (run_id, code) DO UPDATE SET count = count + 1').run(runId, code));
    },
    closeRun(runId, reason) { return atomic(() => closeRun(runId, reason, now())); },
    /** Counters and prices only. No prompt, answer, credential or provider message is ever stored here. */
    snapshot(runId) {
      expire(runId);
      return atomic(() => {
        const run = sql('SELECT * FROM runs WHERE run_id = ?').get(runId);
        requireHosted(run, 'LIVE_VALIDATION_HOSTED_RUN_UNKNOWN');
        const { requests, inFlight, uncertain, committedMicroUsd, settledMicroUsd, committedTokens } = sql(TOTALS).get(runId);
        return { runId, mode: run.mode, open: run.open === 1, closeReason: run.close_reason, admittedAtMs: run.admitted_at,
          deadlineMs: run.deadline, closedAtMs: run.closed_at,
          limits: { maxSubmissions: run.max_submissions, maxRequests: run.max_requests, maxSpendMicroUsd: run.max_spend,
            maxTotalTokens: run.max_tokens, maxConcurrency: run.max_concurrency },
          submissions: sql('SELECT COUNT(*) AS count FROM submissions WHERE run_id = ?').get(runId).count,
          unit: sql('SELECT unit FROM submissions WHERE run_id = ? ORDER BY ordinal DESC').get(runId)?.unit ?? null,
          usage: { requests, inFlight, uncertain, committedMicroUsd, settledMicroUsd, committedTokens },
          requests: sql(`SELECT ordinal, stage, unit, model, state, outcome, input_bound AS inputBound, output_bound AS outputBound,
            cost_bound AS costBound, input_tokens AS inputTokens, output_tokens AS outputTokens, cost, earlier
            FROM requests WHERE run_id = ? ORDER BY ordinal`).all(runId).map(row => ({ ...row })),
          refusals: Object.fromEntries(sql('SELECT code, count FROM refusals WHERE run_id = ? ORDER BY code').all(runId).map(row => [row.code, row.count])) };
      });
    },
    /** Paid runs that this ledger has ever admitted, each counted with its whole envelope. */
    paidCommitments() { return { ...sql("SELECT COUNT(*) AS runs, COALESCE(SUM(max_spend), 0) AS committedMicroUsd FROM runs WHERE mode = 'paid'").get() }; },
    dispose() { if (!closed) { closed = true; db.close(); } }
  });
}
