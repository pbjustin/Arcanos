import request from 'supertest';
import { CORE_APPROVAL_PATH } from '@shared/chatgpt/coreMcpContract.js';
import {
  FIXTURE_APPROVAL_ORIGIN, FIXTURE_RELYING_PARTY, type FixtureAssertionOptions, type FixturePasskey,
} from './fixturePasskey.js';

/** The approval ID in an approval link. Browsers keep it in the fragment, which they never send. */
export function approvalIdOf(approvalUrl: string): string {
  return new URL(approvalUrl).hash.slice(1);
}

/**
 * What the owner's browser does on the approval page: the same-origin JSON posts that the page script sends, with the
 * owner's passkey answering each challenge. Options change one request at a time. `site` names the page's origin and
 * relying party when they are not the fixture resource's. This helper mocks nothing, so database suites can use it.
 */
export function approvalPage(
  app: Parameters<typeof request>[0], passkey: FixturePasskey,
  site: { readonly origin: string; readonly rpId: string } = { origin: FIXTURE_APPROVAL_ORIGIN, rpId: FIXTURE_RELYING_PARTY },
) {
  const assert = (challenge: string, options?: FixtureAssertionOptions) =>
    passkey.assert(challenge, { origin: site.origin, rpId: site.rpId, ...options });
  const post = (endpoint: string, body: unknown, headers: Record<string, string> = {}) =>
    request(app).post(`${CORE_APPROVAL_PATH}/${endpoint}`)
      .set({ Origin: site.origin, 'Sec-Fetch-Site': 'same-origin', 'Content-Type': 'application/json', ...headers })
      .send(JSON.stringify(body));
  const page = {
    post,
    status: (approval: string) => post('status', { approval }),
    challenge: (approval: string, intent: 'review' | 'approve', review?: string) =>
      post('challenge', intent === 'approve' ? { approval, intent, review } : { approval, intent }),
    /** Verify with the passkey and read the content. */
    async review(approval: string, options?: FixtureAssertionOptions) {
      const issued = await page.challenge(approval, 'review');
      if (issued.status !== 200) return issued;
      const { challenge } = issued.body.passkey;
      return post('review', { approval, challenge, credential: assert(challenge, options) });
    },
    /** Review, then approve with a second passkey assertion. */
    async approve(approval: string, options?: FixtureAssertionOptions) {
      const reviewed = await page.review(approval);
      if (reviewed.status !== 200) return reviewed;
      const issued = await page.challenge(approval, 'approve', reviewed.body.review);
      if (issued.status !== 200) return issued;
      const { challenge } = issued.body.passkey;
      return post('decide', {
        approval, decision: 'approve', review: reviewed.body.review, challenge, credential: assert(challenge, options),
      });
    },
    /** Review, then deny. */
    async deny(approval: string) {
      const reviewed = await page.review(approval);
      if (reviewed.status !== 200) return reviewed;
      return post('decide', { approval, decision: 'deny', review: reviewed.body.review });
    },
  };
  return page;
}
