import { createHash, randomBytes } from 'node:crypto';
import { createLinkedAbortController, runWithRequestAbortContext } from '@arcanos/runtime';
import {
  decodeBase64url, verifyPasskeyAssertion,
  type PasskeyCredential, type PasskeyRejection, type PasskeyRelyingParty,
} from '@shared/security/passkeyAssertion.js';

/**
 * Owner approvals for protected operations that a frontend may request but must never authorize itself.
 *
 * A frontend's request creates a pending approval. Only the owner decides it, on an ARCANOS page, with a passkey that
 * verifies them: once to see the exact content, and once more for the approval itself. Every passkey challenge is
 * derived from the approval's transaction digest, which commits to the owner, the verified frontend registration, the
 * operation, its request identity, the exact content and the expiry, and from a nonce that a successful verification
 * replaces. Anyone holding the link may read the challenge, as the page does, but a failed attempt neither spends nor
 * replaces it. An approved operation runs once at a time, and again only after a run ended without an outcome, so
 * operations must be idempotent and keep their own durable guards. A run lasts until the operation itself ends, even
 * past its deadline, and how it ended is recorded then.
 *
 * Approvals live in this web process. A restart, a redeploy or another replica has none of them, and then nothing is
 * approved: a repeated request creates a new approval.
 */

export type OwnerApprovalStatus = 'pending' | 'approved' | 'denied' | 'completed' | 'failed' | 'expired';

/** What the owner reads before deciding. The operation makes the content safe to show without changing what it does. */
export interface OwnerApprovalPresentation {
  readonly content: string;
  /** The length of the exact content, in characters. */
  readonly contentLength: number;
  readonly notices: readonly string[];
  readonly details: readonly { readonly label: string; readonly value: string }[];
}

export type OwnerApprovalOutcome =
  | { readonly status: 'completed' }
  | { readonly status: 'failed'; readonly code: string; readonly message: string };

export interface OwnerApprovalOperation<Payload> {
  /** A stable name, such as `core.memory.write`. */
  readonly name: string;
  /** What the approval page calls the operation. */
  readonly title: string;
  present(payload: Payload): OwnerApprovalPresentation;
  /**
   * Run the approved operation. A returned failure is final. A thrown error leaves the outcome unknown, and a later
   * request runs the operation again. The request abort signal asks the operation to stop at its deadline.
   */
  execute(payload: Payload): Promise<OwnerApprovalOutcome>;
}

/** A frontend's request. Every value comes from verified authentication or validated input, never from headers. */
export interface OwnerApprovalRequest<Payload> {
  /** The authenticated owner's actor key. */
  readonly owner: string;
  /** The configured label of the verified frontend registration, shown to the owner. */
  readonly frontend: string;
  /** The verified OAuth client of that registration. */
  readonly frontendClient: string;
  /** The operation's own request identity, such as its session and idempotency key. */
  readonly binding: string;
  /** The exact content that the owner approves. */
  readonly content: string;
  readonly payload: Payload;
  /**
   * Checked only before a new approval is created, so a repeated request still reads how an existing one stands. A
   * returned code refuses the new approval, for example when the operation can no longer succeed.
   */
  readonly admitNew?: () => string | undefined;
}

export type OwnerApprovalRequestResult =
  | { readonly kind: 'pending'; readonly id: string; readonly expiresAt: number }
  | { readonly kind: 'completed' }
  | { readonly kind: 'denied' }
  | { readonly kind: 'failed'; readonly code: string }
  /** The same request identity already belongs to different content. */
  | { readonly kind: 'conflict' }
  /** `admitNew` refused a new approval with this code. */
  | { readonly kind: 'refused'; readonly code: string }
  /** Too many approvals are waiting for the owner. */
  | { readonly kind: 'unavailable' };

/** What anyone with the approval ID may see. It holds no content. */
export interface OwnerApprovalSummary {
  readonly status: OwnerApprovalStatus;
  readonly operation: string;
  readonly title: string;
  readonly frontend: string;
  readonly expiresAt: string;
  readonly outcome?: OwnerApprovalOutcome;
}

export type OwnerApprovalIntent = 'review' | 'approve';

/** The passkeys that may decide, and where. */
export interface OwnerApprovalVerification {
  readonly relyingParty: PasskeyRelyingParty;
  readonly credentials: readonly PasskeyCredential[];
}

export type OwnerApprovalFailure =
  | { readonly ok: false; readonly error: 'not_found' }
  | { readonly ok: false; readonly error: 'closed'; readonly approval: OwnerApprovalSummary }
  | {
    readonly ok: false; readonly error: 'verification_failed'; readonly approval: OwnerApprovalSummary;
    readonly reason: PasskeyRejection | 'review' | 'stale';
  };

