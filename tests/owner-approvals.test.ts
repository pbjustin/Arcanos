import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { getRequestAbortSignal } from '@arcanos/runtime';
import {
  OWNER_APPROVAL_TTL_MS, createOwnerApprovals, isOwnerApprovalToken, type OwnerApprovalOperation, type OwnerApprovalOutcome,
  type OwnerApprovals,
} from '@services/ownerApprovals.js';
import { readPasskeyCredentials } from '@shared/security/passkeyAssertion.js';
import {
  FIXTURE_APPROVAL_ORIGIN, FIXTURE_RELYING_PARTY, USER_PRESENT, createFixturePasskey, ownerSide,
} from './helpers/fixturePasskey.js';

/**
 * The owner approval service without any frontend: what a reusable protected operation can rely on. Every decision
 * here is made with a synthetic passkey through the same calls that the approval page makes.
 */
const passkey = createFixturePasskey();
const verification = {
  relyingParty: { origin: FIXTURE_APPROVAL_ORIGIN, rpId: FIXTURE_RELYING_PARTY }, credentials: readPasskeyCredentials(passkey.line)!,
};
const REVIEW_TTL_MS = 5 * 60_000;
const RETENTION_MS = 30 * 60_000;

interface Payload { readonly text: string }

function operation(execute: (payload: Payload) => Promise<OwnerApprovalOutcome> = async () => ({ status: 'completed' })) {
  return {
    name: 'fixture.operation',
    title: 'Run the fixture operation',
    present: ({ text }) => ({ content: text, contentLength: [...text].length, notices: [], details: [] }),
    execute: jest.fn(execute),
  } satisfies OwnerApprovalOperation<Payload>;
}

const requestFor = (text: string, changes: Partial<{ owner: string; frontend: string; frontendClient: string; binding: string }> = {}) => ({
  owner: 'owner-a', frontend: 'claude', frontendClient: 'claude-client', binding: 'request-1', content: text, payload: { text }, ...changes,
});

function clock(start = Date.UTC(2026, 11, 20, 12)) {
  let now = start;
  return { now: () => now, advance: (ms: number) => { now += ms; } };
}

const owner = (approvals: OwnerApprovals) => ownerSide(approvals, passkey, verification);

async function pending(approvals: OwnerApprovals, fixture: ReturnType<typeof operation>, request = requestFor('Exact content.')) {
  const result = await approvals.request(fixture, request);
  if (result.kind !== 'pending') throw new Error(`Expected a pending approval, got ${result.kind}.`);
  return result;
}

afterEach(() => {
  jest.useRealTimers();
});

