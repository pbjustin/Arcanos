import express, { type Request, type RequestHandler, type Response } from 'express';
import { TextDecoder } from 'node:util';
import { config as runtimeConfig } from '@platform/runtime/config.js';
import { createRateLimitMiddleware } from '@platform/runtime/security.js';
import {
  passkeyRequestOptions, type PasskeyCredential, type PasskeyRelyingParty,
} from '@shared/security/passkeyAssertion.js';
import { isRecord } from '@shared/typeGuards.js';
import type {
  OwnerApprovalFailure, OwnerApprovals, OwnerApprovalSummary, OwnerApprovalVerification,
} from '@services/ownerApprovals.js';
import { resolvePublicProviderClientIdentity } from '@transport/http/middleware/publicProviderAdmission.js';
import { ownerApprovalPage, passkeySetupPage } from './ownerApprovalPage.js';

/**
 * The owner's approval page and its JSON endpoints. They accept no bearer token or cookie: the only proof that counts
 * is a passkey assertion over a challenge for one approval, made on this exact origin. Pages are static, so fetching a
 * link never decides anything, and every change of state is a same-origin JSON POST.
 *
 * Mount this router before CORS and the broad body parsers: it answers every method on its paths itself.
 */

export type OwnerApprovalSite =
  | { readonly status: 'disabled' | 'unavailable' }
  | {
    readonly status: 'ready';
    readonly relyingParty: PasskeyRelyingParty;
    /** The registered passkeys. With none, the pages work and every decision is refused. */
    readonly credentials: readonly PasskeyCredential[];
    /** The setting that holds the passkeys, named on the setup page. */
    readonly passkeySetting: string;
  };

const PASSKEY_TIMEOUT_MS = 120_000;
const MAX_BODY_BYTES = 16_384;
const fatalUtf8Decoder = new TextDecoder('utf-8', { fatal: true });
const jsonContentType = /^[\t ]*application\/json(?:[\t ]*;[\t ]*charset[\t ]*=[\t ]*(?:utf-8|"utf-8"))?[\t ]*$/i;