export const OWNER_APPROVAL_TTL_MS = 10 * 60_000;
/**
 * Decisions stay readable after the approval window, so the page and the frontend can still read the outcome. An approval
 * whose operation is running stays until the operation ends.
 */
const RETENTION_MS = 30 * 60_000;
/** A review lets the owner read the content and then decide, so it lasts a few minutes. */
const REVIEW_TTL_MS = 5 * 60_000;
const MAX_PENDING_PER_FRONTEND = 16;
const MAX_RECORDS = 256;
const MAX_REVIEWS = 8;
const ID_BYTES = 32;
/**
 * When the abort signal asks an approved operation to stop. Its run lasts until the operation ends, and a repeated request
 * waits this long for it.
 */
const EXECUTION_TIMEOUT_MS = 30_000;

interface ApprovalRecord {
  readonly id: string;
  readonly operation: OwnerApprovalOperation<unknown>;
  readonly owner: string;
  readonly frontend: string;
  readonly bindingKey: string;
  readonly contentDigest: string;
  readonly transactionDigest: string;
  readonly payload: unknown;
  readonly createdAt: number;
  readonly expiresAt: number;
  status: OwnerApprovalStatus;
  outcome?: OwnerApprovalOutcome;
  execution?: Promise<OwnerApprovalOutcome>;
  /** The current nonce of each intent's challenge. A successful verification replaces it. */
  readonly nonces: Record<OwnerApprovalIntent, string>;
  /** Hashes of review tokens, with their expiry. */
  readonly reviews: Map<string, number>;
}

const sha256 = (value: string) => createHash('sha256').update(value, 'utf8').digest();
/** JSON keeps every string apart, even one with an unpaired surrogate, which UTF-8 would turn into a replacement. */
const digest = (value: unknown) => sha256(JSON.stringify(value)).toString('hex');
const approvalIdPattern = new RegExp(`^[A-Za-z0-9_-]{${Math.ceil(ID_BYTES * 4 / 3)}}$`, 'u');

/** Whether a value has the shape of an approval ID or review token, before any lookup. */
export function isOwnerApprovalToken(value: unknown): value is string {
  return typeof value === 'string' && approvalIdPattern.test(value) && decodeBase64url(value, ID_BYTES) !== null;
}

const newNonce = () => randomBytes(ID_BYTES).toString('base64url');

function challengeFor(record: ApprovalRecord, intent: OwnerApprovalIntent): Buffer {
  return sha256(JSON.stringify(['arcanos-owner-approval-challenge-v1', record.transactionDigest, intent, record.nonces[intent]]));
}

function summarize(record: ApprovalRecord): OwnerApprovalSummary {
  return {
    status: record.status,
    operation: record.operation.name,
    title: record.operation.title,
    frontend: record.frontend,
    expiresAt: new Date(record.expiresAt).toISOString(),
    ...(record.outcome ? { outcome: record.outcome } : {}),
  };
}

/** Close a record to further decisions: nothing it issued can be used again. */
function close(record: ApprovalRecord, status: OwnerApprovalStatus): void {
  record.status = status;
  record.nonces.review = newNonce();
  record.nonces.approve = newNonce();
  record.reviews.clear();
}

/** Whether an approved operation's run is under way. */
const isRunning = (record: ApprovalRecord) => record.status === 'approved' && record.execution !== undefined;

/** Run an approved operation once, with its own deadline rather than that of the request that started it. */
async function runOperation(record: ApprovalRecord): Promise<OwnerApprovalOutcome> {
  const deadline = createLinkedAbortController({ timeoutMs: EXECUTION_TIMEOUT_MS, abortMessage: 'The approved operation timed out.' });
  try {
    const outcome = await runWithRequestAbortContext({
      controller: deadline.controller, signal: deadline.signal, deadlineAt: deadline.deadlineAt, timeoutMs: EXECUTION_TIMEOUT_MS,
    }, () => record.operation.execute(record.payload));
    record.outcome = outcome;
    record.status = outcome.status;
    return outcome;
  } finally {
    deadline.cleanup();
  }
}

function keepNewest<Value>(entries: Map<string, Value>, limit: number): void {
  for (const key of entries.keys()) {
    if (entries.size <= limit) return;
    entries.delete(key);
  }
}