describe('owner approvals', () => {
  it('creates one approval per request and reports it, without its content, until the owner decides', async () => {
    const time = clock();
    const approvals = createOwnerApprovals({ now: time.now });
    const fixture = operation();
    const first = await pending(approvals, fixture);
    expect(isOwnerApprovalToken(first.id)).toBe(true);
    expect(first.expiresAt).toBe(time.now() + OWNER_APPROVAL_TTL_MS);
    expect(await approvals.request(fixture, requestFor('Exact content.'))).toEqual(first);
    expect(await approvals.request(fixture, requestFor('Exact content!'))).toEqual({ kind: 'conflict' });
    const summary = approvals.status(first.id);
    expect(summary).toEqual({ ok: true, approval: {
      status: 'pending', operation: 'fixture.operation', title: 'Run the fixture operation', frontend: 'claude',
      expiresAt: new Date(first.expiresAt).toISOString(),
    } });
    expect(JSON.stringify(summary)).not.toContain('Exact content');
    // Each part of the request identity makes a separate approval.
    const others = await Promise.all([
      { owner: 'owner-b' }, { frontend: 'future-client' }, { frontendClient: 'claude-client-2' }, { binding: 'request-2' },
    ].map(changes => pending(approvals, fixture, requestFor('Exact content.', changes))));
    expect(new Set([first.id, ...others.map(({ id }) => id)]).size).toBe(5);
    expect(fixture.execute).not.toHaveBeenCalled();
  });

  it('runs the approved operation once, with the payload the owner saw, and reports its outcome', async () => {
    const approvals = createOwnerApprovals();
    const fixture = operation();
    const { id } = await pending(approvals, fixture);
    const reviewed = owner(approvals).review(id);
    expect(reviewed).toMatchObject({ ok: true, presentation: { content: 'Exact content.', contentLength: 14 } });
    expect(fixture.execute).not.toHaveBeenCalled();
    expect(await owner(approvals).approve(id)).toEqual({ ok: true, approval: expect.objectContaining({
      status: 'completed', outcome: { status: 'completed' },
    }) });
    expect(fixture.execute.mock.calls).toEqual([[{ text: 'Exact content.' }]]);
    expect(await approvals.request(fixture, requestFor('Exact content.'))).toEqual({ kind: 'completed' });
    // A completed request keeps its content.
    expect(await approvals.request(fixture, requestFor('Other content.'))).toEqual({ kind: 'conflict' });
    const closed = { ok: false, error: 'closed', approval: expect.objectContaining({ status: 'completed' }) };
    expect(approvals.challenge(id, 'review')).toEqual(closed);
    expect(await approvals.decide(id, { decision: 'deny', review: 'x' }, verification)).toEqual(closed);
    expect(fixture.execute).toHaveBeenCalledTimes(1);
  });

  it('denies without running anything, and lets other content for the same request start over', async () => {
    const approvals = createOwnerApprovals();
    const fixture = operation();
    const { id } = await pending(approvals, fixture);
    expect(await owner(approvals).deny(id)).toEqual({ ok: true, approval: expect.objectContaining({ status: 'denied' }) });
    expect(await approvals.request(fixture, requestFor('Exact content.'))).toEqual({ kind: 'denied' });
    expect(await owner(approvals).approve(id).catch(() => 'refused')).toBe('refused');
    await expect(approvals.decide(id, { decision: 'deny', review: 'x' }, verification)).resolves.toMatchObject({ error: 'closed' });
    const retry = await pending(approvals, fixture, requestFor('Corrected content.'));
    expect(retry.id).not.toBe(id);
    expect(approvals.status(id)).toMatchObject({ ok: true, approval: { status: 'denied' } });
    expect(fixture.execute).not.toHaveBeenCalled();
  });

  it('asks admitNew only before it would create an approval, so a refused request still reads how its approval stands', async () => {
    const time = clock();
    const approvals = createOwnerApprovals({ now: time.now });
    const fixture = operation();
    const admitNew = jest.fn<() => string | undefined>(() => undefined);
    const first = await approvals.request(fixture, { ...requestFor('Exact content.'), admitNew });
    if (first.kind !== 'pending') throw new Error(`Expected a pending approval, got ${first.kind}.`);
    expect(admitNew).toHaveBeenCalledTimes(1);
    // Once admitNew refuses, a request with an approval still reads how that approval stands.
    admitNew.mockReturnValue('FIXTURE_FULL');
    expect(await approvals.request(fixture, { ...requestFor('Exact content.'), admitNew })).toEqual(first);
    expect(await approvals.request(fixture, { ...requestFor('Other content.'), admitNew })).toEqual({ kind: 'conflict' });
    await owner(approvals).deny(first.id);
    expect(await approvals.request(fixture, { ...requestFor('Exact content.'), admitNew })).toEqual({ kind: 'denied' });
    expect(admitNew).toHaveBeenCalledTimes(1);
    // A new approval is refused: here for other content after the denial, and for a request whose approval expired.
    expect(await approvals.request(fixture, { ...requestFor('Corrected content.'), admitNew }))
      .toEqual({ kind: 'refused', code: 'FIXTURE_FULL' });
    const later = await pending(approvals, fixture, requestFor('Later content.', { binding: 'request-2' }));
    time.advance(OWNER_APPROVAL_TTL_MS);
    expect(await approvals.request(fixture, { ...requestFor('Later content.', { binding: 'request-2' }), admitNew }))
      .toEqual({ kind: 'refused', code: 'FIXTURE_FULL' });
    expect(approvals.status(later.id)).toMatchObject({ ok: true, approval: { status: 'expired' } });
    expect(admitNew).toHaveBeenCalledTimes(3);
    expect(fixture.execute).not.toHaveBeenCalled();
  });

  it('needs a fresh review by the passkey before the owner can approve or deny', async () => {
    const time = clock();
    const approvals = createOwnerApprovals({ now: time.now });
    const fixture = operation();
    const [{ id }, other] = [await pending(approvals, fixture), await pending(approvals, fixture, requestFor('Other.', { binding: 'b' }))];
    const reviewFailed = { ok: false, error: 'verification_failed', reason: 'review', approval: expect.any(Object) };
    expect(approvals.challenge(id, 'approve')).toEqual(reviewFailed);
    for (const review of [undefined, '', 'x', 'A'.repeat(43), owner(approvals).reviewToken(other.id)]) {
      expect(approvals.challenge(id, 'approve', review)).toEqual(reviewFailed);
      expect(await approvals.decide(id, { decision: 'deny', review }, verification)).toEqual(reviewFailed);
    }
    const token = owner(approvals).reviewToken(id);
    time.advance(REVIEW_TTL_MS);
    expect(approvals.challenge(id, 'approve', token)).toEqual(reviewFailed);
    expect(await approvals.decide(id, { decision: 'deny', review: token }, verification)).toEqual(reviewFailed);
    expect(approvals.status(id)).toMatchObject({ ok: true, approval: { status: 'pending' } });
    // Only the eight newest reviews count.
    const tokens = Array.from({ length: 9 }, () => owner(approvals).reviewToken(id));
    expect(approvals.challenge(id, 'approve', tokens[0])).toEqual(reviewFailed);
    expect(approvals.challenge(id, 'approve', tokens[1])).toMatchObject({ ok: true });
  });

  it('replaces a challenge only when a passkey answers it, so no assertion counts twice', async () => {
    const approvals = createOwnerApprovals();
    const fixture = operation();
    const { id } = await pending(approvals, fixture);
    const page = owner(approvals);
    const first = page.challenge(id, 'review');
    expect(page.challenge(id, 'review')).toBe(first);
    expect(approvals.review(id, first, passkey.assert(first, { flags: USER_PRESENT }), verification))
      .toMatchObject({ ok: false, reason: 'user_verification' });
    expect(approvals.review(id, first, createFixturePasskey().assert(first), verification))
      .toMatchObject({ ok: false, reason: 'unknown_credential' });
    expect(page.challenge(id, 'review')).toBe(first);
    const assertion = passkey.assert(first);
    const reviewed = approvals.review(id, first, assertion, verification);
    expect(reviewed).toMatchObject({ ok: true });
    // The used challenge is no longer current. An assertion over it does not answer the current one either.
    expect(approvals.review(id, first, assertion, verification)).toMatchObject({ ok: false, reason: 'stale' });
    const next = page.challenge(id, 'review');
    expect(next).not.toBe(first);
    expect(approvals.review(id, next, assertion, verification)).toMatchObject({ ok: false, reason: 'challenge' });
    // A review assertion never approves, even for the current approval challenge.
    if (!reviewed.ok) throw new Error('Review refused.');
    const approval = page.challenge(id, 'approve', reviewed.review);
    expect(approval).not.toBe(next);
    for (const [challenge, credential, reason] of [
      [first, assertion, 'stale'], [approval, assertion, 'challenge'], [next, passkey.assert(next), 'stale'],
    ] as const) {
      expect(await approvals.decide(id, { decision: 'approve', review: reviewed.review, challenge, credential }, verification))
        .toMatchObject({ ok: false, reason });
    }
    expect(await approvals.decide(id, {
      decision: 'approve', review: reviewed.review, challenge: approval, credential: passkey.assert(approval, { flags: USER_PRESENT }),
    }, verification)).toMatchObject({ ok: false, reason: 'user_verification' });
    expect(approvals.status(id)).toMatchObject({ ok: true, approval: { status: 'pending' } });
    expect(fixture.execute).not.toHaveBeenCalled();
    expect(await page.approve(id)).toMatchObject({ ok: true, approval: { status: 'completed' } });
  });

  it('derives every challenge from the approval it belongs to', async () => {
    const approvals = createOwnerApprovals();
    const fixture = operation();
    // Two requests for the same content in the same instant still get different challenges.
    const [a, b] = [await pending(approvals, fixture), await pending(approvals, fixture, requestFor('Exact content.', { binding: 'b' }))];
    const page = owner(approvals);
    const challenge = page.challenge(a.id, 'review');
    expect(page.challenge(b.id, 'review')).not.toBe(challenge);
    expect(approvals.review(b.id, challenge, passkey.assert(challenge), verification)).toMatchObject({ ok: false, reason: 'stale' });
    const token = page.reviewToken(a.id);
    const approval = page.challenge(a.id, 'approve', token);
    const bToken = page.reviewToken(b.id);
    expect(await approvals.decide(b.id, { decision: 'approve', review: bToken, challenge: approval, credential: passkey.assert(approval) },
      verification)).toMatchObject({ ok: false, reason: 'stale' });
    expect(fixture.execute).not.toHaveBeenCalled();
  });

  it('expires a pending approval, refuses it from then on, and forgets it later', async () => {
    const time = clock();
    const approvals = createOwnerApprovals({ now: time.now });
    const fixture = operation();
    const { id } = await pending(approvals, fixture);
    const token = owner(approvals).reviewToken(id);
    const late = owner(approvals).challenge(id, 'approve', token);
    time.advance(OWNER_APPROVAL_TTL_MS);
    expect(approvals.status(id)).toMatchObject({ ok: true, approval: { status: 'expired' } });
    expect(await approvals.decide(id, { decision: 'approve', review: token, challenge: late, credential: passkey.assert(late) },
      verification)).toMatchObject({ ok: false, error: 'closed', approval: { status: 'expired' } });
    expect(approvals.challenge(id, 'review')).toMatchObject({ ok: false, error: 'closed' });
    // The same request then gets a new approval with a new window.
    const renewed = await pending(approvals, fixture);
    expect(renewed.id).not.toBe(id);
    expect(renewed.expiresAt).toBe(time.now() + OWNER_APPROVAL_TTL_MS);
    time.advance(RETENTION_MS - OWNER_APPROVAL_TTL_MS);
    expect(approvals.status(id)).toEqual({ ok: false, error: 'not_found' });
    expect(fixture.execute).not.toHaveBeenCalled();
  });

  it('keeps an approval decided just before it expires', async () => {
    const time = clock();
    const approvals = createOwnerApprovals({ now: time.now });
    const fixture = operation();
    const { id } = await pending(approvals, fixture);
    time.advance(OWNER_APPROVAL_TTL_MS - 1);
    expect(await owner(approvals).approve(id)).toMatchObject({ ok: true, approval: { status: 'completed' } });
    time.advance(RETENTION_MS - OWNER_APPROVAL_TTL_MS);
    expect(approvals.status(id)).toMatchObject({ ok: true, approval: { status: 'completed' } });
    time.advance(1);
    expect(approvals.status(id)).toEqual({ ok: false, error: 'not_found' });
  });

  it('limits the approvals that wait for the owner', async () => {
    const approvals = createOwnerApprovals();
    const fixture = operation();
    const request = (frontend: string, binding: number) => approvals.request(fixture, requestFor('Content.', {
      frontend, binding: String(binding),
    }));
    for (let binding = 0; binding < 16; binding += 1) expect(await request('claude', binding)).toMatchObject({ kind: 'pending' });
    expect(await request('claude', 16)).toEqual({ kind: 'unavailable' });
    expect(await approvals.request(fixture, requestFor('Content.', { owner: 'owner-b', binding: '16' }))).toMatchObject({ kind: 'pending' });
    // At most 256 records in all. A decided one makes room; a waiting one never does.
    for (let frontend = 1; frontend < 16; frontend += 1) {
      for (let binding = 0; binding < 16; binding += 1) await request(`frontend-${frontend}`, binding);
    }
    const last = await request('frontend-16', 0);
    expect(last).toEqual({ kind: 'unavailable' });
    const first = await approvals.request(fixture, requestFor('Content.', { binding: '0' }));
    if (first.kind !== 'pending') throw new Error('Expected the first approval to wait.');
    await owner(approvals).deny(first.id);
    expect(await request('frontend-16', 0)).toMatchObject({ kind: 'pending' });
    expect(approvals.status(first.id)).toEqual({ ok: false, error: 'not_found' });
  });

  it('leaves the outcome unknown when the operation throws, and runs it again on the next request', async () => {
    const approvals = createOwnerApprovals();
    const fixture = operation();
    fixture.execute.mockRejectedValueOnce(new Error('Storage unavailable.'));
    const { id } = await pending(approvals, fixture);
    const decided = await owner(approvals).approve(id);
    expect(decided).toEqual({ ok: true, approval: expect.objectContaining({ status: 'approved' }) });
    expect(decided.ok && decided.approval.outcome).toBeFalsy();
    expect(await approvals.request(fixture, requestFor('Exact content.'))).toEqual({ kind: 'completed' });
    expect(fixture.execute).toHaveBeenCalledTimes(2);
    expect(approvals.status(id)).toMatchObject({ ok: true, approval: { status: 'completed', outcome: { status: 'completed' } } });
    // Other content for an approved request is refused while its operation is unfinished.
    const unfinished = await pending(approvals, fixture, requestFor('Second.', { binding: 'request-2' }));
    fixture.execute.mockRejectedValueOnce(new Error('Storage unavailable.'));
    await owner(approvals).approve(unfinished.id);
    expect(await approvals.request(fixture, requestFor('Changed.', { binding: 'request-2' }))).toEqual({ kind: 'conflict' });
    await expect(approvals.request(fixture, requestFor('Second.', { binding: 'request-2' }))).resolves.toEqual({ kind: 'completed' });
  });

  it('runs an operation again after it throws before it returns a promise', async () => {
    const approvals = createOwnerApprovals();
    const fixture = operation();
    fixture.execute.mockImplementationOnce(() => { throw new Error('Storage unavailable.'); });
    const { id } = await pending(approvals, fixture);
    expect(await owner(approvals).approve(id)).toEqual({ ok: true, approval: expect.objectContaining({ status: 'approved' }) });
    expect(await approvals.request(fixture, requestFor('Exact content.'))).toEqual({ kind: 'completed' });
    expect(fixture.execute).toHaveBeenCalledTimes(2);
  });

  it('treats a failure that the operation returns as final', async () => {
    const approvals = createOwnerApprovals();
    const fixture = operation(async () => ({ status: 'failed', code: 'FIXTURE_LIMIT', message: 'Limit reached.' }));
    const { id } = await pending(approvals, fixture);
    expect(await owner(approvals).approve(id)).toMatchObject({ ok: true, approval: {
      status: 'failed', outcome: { status: 'failed', code: 'FIXTURE_LIMIT', message: 'Limit reached.' },
    } });
    expect(await approvals.request(fixture, requestFor('Exact content.'))).toEqual({ kind: 'failed', code: 'FIXTURE_LIMIT' });
    expect(fixture.execute).toHaveBeenCalledTimes(1);
  });

  it('runs one operation however many decisions and requests arrive together', async () => {
    let finish!: () => void;
    const fixture = operation(() => new Promise(resolve => { finish = () => resolve({ status: 'completed' }); }));
    const approvals = createOwnerApprovals({ waitMs: 5 });
    const { id } = await pending(approvals, fixture);
    const page = owner(approvals);
    const tokens = [page.reviewToken(id), page.reviewToken(id), page.reviewToken(id)];
    const challenge = page.challenge(id, 'approve', tokens[0]);
    const decisions = await Promise.all(tokens.map(review =>
      approvals.decide(id, { decision: 'approve', review, challenge, credential: passkey.assert(challenge) }, verification)));
    expect(decisions.filter(result => result.ok)).toEqual([{ ok: true, approval: expect.objectContaining({ status: 'approved' }) }]);
    expect(decisions.filter(result => !result.ok)).toEqual([
      expect.objectContaining({ error: 'closed' }), expect.objectContaining({ error: 'closed' }),
    ]);
    const waiting = Promise.all([1, 2, 3].map(() => approvals.request(fixture, requestFor('Exact content.'))));
    await new Promise(resolve => setImmediate(resolve));
    finish();
    expect(await waiting).toEqual([{ kind: 'completed' }, { kind: 'completed' }, { kind: 'completed' }]);
    expect(fixture.execute).toHaveBeenCalledTimes(1);
  });

  it('asks an operation to stop after thirty seconds, but keeps its one run until the operation ends', async () => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
    let finish!: (outcome: OwnerApprovalOutcome) => void;
    let signal: AbortSignal | undefined;
    const fixture = operation(() => {
      signal = getRequestAbortSignal();
      return new Promise(resolve => { finish = resolve; });
    });
    const approvals = createOwnerApprovals({ waitMs: 1 });
    const { id } = await pending(approvals, fixture);
    const decided = owner(approvals).approve(id);
    await jest.advanceTimersByTimeAsync(1);
    expect(await decided).toMatchObject({ ok: true, approval: { status: 'approved' } });
    // A repeated request waits thirty seconds for the run, and then reports that it is still going. The run started a
    // millisecond earlier, so its deadline comes just before the end of that wait.
    const waited = expect(approvals.request(fixture, requestFor('Exact content.'))).rejects.toThrow('The approved operation is still running.');
    await jest.advanceTimersByTimeAsync(29_998);
    expect(signal?.aborted).toBe(false);
    await jest.advanceTimersByTimeAsync(2);
    await waited;
    expect(signal?.aborted).toBe(true);
    expect(approvals.status(id)).toMatchObject({ ok: true, approval: { status: 'approved' } });
    // This operation does not stop, so it may still change something. The next request joins its run.
    const joined = approvals.request(fixture, requestFor('Exact content.'));
    await jest.advanceTimersByTimeAsync(1);
    expect(fixture.execute).toHaveBeenCalledTimes(1);
    finish({ status: 'completed' });
    expect(await joined).toEqual({ kind: 'completed' });
    expect(approvals.status(id)).toMatchObject({ ok: true, approval: { status: 'completed', outcome: { status: 'completed' } } });
    expect(fixture.execute).toHaveBeenCalledTimes(1);
  });

  it('records how an operation ended when nothing waits for it any more', async () => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
    let finish!: (outcome: OwnerApprovalOutcome) => void;
    const fixture = operation(() => new Promise(resolve => { finish = resolve; }));
    const approvals = createOwnerApprovals({ waitMs: 1 });
    const { id } = await pending(approvals, fixture);
    const decided = owner(approvals).approve(id);
    await jest.advanceTimersByTimeAsync(1);
    expect(await decided).toMatchObject({ ok: true, approval: { status: 'approved' } });
    // The page stopped waiting, and the operation outlasts its deadline before it ends.
    await jest.advanceTimersByTimeAsync(31_000);
    finish({ status: 'failed', code: 'FIXTURE_LIMIT', message: 'Limit reached.' });
    await new Promise(resolve => setImmediate(resolve));
    expect(approvals.status(id)).toMatchObject({ ok: true, approval: {
      status: 'failed', outcome: { status: 'failed', code: 'FIXTURE_LIMIT', message: 'Limit reached.' },
    } });
    expect(await approvals.request(fixture, requestFor('Exact content.'))).toEqual({ kind: 'failed', code: 'FIXTURE_LIMIT' });
    expect(fixture.execute).toHaveBeenCalledTimes(1);
  });

  it('keeps an approval while its operation runs, even past thirty minutes, and forgets it once the operation ends', async () => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
    let finish!: (outcome: OwnerApprovalOutcome) => void;
    const fixture = operation(() => new Promise(resolve => { finish = resolve; }));
    const approvals = createOwnerApprovals({ waitMs: 1 });
    const { id } = await pending(approvals, fixture);
    const decided = owner(approvals).approve(id);
    await jest.advanceTimersByTimeAsync(1);
    expect(await decided).toMatchObject({ ok: true, approval: { status: 'approved' } });
    await jest.advanceTimersByTimeAsync(31 * 60_000);
    expect(approvals.status(id)).toMatchObject({ ok: true, approval: { status: 'approved' } });
    // The repeated request joins the run instead of asking the owner again.
    const joined = approvals.request(fixture, requestFor('Exact content.'));
    await jest.advanceTimersByTimeAsync(1);
    finish({ status: 'completed' });
    expect(await joined).toEqual({ kind: 'completed' });
    expect(fixture.execute).toHaveBeenCalledTimes(1);
    expect(approvals.status(id)).toEqual({ ok: false, error: 'not_found' });
  });

  it('forgets an approved approval thirty minutes after its request once no run is under way, so the owner decides again', async () => {
    const time = clock();
    const approvals = createOwnerApprovals({ now: time.now });
    const fixture = operation();
    fixture.execute.mockRejectedValueOnce(new Error('Storage unavailable.'));
    const { id } = await pending(approvals, fixture);
    expect(await owner(approvals).approve(id)).toMatchObject({ ok: true, approval: { status: 'approved' } });
    time.advance(RETENTION_MS - 1);
    expect(approvals.status(id)).toMatchObject({ ok: true, approval: { status: 'approved' } });
    time.advance(1);
    expect(approvals.status(id)).toEqual({ ok: false, error: 'not_found' });
    expect(await approvals.request(fixture, requestFor('Exact content.'))).toMatchObject({ kind: 'pending' });
    expect(fixture.execute).toHaveBeenCalledTimes(1);
  });

  it('runs an operation again after a run ends without an outcome, such as one that stops at its deadline', async () => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
    const fixture = operation(() => new Promise((_resolve, reject) => {
      const signal = getRequestAbortSignal()!;
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    }));
    const approvals = createOwnerApprovals({ waitMs: 1 });
    const { id } = await pending(approvals, fixture);
    const decided = owner(approvals).approve(id);
    await jest.advanceTimersByTimeAsync(1);
    expect(await decided).toMatchObject({ ok: true, approval: { status: 'approved' } });
    const stopped = expect(approvals.request(fixture, requestFor('Exact content.'))).rejects.toThrow('The approved operation timed out.');
    await jest.advanceTimersByTimeAsync(30_000);
    await stopped;
    expect(approvals.status(id)).toMatchObject({ ok: true, approval: { status: 'approved' } });
    fixture.execute.mockResolvedValueOnce({ status: 'completed' });
    expect(await approvals.request(fixture, requestFor('Exact content.'))).toEqual({ kind: 'completed' });
    expect(fixture.execute).toHaveBeenCalledTimes(2);
  });

  it('treats an unknown, malformed or forged ID as missing', async () => {
    const approvals = createOwnerApprovals();
    const { id } = await pending(approvals, operation());
    for (const forged of [undefined, null, 7, '', 'A'.repeat(43), `${id}=`, `${id}A`, id.slice(1), [id], { id }]) {
      expect(approvals.status(forged)).toEqual({ ok: false, error: 'not_found' });
      expect(approvals.challenge(forged, 'review')).toEqual({ ok: false, error: 'not_found' });
    }
  });
});