/** Every response of these paths, errors included: nothing caches, frames, embeds or refers from them. */
function setCommonHeaders(res: Response): void {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  res.setHeader('Content-Security-Policy', "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
}

/** A body with exactly these fields. */
function hasFields(body: unknown, required: readonly string[], optional: readonly string[] = []): body is Record<string, unknown> {
  return isRecord(body) && required.every(field => Object.hasOwn(body, field))
    && Object.keys(body).every(field => required.includes(field) || optional.includes(field));
}

const sendError = (res: Response, status: number, error: string, approval?: OwnerApprovalSummary) =>
  res.status(status).json(approval ? { error, approval } : { error });

export function createOwnerApprovalRouter(options: {
  /** The page's exact path. The JSON endpoints and the setup page are below it. */
  readonly path: string;
  readonly approvals: OwnerApprovals;
  readonly site: OwnerApprovalSite;
  /** Whether ARCANOS currently refuses protected changes. An approval waits while it does. */
  readonly isUnsafe: () => boolean;
}) {
  const { path, approvals, site, isUnsafe } = options;
  const router = express.Router({ caseSensitive: true, strict: true });
  const setupPath = `${path}/setup`;
  const endpoints = ['status', 'challenge', 'review', 'decide'].map(name => `${path}/${name}`);
  const pages = [path, setupPath];
  const approvalPage = ownerApprovalPage(path);
  const setupPage = site.status === 'ready' ? passkeySetupPage(site.relyingParty.rpId, site.passkeySetting) : undefined;
  const verification: OwnerApprovalVerification | undefined = site.status === 'ready' && site.credentials.length
    ? { relyingParty: site.relyingParty, credentials: site.credentials } : undefined;

  router.all([...pages, ...endpoints], (_req, res, next) => {
    setCommonHeaders(res);
    if (site.status !== 'ready') {
      sendError(res, site.status === 'disabled' ? 404 : 503, 'APPROVAL_UNAVAILABLE');
      return;
    }
    next();
  });
  router.all([...pages, ...endpoints], createRateLimitMiddleware({
    bucketName: 'owner-approval-client', maxRequests: 120, windowMs: 60_000,
    keyGenerator: req => resolvePublicProviderClientIdentity(req, {
      trustRailwayRealIp: runtimeConfig.limits.publicProviderTrustRailwayRealIp,
    }),
  }));

  router.get(path, (_req, res) => {
    res.set(approvalPage.headers).status(200).send(approvalPage.html);
  });
  router.get(setupPath, (_req, res) => {
    res.set(setupPage!.headers).status(200).send(setupPage!.html);
  });

  const parse = express.json({ limit: MAX_BODY_BYTES, strict: true, inflate: false, verify: (_req, _res, body) => {
    fatalUtf8Decoder.decode(body);
  } });
  /**
   * Only this origin's own page may post. A browser always names the origin of a POST it sends from a page, a JSON
   * body cannot come from a plain form, and nothing here answers a preflight, so another site cannot post at all.
   */
  const accept: RequestHandler = (req, res, next) => {
    const fetchSite = req.get('sec-fetch-site');
    if (site.status !== 'ready' || req.get('origin') !== site.relyingParty.origin
      || (fetchSite !== undefined && fetchSite !== 'same-origin')) {
      req.logger?.warn('approval.origin.denied', { path: req.path });
      sendError(res, 403, 'APPROVAL_ORIGIN_DENIED');
      return;
    }
    if (!jsonContentType.test(req.get('content-type') ?? '')) {
      sendError(res, 415, 'APPROVAL_REQUEST_INVALID');
      return;
    }
    // Parser errors stay here, because the shared error handler would log part of the body.
    parse(req, res, error => {
      if (error) {
        sendError(res, error.status === 413 ? 413 : 400, 'APPROVAL_REQUEST_INVALID');
        return;
      }
      if (!verification) {
        sendError(res, 503, 'APPROVAL_UNAVAILABLE');
        return;
      }
      next();
    });
  };

  /** Answer a failure without saying more than the caller could already see. Only outcome codes are logged. */
  const fail = (req: Request, res: Response, failure: OwnerApprovalFailure) => {
    if (failure.error === 'not_found') {
      sendError(res, 404, 'APPROVAL_NOT_FOUND');
      return;
    }
    if (failure.error === 'closed') {
      sendError(res, 409, 'APPROVAL_CLOSED', failure.approval);
      return;
    }
    req.logger?.warn('approval.verification.failed', {
      operation: failure.approval.operation, frontend: failure.approval.frontend, reason: failure.reason,
    });
    // A review that lapsed or is missing needs a new review, and a challenge that is no longer current needs another tap,
    // not another passkey. Saying so reveals nothing: anyone with the link can read the current challenge.
    const code = failure.reason === 'review' ? 'APPROVAL_REVIEW_REQUIRED'
      : failure.reason === 'stale' ? 'APPROVAL_CHALLENGE_STALE' : 'APPROVAL_VERIFICATION_FAILED';
    sendError(res, 403, code, failure.approval);
  };
  const invalid = (res: Response) => sendError(res, 400, 'APPROVAL_REQUEST_INVALID');

  router.post(`${path}/status`, accept, (req, res) => {
    if (!hasFields(req.body, ['approval'])) return invalid(res);
    const result = approvals.status(req.body.approval);
    if (!result.ok) return fail(req, res, result);
    res.json({ approval: result.approval });
  });

  router.post(`${path}/challenge`, accept, (req, res) => {
    const { body } = req;
    if (!hasFields(body, ['approval', 'intent'], ['review'])) return invalid(res);
    // Reviewing comes first, so only an approval challenge carries the review.
    const intent = body.intent === 'approve' ? 'approve' : body.intent === 'review' && body.review === undefined ? 'review' : undefined;
    if (!intent) return invalid(res);
    const result = approvals.challenge(body.approval, intent, body.review);
    if (!result.ok) return fail(req, res, result);
    // Approving waits until ARCANOS accepts protected changes again, so the owner is not asked for a passkey in vain.
    if (intent === 'approve' && isUnsafe()) return sendError(res, 503, 'APPROVAL_UNAVAILABLE', result.approval);
    res.json({
      approval: result.approval,
      passkey: passkeyRequestOptions(verification!.relyingParty, verification!.credentials, result.challenge, PASSKEY_TIMEOUT_MS),
    });
  });

  router.post(`${path}/review`, accept, (req, res) => {
    if (!hasFields(req.body, ['approval', 'challenge', 'credential'])) return invalid(res);
    const result = approvals.review(req.body.approval, req.body.challenge, req.body.credential, verification!);
    if (!result.ok) return fail(req, res, result);
    req.logger?.info('approval.reviewed', { operation: result.approval.operation, frontend: result.approval.frontend });
    res.json({ approval: result.approval, presentation: result.presentation, review: result.review });
  });

  router.post(`${path}/decide`, accept, async (req, res) => {
    const { body } = req;
    const deny = hasFields(body, ['approval', 'decision', 'review']) && body.decision === 'deny';
    if (!deny && !(hasFields(body, ['approval', 'decision', 'review', 'challenge', 'credential']) && body.decision === 'approve')) {
      return invalid(res);
    }
    // Denying is always safe. Approving waits until ARCANOS accepts protected changes again, but an unknown or closed
    // approval reports that first, so the page never says that nothing changed about a decided approval.
    if (!deny && isUnsafe()) {
      const current = approvals.status(body.approval);
      if (!current.ok) return fail(req, res, current);
      if (current.approval.status !== 'pending') return sendError(res, 409, 'APPROVAL_CLOSED', current.approval);
      return sendError(res, 503, 'APPROVAL_UNAVAILABLE', current.approval);
    }
    let result: Awaited<ReturnType<OwnerApprovals['decide']>>;
    try {
      result = await approvals.decide(body.approval, deny
        ? { decision: 'deny', review: body.review }
        : { decision: 'approve', review: body.review, challenge: body.challenge, credential: body.credential }, verification!);
    } catch {
      return sendError(res, 503, 'APPROVAL_UNAVAILABLE');
    }
    if (!result.ok) return fail(req, res, result);
    req.logger?.info('approval.decided', {
      operation: result.approval.operation, frontend: result.approval.frontend, decision: deny ? 'deny' : 'approve',
      outcome: result.approval.outcome?.status === 'failed' ? result.approval.outcome.code : result.approval.status,
    });
    res.json({ approval: result.approval });
  });

  // Every other method ends here, OPTIONS included, so CORS never answers for these paths.
  router.all(pages, (_req, res) => {
    res.status(405).set('Allow', 'GET, HEAD').json({ error: 'APPROVAL_METHOD_UNSUPPORTED' });
  });
  router.all(endpoints, (_req, res) => {
    res.status(405).set('Allow', 'POST').json({ error: 'APPROVAL_METHOD_UNSUPPORTED' });
  });
  return router;
}