export function createOwnerApprovals(options: { now?: () => number; waitMs?: number } = {}) {
  const now = options.now ?? (() => Date.now());
  /** How long a decision waits for its operation before it reports that the operation is still running. */
  const waitMs = options.waitMs ?? 10_000;
  const records = new Map<string, ApprovalRecord>();
  const byBinding = new Map<string, string>();

  function forget(record: ApprovalRecord): void {
    records.delete(record.id);
    if (byBinding.get(record.bindingKey) === record.id) byBinding.delete(record.bindingKey);
  }

  function purge(at: number): void {
    for (const record of records.values()) {
      if (record.status === 'pending' && record.expiresAt <= at) close(record, 'expired');
      for (const [key, expiresAt] of record.reviews) if (expiresAt <= at) record.reviews.delete(key);
      // A running operation keeps its approval, so that no second run can start beside it.
      if (record.createdAt + RETENTION_MS <= at && !isRunning(record)) forget(record);
    }
  }

  /** The live record for an ID, or none. Unknown and malformed IDs are the same to a caller. */
  function find(id: unknown): ApprovalRecord | undefined {
    purge(now());
    return isOwnerApprovalToken(id) ? records.get(id) : undefined;
  }

  /**
   * Run an approved operation, joining a run already under way. Only the operation's end ends the run: an operation that
   * outlasts its deadline may still change something, so no second run starts meanwhile, and its outcome still counts.
   * A thrown error ends the run without an outcome, and lets a later request run the operation again.
   */
  function run(record: ApprovalRecord): Promise<OwnerApprovalOutcome> {
    if (record.outcome) return Promise.resolve(record.outcome);
    // The callback runs only after the run is stored, even when the operation throws before it returns a promise.
    record.execution ??= runOperation(record).finally(() => { if (!record.outcome) record.execution = undefined; });
    return record.execution;
  }

  /** Wait for an approved operation's run for at most `ms`. A run that outlasts the wait goes on, and records its outcome. */
  async function waitForRun(record: ApprovalRecord, ms: number): Promise<OwnerApprovalOutcome | undefined> {
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        run(record),
        new Promise<undefined>(resolve => { timer = setTimeout(() => resolve(undefined), ms); timer.unref?.(); }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  function hasReview(record: ApprovalRecord, review: unknown): boolean {
    return isOwnerApprovalToken(review) && (record.reviews.get(sha256(review).toString('hex')) ?? 0) > now();
  }

  /**
   * Verify the owner's passkey for this record's current challenge of one intent. Success replaces the challenge, so
   * the same assertion never counts twice. The page names the challenge it answered, so one that is no longer current,
   * such as a challenge that another page has used since, fails as stale before any passkey check.
   */
  function verifyOwner(
    record: ApprovalRecord, intent: OwnerApprovalIntent, challenge: unknown, credential: unknown,
    verification: OwnerApprovalVerification,
  ): PasskeyRejection | 'stale' | undefined {
    const expected = challengeFor(record, intent);
    if (challenge !== expected.toString('base64url')) return 'stale';
    const verified = verifyPasskeyAssertion(credential, { ...verification, challenge: expected });
    if (!verified.ok) return verified.reason;
    record.nonces[intent] = newNonce();
    return undefined;
  }

  const verificationFailed = (record: ApprovalRecord, reason: PasskeyRejection | 'review' | 'stale') =>
    ({ ok: false as const, error: 'verification_failed' as const, approval: summarize(record), reason });
  const closed = (record: ApprovalRecord) => ({ ok: false as const, error: 'closed' as const, approval: summarize(record) });
  const notFound = { ok: false as const, error: 'not_found' as const };

  return {
    /**
     * Create an approval, or report the one that already exists for the same request. A repeated request is how a
     * frontend reads the outcome: it never decides anything. For an approved operation it waits up to
     * EXECUTION_TIMEOUT_MS from its own start for the run, and it rejects if the run ends without an outcome or is
     * still going when that wait ends.
     */
    async request<Payload>(
      operation: OwnerApprovalOperation<Payload>, request: OwnerApprovalRequest<Payload>,
    ): Promise<OwnerApprovalRequestResult> {
      const createdAt = now();
      purge(createdAt);
      const bindingKey = JSON.stringify([operation.name, request.owner, request.frontend, request.frontendClient, request.binding]);
      const contentDigest = digest(request.content);
      const existingId = byBinding.get(bindingKey);
      const existing = existingId === undefined ? undefined : records.get(existingId);
      if (existing) {
        const same = existing.contentDigest === contentDigest;
        if (!same && ['pending', 'approved', 'completed'].includes(existing.status)) return { kind: 'conflict' };
        if (existing.status === 'pending') return { kind: 'pending', id: existing.id, expiresAt: existing.expiresAt };
        if (existing.status === 'approved') {
          const outcome = await waitForRun(existing, EXECUTION_TIMEOUT_MS);
          if (!outcome) throw new Error('The approved operation is still running.');
          return outcome.status === 'completed' ? { kind: 'completed' } : { kind: 'failed', code: outcome.code };
        }
        if (existing.status === 'completed') return { kind: 'completed' };
        if (same && existing.status === 'denied') return { kind: 'denied' };
        if (same && existing.outcome?.status === 'failed') return { kind: 'failed', code: existing.outcome.code };
        // An expired approval, or a closed one for other content, gives way to a new approval. Its own link keeps
        // showing how it ended.
      }

      const refusal = request.admitNew?.();
      if (refusal !== undefined) return { kind: 'refused', code: refusal };
      let pending = 0;
      for (const record of records.values()) {
        if (record.status === 'pending' && record.owner === request.owner && record.frontend === request.frontend) pending += 1;
      }
      if (pending >= MAX_PENDING_PER_FRONTEND) return { kind: 'unavailable' };
      if (records.size >= MAX_RECORDS) {
        const decided = [...records.values()].find(record => record.status !== 'pending' && record.status !== 'approved');
        if (!decided) return { kind: 'unavailable' };
        forget(decided);
      }

      const id = randomBytes(ID_BYTES).toString('base64url');
      const expiresAt = createdAt + OWNER_APPROVAL_TTL_MS;
      const record: ApprovalRecord = {
        id,
        operation: operation as OwnerApprovalOperation<unknown>,
        owner: request.owner,
        frontend: request.frontend,
        bindingKey,
        contentDigest,
        transactionDigest: digest(['arcanos-owner-approval-v1', id, operation.name, request.owner, request.frontend,
          request.frontendClient, request.binding, contentDigest, expiresAt]),
        payload: request.payload,
        createdAt,
        expiresAt,
        status: 'pending',
        nonces: { review: newNonce(), approve: newNonce() },
        reviews: new Map(),
      };
      records.set(id, record);
      byBinding.set(bindingKey, id);
      return { kind: 'pending', id, expiresAt };
    },

    /** The approval's state. Reading it never decides or runs anything. */
    status(id: unknown): { readonly ok: true; readonly approval: OwnerApprovalSummary } | OwnerApprovalFailure {
      const record = find(id);
      return record ? { ok: true, approval: summarize(record) } : notFound;
    },

    /**
     * The passkey challenge for a pending approval. Reviewing needs only the approval ID. Approving needs a review, so
     * the owner decides only after reading the content. Reading a challenge changes nothing.
     */
    challenge(id: unknown, intent: OwnerApprovalIntent, review?: unknown):
      { readonly ok: true; readonly approval: OwnerApprovalSummary; readonly challenge: Buffer } | OwnerApprovalFailure {
      const record = find(id);
      if (!record) return notFound;
      if (record.status !== 'pending') return closed(record);
      if (intent === 'approve' && !hasReview(record, review)) return verificationFailed(record, 'review');
      return { ok: true, approval: summarize(record), challenge: challengeFor(record, intent) };
    },

    /** Show the content to the owner after a passkey verifies them, and issue the review that lets them decide. */
    review(id: unknown, challenge: unknown, credential: unknown, verification: OwnerApprovalVerification):
      { readonly ok: true; readonly approval: OwnerApprovalSummary; readonly presentation: OwnerApprovalPresentation;
        readonly review: string } | OwnerApprovalFailure {
      const record = find(id);
      if (!record) return notFound;
      if (record.status !== 'pending') return closed(record);
      const rejected = verifyOwner(record, 'review', challenge, credential, verification);
      if (rejected) return verificationFailed(record, rejected);
      const review = randomBytes(ID_BYTES).toString('base64url');
      record.reviews.set(sha256(review).toString('hex'), Math.min(now() + REVIEW_TTL_MS, record.expiresAt));
      keepNewest(record.reviews, MAX_REVIEWS);
      return { ok: true, approval: summarize(record), presentation: record.operation.present(record.payload), review };
    },

    /**
     * Record the owner's decision. Denying needs the review. Approving also needs a fresh passkey assertion for an
     * approval challenge, and runs the operation. The checks and the change of state happen in one synchronous step,
     * so concurrent decisions produce exactly one result.
     */
    async decide(
      id: unknown,
      decision: { readonly decision: 'deny'; readonly review: unknown }
        | { readonly decision: 'approve'; readonly review: unknown; readonly challenge: unknown; readonly credential: unknown },
      verification: OwnerApprovalVerification,
    ): Promise<{ readonly ok: true; readonly approval: OwnerApprovalSummary } | OwnerApprovalFailure> {
      const record = find(id);
      if (!record) return notFound;
      if (record.status !== 'pending') return closed(record);
      if (!hasReview(record, decision.review)) return verificationFailed(record, 'review');
      if (decision.decision === 'deny') {
        close(record, 'denied');
        return { ok: true, approval: summarize(record) };
      }
      const rejected = verifyOwner(record, 'approve', decision.challenge, decision.credential, verification);
      if (rejected) return verificationFailed(record, rejected);
      close(record, 'approved');
      await waitForRun(record, waitMs).catch(() => undefined);
      return { ok: true, approval: summarize(record) };
    },
  };
}

export type OwnerApprovals = ReturnType<typeof createOwnerApprovals>;
