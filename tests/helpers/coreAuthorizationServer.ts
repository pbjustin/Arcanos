import { createHash, randomUUID } from 'node:crypto';
import type { OAuthClientProvider } from '@modelcontextprotocol/sdk/client/auth.js';
import type { OAuthTokens } from '@modelcontextprotocol/sdk/shared/auth.js';
import { coreEnvironment, coreToken, signingKeySet } from './coreMcpBackend.js';

/**
 * An in-process stand-in for the configured authorization server. It applies the rules Core relies on:
 * registered clients and exact redirects, PKCE S256, one resource, per-client permissions, RFC 9068
 * access tokens, and rotating refresh tokens whose reuse revokes the grant.
 */
interface RegisteredClient { redirectUri: string; permissions: readonly string[] }
interface Grant { clientId: string; scope: string; revoked: boolean }

const issuer = coreEnvironment.CHATGPT_CORE_ISSUER;
const resource = coreEnvironment.CHATGPT_CORE_RESOURCE;
const reply = (status: number, body: unknown) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

export class FixtureAuthorizationServer {
  readonly requests: string[] = [];
  private readonly codes = new Map<string, { grant: Grant; challenge: string; redirectUri: string }>();
  private readonly refreshTokens = new Map<string, { grant: Grant; used: boolean }>();

  constructor(private readonly clients: Map<string, RegisteredClient>) {}

  /** The owner signs in and approves the requested permissions that this client may hold. */
  approve(request: URL, permissions?: readonly string[]): string {
    const query = request.searchParams;
    const clientId = query.get('client_id') ?? '';
    const client = this.clients.get(clientId);
    const challenge = query.get('code_challenge') ?? '';
    if (request.origin !== new URL(issuer).origin || !client || query.get('redirect_uri') !== client.redirectUri
      || query.get('response_type') !== 'code' || query.get('code_challenge_method') !== 'S256' || !/^[\w-]{43}$/u.test(challenge)
      || query.get('resource') !== resource) throw new Error('Authorization request rejected.');
    const allowed = new Set(['offline_access', ...client.permissions.filter(name => !permissions || permissions.includes(name))]);
    const scope = (query.get('scope') ?? '').split(' ').filter(name => allowed.has(name)).join(' ');
    const code = randomUUID();
    this.codes.set(code, { grant: { clientId, scope, revoked: false }, challenge, redirectUri: client.redirectUri });
    return code;
  }

  /** The owner removes one application's grant. Other clients keep theirs. */
  revokeGrants(clientId: string) {
    for (const { grant } of this.refreshTokens.values()) if (grant.clientId === clientId) grant.revoked = true;
  }

  async handle(url: URL, init: RequestInit = {}): Promise<Response> {
    this.requests.push(`${init.method ?? 'GET'} ${url.pathname}`);
    if (url.pathname === '/.well-known/oauth-authorization-server') {
      return reply(200, {
        issuer, authorization_endpoint: `${issuer}authorize`, token_endpoint: `${issuer}oauth/token`,
        jwks_uri: coreEnvironment.CHATGPT_CORE_JWKS_URL, response_types_supported: ['code'],
        grant_types_supported: ['authorization_code', 'refresh_token'], code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: ['none'], scopes_supported: ['openid', 'offline_access'],
      });
    }
    if (url.pathname === '/jwks') return reply(200, signingKeySet);
    if (url.pathname !== '/oauth/token') return reply(404, { error: 'not_found' });
    const form = new URLSearchParams(String(init.body));
    if (!this.clients.has(form.get('client_id') ?? '')) return reply(401, { error: 'invalid_client' });
    return form.get('grant_type') === 'refresh_token' ? this.refresh(form) : this.exchange(form);
  }

  private async exchange(form: URLSearchParams) {
    const code = this.codes.get(form.get('code') ?? '');
    this.codes.delete(form.get('code') ?? '');
    if (!code || code.grant.clientId !== form.get('client_id') || code.redirectUri !== form.get('redirect_uri')
      || form.get('resource') !== resource
      || createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url') !== code.challenge) {
      return reply(400, { error: 'invalid_grant' });
    }
    return this.issue(code.grant);
  }

  private async refresh(form: URLSearchParams) {
    const prior = this.refreshTokens.get(form.get('refresh_token') ?? '');
    if (prior?.used) prior.grant.revoked = true;
    if (!prior || prior.grant.revoked || prior.grant.clientId !== form.get('client_id')) return reply(400, { error: 'invalid_grant' });
    prior.used = true;
    return this.issue(prior.grant);
  }

  private async issue(grant: Grant) {
    const renewable = grant.scope.split(' ').includes('offline_access');
    const refreshToken = randomUUID();
    if (renewable) this.refreshTokens.set(refreshToken, { grant, used: false });
    return reply(200, {
      access_token: await coreToken({ client_id: grant.clientId, scope: grant.scope, jti: randomUUID() }),
      token_type: 'Bearer', expires_in: 300, scope: grant.scope, ...(renewable ? { refresh_token: refreshToken } : {}),
    });
  }
}

/**
 * A hosted connector using a pre-registered public client. Like Claude's documented behavior it requests
 * the challenged scopes and adds `offline_access` when the authorization server advertises it.
 */
export class FixtureConnector implements OAuthClientProvider {
  authorizationUrl?: URL;
  credentials?: OAuthTokens;
  private verifier = '';
  constructor(private readonly clientId: string, readonly redirectUrl: string, private readonly renewable = true) {}
  get clientMetadata() { return { redirect_uris: [this.redirectUrl], token_endpoint_auth_method: 'none' }; }
  clientInformation() { return { client_id: this.clientId, issuer }; }
  tokens() { return this.credentials; }
  saveTokens(tokens: OAuthTokens) { this.credentials = tokens; }
  redirectToAuthorization(url: URL) {
    if (this.renewable) url.searchParams.set('scope', `${url.searchParams.get('scope')} offline_access`);
    this.authorizationUrl = url;
  }
  saveCodeVerifier(verifier: string) { this.verifier = verifier; }
  codeVerifier() { return this.verifier; }
  invalidateCredentials() { this.credentials = undefined; }
}
