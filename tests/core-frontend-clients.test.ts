import { generateKeyPairSync } from 'node:crypto';
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import express from 'express';
import { SignJWT, createLocalJWKSet } from 'jose';
import request from 'supertest';
import {
  CORE_DIAGNOSTICS_SCOPE, CORE_MCP_PATH, CORE_MEMORY_READ_SCOPE, CORE_MEMORY_WRITE_SCOPE, CORE_METADATA_PATH,
  CORE_PRODUCTIVITY_READ_SCOPE, CORE_QUERY_SCOPE, CORE_SCOPES, coreMcpTools,
} from '@shared/chatgpt/coreMcpContract.js';
import {
  NO_EFFECTS, backend, coreApp, coreAuth, coreConfiguration, coreEnvironment, coreToken, initializeRequest, signingKeySet,
  toolCall, toolsList,
} from './helpers/coreMcpBackend.js';

const chatGptClient = coreEnvironment.CHATGPT_CORE_OAUTH_CLIENT_ID;
const claudeClient = 'claude-fixture-client';
const futureClient = 'future-fixture-client';
const approved = {
  CHATGPT_CORE_ADDITIONAL_OAUTH_CLIENTS: `claude=${claudeClient}, future-client=${futureClient}`,
  CHATGPT_CORE_INITIAL_SCOPES: CORE_SCOPES.join(' '),
};
const sessionId = 'a'.repeat(64);

function post(bearer?: string, overrides: Record<string, string | undefined> = approved) {
  const send = request(coreApp({ configuration: coreConfiguration(overrides) })).post(CORE_MCP_PATH)
    .set('Accept', 'application/json, text/event-stream');
  return bearer ? send.auth(bearer, { type: 'bearer' }) : send;
}

beforeEach(() => backend.reset());

describe('approved Core frontend configuration', () => {
  it('keeps the original single-client contract when no frontend setting is present', () => {
    expect(coreConfiguration()).toMatchObject({
      status: 'ready', oauthClientId: chatGptClient, additionalClients: [], initialScopes: [CORE_QUERY_SCOPE], allowedOrigins: [],
    });
  });

  it.each([
    ['CHATGPT_CORE_ADDITIONAL_OAUTH_CLIENTS', [
      `claude=${claudeClient},future-client=`,
      'claude', 'claude=', '=client', 'Claude=client', 'claude_web=client', '-claude=client', 'claude=two words',
      'claude=client,', 'claude=client;future=other', 'claude=one,claude=two', 'claude=client,future=client',
      'chatgpt=client', `claude=${chatGptClient}`, `${'a'.repeat(65)}=client`, `claude=${'a'.repeat(257)}`, 'claude=clíent',
      `claude=client,chatgpt=${chatGptClient}`,
    ]],
    ['CHATGPT_CORE_INITIAL_SCOPES', [
      CORE_MEMORY_READ_SCOPE, `${CORE_QUERY_SCOPE} ${CORE_QUERY_SCOPE}`, `${CORE_QUERY_SCOPE}  ${CORE_MEMORY_READ_SCOPE}`,
      `${CORE_QUERY_SCOPE},${CORE_MEMORY_READ_SCOPE}`, `${CORE_QUERY_SCOPE} offline_access`, `${CORE_QUERY_SCOPE} arcanos:tutor`, '*',
    ]],
    ['CHATGPT_CORE_ALLOWED_ORIGINS', [
      '*', 'null', 'claude.ai', 'http://claude.ai', 'https://claude.ai/path', 'https://user@claude.ai', 'https://claude.ai,nonsense',
    ]],
  ])('quarantines the whole extension when %s is malformed', async (name, values) => {
    const options = { ...approved, CHATGPT_CORE_ALLOWED_ORIGINS: 'https://browser.invalid' };
    for (const value of values) {
      expect([value, coreConfiguration({ ...options, [name]: value })]).toEqual([value, {
        ...coreConfiguration(), optionalFrontendConfigurationRejected: true,
      }]);
    }
    const overrides = { ...options, [name]: values[0] };
    expect(coreConfiguration({ ...overrides, CHATGPT_CORE_OAUTH_CLIENT_ID: undefined })).toEqual({ status: 'misconfigured' });
    const configuration = coreConfiguration(overrides);
    await request(coreApp({ configuration })).get(CORE_METADATA_PATH).expect(200);
    const legacy = await post(await coreToken(), overrides).send(toolsList).expect(200);
    expect(legacy.body.result.tools).toEqual(coreMcpTools);
    const extra = await post(await coreToken({ client_id: claudeClient }), overrides).send(toolsList)
      .expect(401, { error: 'CORE_AUTHORIZATION_REQUIRED' });
    expect(extra.headers['www-authenticate']).toContain(`scope="${CORE_QUERY_SCOPE}"`);
    await post(await coreToken(), overrides).set('Origin', 'https://browser.invalid').send(toolsList)
      .expect(403, { error: 'CORE_ORIGIN_DENIED' });
    expect(backend.effects()).toEqual(NO_EFFECTS);
  });

  it('fails closed for an invalid required ChatGPT client ID or no independently approved client', async () => {
    for (const value of [` ${chatGptClient}`, `${chatGptClient}\n`, 'a'.repeat(257)]) {
      expect(coreConfiguration({ ...approved, CHATGPT_CORE_OAUTH_CLIENT_ID: value })).toEqual({ status: 'misconfigured' });
    }
    const overrides = { ...approved, CHATGPT_CORE_OAUTH_CLIENT_ID: undefined, CHATGPT_CORE_ALLOWED_ORIGINS: '*' };
    const configuration = coreConfiguration(overrides);
    await request(coreApp({ configuration })).get(CORE_METADATA_PATH).expect(503, { error: 'CORE_INTEGRATION_UNAVAILABLE' });
    for (const clientId of [chatGptClient, claudeClient]) {
      await post(await coreToken({ client_id: clientId }), overrides).send(toolsList)
        .expect(503, { error: 'CORE_INTEGRATION_UNAVAILABLE' });
    }
    expect(backend.effects()).toEqual(NO_EFFECTS);
  });

  it('accepts the client identifier forms that authorization servers issue', () => {
    for (const oauthClientId of ['aB3dE5fG7hJ9kL1mN3pQ5rS7tU9vW1xY', 'tpc_AbC123', '1234-abc.apps.example.com',
      'a1b2c3d4-0000-4000-8000-000000000000', 'https://frontend.invalid/oauth/client-metadata']) {
      expect(coreConfiguration({ CHATGPT_CORE_ADDITIONAL_OAUTH_CLIENTS: `claude=${oauthClientId}` }))
        .toMatchObject({ additionalClients: [{ frontend: 'claude', oauthClientId }] });
    }
  });

  it.each([undefined, '', ' '])('treats the blank value %j as unset and still needs one approved client', async unset => {
    const optional = { CHATGPT_CORE_ADDITIONAL_OAUTH_CLIENTS: unset, CHATGPT_CORE_INITIAL_SCOPES: unset, CHATGPT_CORE_ALLOWED_ORIGINS: unset };
    expect(coreConfiguration(optional)).toEqual(coreConfiguration());
    expect(coreConfiguration({ CHATGPT_CORE_OAUTH_CLIENT_ID: unset })).toEqual({ status: 'misconfigured' });
    const withoutChatGpt = { ...approved, CHATGPT_CORE_OAUTH_CLIENT_ID: unset };
    await post(await coreToken({ client_id: claudeClient }), withoutChatGpt).send(toolsList).expect(200);
    await post(await coreToken(), withoutChatGpt).send(toolsList).expect(401, { error: 'CORE_AUTHORIZATION_REQUIRED' });
  });
});

describe('approved Core frontend authentication', () => {
  it.each([
    ['chatgpt', { client_id: chatGptClient }], ['claude', { client_id: claudeClient }],
    ['claude', { client_id: undefined, azp: claudeClient }], ['claude', { client_id: claudeClient, azp: claudeClient }],
    ['future-client', { client_id: futureClient }],
  ])('accepts %s from its signed client claims %j as the same owner', async (frontend, claims) => {
    const bearer = await coreToken(claims);
    await post(bearer).send(initializeRequest).expect(200);
    const { body } = await post(bearer).send(toolsList).expect(200);
    const expectedTools = frontend === 'chatgpt' ? coreMcpTools : coreMcpTools.filter(tool => tool.name !== 'writeCoreMemory');
    expect(body.result.tools).toEqual(expectedTools);
    await post(bearer).send(toolCall('readCoreProductivity', { view: 'focus' })).expect(200);
    await post(await coreToken()).send(toolCall('readCoreProductivity', { view: 'focus' })).expect(200);
    const [observed, original] = backend.productivityCalls as { actorKey: string }[];
    expect(observed).toEqual(original);
    expect(backend.events.filter(({ event }) => event === 'core.tool.completed')[0])
      .toEqual({ level: 'info', event: 'core.tool.completed', data: { frontend, tool: 'readCoreProductivity', outcome: 'ok' } });
  });

  it.each([
    ['an unknown client', { client_id: 'unknown-client' }, 401],
    ['missing client claims', { client_id: undefined }, 401],
    ['an empty client claim', { client_id: '' }, 401],
    ['a non-string client claim', { client_id: [claudeClient] }, 401],
    ['two approved but conflicting clients', { client_id: claudeClient, azp: chatGptClient }, 401],
    ['an approved and an unknown client', { client_id: claudeClient, azp: 'unknown-client' }, 401],
    ['another issuer', { iss: 'https://another-issuer.invalid/' }, 401],
    ['another owner', { sub: 'another-owner' }, 401],
    ['another audience', { aud: 'https://core-resource.invalid/chatgpt/mcp' }, 401],
    ['several audiences', { aud: [coreEnvironment.CHATGPT_CORE_RESOURCE, 'https://another.invalid'] }, 401],
    ['an expired token', { iat: 1, exp: 2 }, 401],
    ['a token issued in the future', { iat: 4_102_444_800, exp: 4_102_444_900 }, 401],
    ['no query scope', { scope: CORE_MEMORY_WRITE_SCOPE }, 403],
    ['renewal permission alone', { scope: 'offline_access' }, 403],
    ['a scope that only resembles a Core scope', { scope: 'arcanos:core:query:all' }, 403],
  ])('rejects %s before any effect', async (_label, claims, status) => {
    const bearer = await coreToken({ client_id: claudeClient, ...claims });
    for (const message of [initializeRequest, toolsList, toolCall('coreAsk', { prompt: 'Denied.', idempotencyKey: 'denied-request' })]) {
      const response = await post(bearer).send(message).expect(status, { error: 'CORE_AUTHORIZATION_REQUIRED' });
      expect(response.headers['www-authenticate']).toContain(status === 403 ? 'error="insufficient_scope"' : 'error="invalid_token"');
    }
    expect(backend.effects()).toEqual(NO_EFFECTS);
  });

  it('rejects wrong token types, foreign signatures, unsigned tokens and duplicate credentials', async () => {
    const valid = await coreToken({ client_id: claudeClient });
    const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const [header, payload] = valid.split('.');
    const forged = await new SignJWT(JSON.parse(Buffer.from(payload, 'base64url').toString()))
      .setProtectedHeader({ alg: 'ES256', typ: 'at+jwt', kid: 'core-fixture' }).sign(privateKey);
    const unsigned = `${Buffer.from(JSON.stringify({ alg: 'none', typ: 'at+jwt' })).toString('base64url')}.${payload}.`;
    for (const bearer of [await coreToken({ client_id: claudeClient }, 'JWT'), forged, unsigned, `${header}.${payload}.AAAA`, claudeClient]) {
      await post(bearer).send(toolsList).expect(401);
    }
    await post().set('Authorization', [`Bearer ${valid}`, `Bearer ${valid}`] as unknown as string).send(toolsList).expect(401);
    expect(backend.effects()).toEqual(NO_EFFECTS);
  });

  it('never treats a platform name supplied by the caller as identity', async () => {
    const disguise = { 'User-Agent': 'Claude-User', 'X-Arcanos-Frontend': 'claude', 'X-Client-Id': claudeClient };
    const claudeInitialize = { ...initializeRequest, params: { ...initializeRequest.params, clientInfo: { name: 'Claude', version: '1.0.0' } } };
    await post().set(disguise).send(claudeInitialize).expect(401);
    await post(await coreToken({ client_id: 'unknown-client' })).set(disguise).send(claudeInitialize).expect(401);
    const chatGpt = await coreToken({ scope: CORE_QUERY_SCOPE });
    const denied = await post(chatGpt).set(disguise).send(toolCall('readCoreMemory', { sessionId })).expect(200);
    expect(denied.body.result._meta['mcp/www_authenticate'][0]).toContain(CORE_MEMORY_READ_SCOPE);
  });

  it('removes one frontend without changing the other', async () => {
    const chatGpt = await coreToken();
    const claude = await coreToken({ client_id: claudeClient });
    const withoutClaude = { ...approved, CHATGPT_CORE_ADDITIONAL_OAUTH_CLIENTS: `future-client=${futureClient}` };
    const withoutChatGpt = { ...approved, CHATGPT_CORE_OAUTH_CLIENT_ID: undefined };
    for (const [overrides, accepted, removed] of [[withoutClaude, chatGpt, claude], [withoutChatGpt, claude, chatGpt]] as const) {
      await post(accepted, overrides).send(toolsList).expect(200);
      await post(removed, overrides).send(toolsList).expect(401, { error: 'CORE_AUTHORIZATION_REQUIRED' });
    }
    await post(await coreToken({ client_id: futureClient }), withoutClaude).send(toolsList).expect(200);
  });

  it('fetches signing keys once for all clients, also for a token with an unknown key', async () => {
    const fetchKeys = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json(signingKeySet));
    const verify = coreAuth.createCoreTokenVerifier(coreConfiguration(approved) as never, { readEnvironmentValue: () => undefined });
    const [, payload, signature] = (await coreToken()).split('.');
    const unknownKey = Buffer.from(JSON.stringify({ alg: 'ES256', typ: 'at+jwt', kid: 'unknown' })).toString('base64url');
    const started = Date.now();
    try {
      for (const client_id of [chatGptClient, claudeClient, futureClient]) {
        expect(await verify(`Bearer ${await coreToken({ client_id })}`)).toMatchObject({ ok: true });
      }
      expect(fetchKeys.mock.calls.map(([url]) => String(url))).toEqual([coreEnvironment.CHATGPT_CORE_JWKS_URL]);
      // Only one more request per 30 seconds, however many clients check the token.
      for (const [elapsed, requests] of [[1_000, 1], [40_000, 2], [41_000, 2]]) {
        const clock = jest.spyOn(Date, 'now').mockReturnValue(started + elapsed);
        const result = await verify(`Bearer ${unknownKey}.${payload}.${signature}`);
        clock.mockRestore();
        expect(result).toEqual({ ok: false, error: 'invalid_token', status: 401 });
        expect(fetchKeys).toHaveBeenCalledTimes(requests);
      }
    } finally {
      fetchKeys.mockRestore();
    }
  });

  it('never authorizes a copied principal', async () => {
    const verify = coreAuth.createCoreTokenVerifier(coreConfiguration(approved) as never, {
      keyResolver: async () => { throw new Error('unavailable'); }, readEnvironmentValue: () => undefined,
    });
    await expect(verify('Bearer ' + await coreToken({ client_id: claudeClient }))).resolves
      .toEqual({ ok: false, error: 'invalid_token', status: 401 });
    const copied = { issuer: coreEnvironment.CHATGPT_CORE_ISSUER, subject: coreEnvironment.CHATGPT_CORE_OWNER_SUBJECT,
      resource: coreEnvironment.CHATGPT_CORE_RESOURCE, scopes: CORE_SCOPES, expiresAt: 4_102_444_800, oauthClientId: claudeClient };
    expect(coreAuth.hasCorePermission(copied)).toBe(false);
    expect(() => coreAuth.corePrincipalFrontend(copied)).toThrow('CORE_PERMISSION_DENIED');
  });
});

describe('Core permission discovery and consent', () => {
  const scopeOf = (header: string) => /(?:^|[ ,])scope="([^"]*)"/.exec(header)?.[1];

  it('asks for the configured consent on every connection-level challenge', async () => {
    const anonymous = await post().send(initializeRequest).expect(401);
    const withoutQuery = await post(await coreToken({ client_id: claudeClient, scope: CORE_DIAGNOSTICS_SCOPE })).send(toolsList).expect(403);
    for (const response of [anonymous, withoutQuery]) {
      expect(response.headers['www-authenticate']).toMatch(/^Bearer resource_metadata="https:\/\/core-resource\.invalid\/\.well-known\//);
      expect(scopeOf(response.headers['www-authenticate'])).toBe(CORE_SCOPES.join(' '));
    }
    const partial = { ...approved, CHATGPT_CORE_INITIAL_SCOPES: `${CORE_DIAGNOSTICS_SCOPE} ${CORE_QUERY_SCOPE}` };
    expect(scopeOf((await post(undefined, partial).send(initializeRequest).expect(401)).headers['www-authenticate']))
      .toBe(`${CORE_QUERY_SCOPE} ${CORE_DIAGNOSTICS_SCOPE}`);
    const metadata = await request(coreApp({ configuration: coreConfiguration(approved) })).get(CORE_METADATA_PATH).expect(200);
    expect(metadata.body).toMatchObject({ resource: coreEnvironment.CHATGPT_CORE_RESOURCE, scopes_supported: CORE_SCOPES });
    expect(JSON.stringify([metadata.body, anonymous.headers])).not.toMatch(/offline_access|claude|fixture-client|fixture-owner/);
  });

  it('restricts the query-only catalog and gives renewal permission no capability', async () => {
    for (const scope of [CORE_QUERY_SCOPE, `${CORE_QUERY_SCOPE} offline_access`]) {
      const { body } = await post(await coreToken({ client_id: claudeClient, scope })).send(toolsList).expect(200);
      expect(body.result.tools.map((tool: { name: string }) => tool.name)).toEqual(['coreAsk', 'getCoreJobResult']);
    }
  });

  it.each([
    ['startCoreSession', { idempotencyKey: 'step-up-session' }, [CORE_MEMORY_WRITE_SCOPE]],
    ['readCoreMemory', { sessionId }, [CORE_MEMORY_READ_SCOPE]],
    ['inspectCoreDiagnostics', { area: 'runtime' }, [CORE_DIAGNOSTICS_SCOPE]],
    ['readCoreProductivity', { view: 'focus' }, [CORE_PRODUCTIVITY_READ_SCOPE]],
    ['coreAsk', { prompt: 'Continue.', idempotencyKey: 'step-up-question', sessionId }, [CORE_MEMORY_READ_SCOPE, CORE_MEMORY_WRITE_SCOPE]],
  ])('answers %s without its permission with an HTTP step-up challenge for a standard client', async (tool, args, needed) => {
    const bearer = await coreToken({ client_id: claudeClient, scope: CORE_QUERY_SCOPE });
    const { headers } = await post(bearer).send(toolCall(tool, args)).expect(403, { error: 'CORE_AUTHORIZATION_REQUIRED' });
    expect(headers['www-authenticate']).toContain('error="insufficient_scope"');
    expect(headers['www-authenticate']).toContain('resource_metadata="https://core-resource.invalid/');
    expect(scopeOf(headers['www-authenticate'])).toBe([CORE_QUERY_SCOPE, ...needed].join(' '));
    expect(backend.effects()).toEqual(NO_EFFECTS);
    expect(backend.events).toEqual([{ level: 'warn', event: 'core.scope.required', data: { frontend: 'claude', tool, scopes: needed } }]);

    // The same call from ChatGPT keeps its tool-level challenge.
    const chatGpt = await post(await coreToken({ scope: CORE_QUERY_SCOPE })).send(toolCall(tool, args)).expect(200);
    expect(chatGpt.body.result).toMatchObject({ isError: true, content: [{ type: 'text', text: 'CORE_PERMISSION_DENIED' }] });
    expect(scopeOf(chatGpt.body.result._meta['mcp/www_authenticate'][0])).toBe(`${CORE_QUERY_SCOPE} ${needed[0]}`);
    expect(chatGpt.headers['www-authenticate']).toBeUndefined();
    expect(backend.effects()).toEqual(NO_EFFECTS);
  });

  it('does not offer scope escalation for a memory save even to query-only generic clients', async () => {
    const bearer = await coreToken({ client_id: claudeClient, scope: CORE_QUERY_SCOPE });
    const { body, headers } = await post(bearer)
      .send(toolCall('writeCoreMemory', { sessionId, text: 'A proposed note.', idempotencyKey: 'withheld-note' }))
      .expect(200);
    expect(headers['www-authenticate']).toBeUndefined();
    expect(body.result).toEqual({ isError: true, content: [{ type: 'text', text: 'CORE_TOOL_UNAVAILABLE' }] });
    expect(backend.effects()).toEqual(NO_EFFECTS);
  });

  it('keeps the signed grant when a verified token expires before actor binding', async () => {
    const granted = `${CORE_QUERY_SCOPE} ${CORE_DIAGNOSTICS_SCOPE}`;
    const bearer = await coreToken({ client_id: claudeClient, scope: granted });
    const now = Date.now();
    const clock = jest.spyOn(Date, 'now');
    const localKeys = createLocalJWKSet(signingKeySet);
    const application = coreApp({
      configuration: coreConfiguration({
        ...approved,
        CHATGPT_CORE_OAUTH_CLIENT_ID: undefined,
        CHATGPT_CORE_ADDITIONAL_OAUTH_CLIENTS: `claude=${claudeClient}`,
      }),
      verification: {
        keyResolver: async (...args) => {
          const key = await localKeys(...args);
          // Let the shared verifier check the signed claims while the token is still fresh.
          clock.mockImplementationOnce(() => now).mockReturnValue(now + 400_000);
          return key;
        },
        readEnvironmentValue: () => undefined,
      },
    });
    try {
      const { headers } = await request(application).post(CORE_MCP_PATH).auth(bearer, { type: 'bearer' })
        .set('Accept', 'application/json, text/event-stream').send(toolsList)
        .expect(401, { error: 'CORE_AUTHORIZATION_REQUIRED' });
      expect(headers['www-authenticate']).toContain('error="invalid_token"');
      expect(scopeOf(headers['www-authenticate'])).toBe(granted);
    } finally {
      clock.mockRestore();
    }
    expect(backend.effects()).toEqual(NO_EFFECTS);
  });

  it.each([
    ['discovery', toolsList, CORE_QUERY_SCOPE],
    ['memory read', toolCall('readCoreMemory', { sessionId }), `${CORE_QUERY_SCOPE} ${CORE_DIAGNOSTICS_SCOPE}`],
  ])('asks for the existing grant when a generic token expires during %s request parsing', async (_method, rpc, granted) => {
    const bearer = await coreToken({ client_id: claudeClient, scope: granted });
    const expired = Date.now() + 400_000;
    const clock = jest.spyOn(Date, 'now');
    const application = express();
    application.use((req, _res, next) => { req.once('end', () => clock.mockReturnValue(expired)); next(); });
    application.use(coreApp({ configuration: coreConfiguration(approved) }));
    try {
      const { headers } = await request(application).post(CORE_MCP_PATH).auth(bearer, { type: 'bearer' })
        .set('Accept', 'application/json, text/event-stream').send(rpc)
        .expect(401, { error: 'CORE_AUTHORIZATION_REQUIRED' });
      expect(headers['www-authenticate']).toContain('error="invalid_token"');
      expect(scopeOf(headers['www-authenticate'])).toBe(granted);
    } finally {
      clock.mockRestore();
    }
    expect(backend.effects()).toEqual(NO_EFFECTS);
  });

  it('renews a generic token that expires during admission without submitting the Core job', async () => {
    const bearer = await coreToken({ client_id: claudeClient, scope: CORE_QUERY_SCOPE });
    const expired = Date.now() + 400_000;
    const clock = jest.spyOn(Date, 'now');
    const application = coreApp({
      configuration: coreConfiguration(approved),
      providerAdmission: (_req, _res, next) => {
        clock.mockReturnValue(expired);
        next();
      },
    });
    try {
      const { headers } = await request(application).post(CORE_MCP_PATH).auth(bearer, { type: 'bearer' })
        .set('Accept', 'application/json, text/event-stream')
        .send(toolCall('coreAsk', { prompt: 'A fixture question.', idempotencyKey: 'late-expiry' }))
        .expect(401, { error: 'CORE_AUTHORIZATION_REQUIRED' });
      expect(headers['www-authenticate']).toContain('error="invalid_token"');
      expect(scopeOf(headers['www-authenticate'])).toBe(CORE_QUERY_SCOPE);
    } finally {
      clock.mockRestore();
    }
    expect(backend.effects()).toEqual(NO_EFFECTS);
  });

  it('repeats granted permissions in a step-up challenge and enforces each permission separately', async () => {
    const granted = [CORE_QUERY_SCOPE, CORE_DIAGNOSTICS_SCOPE];
    const bearer = await coreToken({ client_id: claudeClient, scope: granted.join(' ') });
    await post(bearer).send(toolCall('inspectCoreDiagnostics', { area: 'runtime' })).expect(200);
    const { headers } = await post(bearer).send(toolCall('readCoreMemory', { sessionId })).expect(403);
    expect(scopeOf(headers['www-authenticate'])).toBe([CORE_QUERY_SCOPE, CORE_MEMORY_READ_SCOPE, CORE_DIAGNOSTICS_SCOPE].join(' '));
    const { body } = await post(bearer).send(toolsList).expect(200);
    expect(body.result.tools.map((tool: { name: string }) => tool.name)).toEqual(['coreAsk', 'getCoreJobResult', 'inspectCoreDiagnostics']);
    await post(bearer).send(toolCall('execute_action_plan', {})).expect(200)
      .expect(({ body: reply }) => expect(reply.result.content[0].text).toBe('CORE_TOOL_UNAVAILABLE'));
  });
});

describe('Core request origins', () => {
  const origin = 'https://claude.ai';

  it('accepts only the resource origin until another exact origin is approved', async () => {
    const bearer = await coreToken({ client_id: claudeClient });
    await post(bearer).set('Origin', origin).send(toolsList).expect(403, { error: 'CORE_ORIGIN_DENIED' });
    expect(backend.events).toEqual([{ level: 'warn', event: 'core.origin.denied', data: { origin } }]);
    const overrides = { ...approved, CHATGPT_CORE_ALLOWED_ORIGINS: `${origin}, https://another.invalid` };
    await post(bearer, overrides).set('Origin', origin).send(toolsList).expect(200);
    for (const foreign of ['https://evil.invalid', 'https://claude.ai.evil.invalid', 'http://claude.ai', 'null']) {
      await post(bearer, overrides).set('Origin', foreign).send(toolsList).expect(403, { error: 'CORE_ORIGIN_DENIED' });
    }
    // An approved origin is not a credential.
    await post(undefined, overrides).set('Origin', origin).send(toolsList).expect(401);
  });

  it('keeps ChatGPT to the resource origin when other frontends have approved ones', async () => {
    const overrides = { ...approved, CHATGPT_CORE_ALLOWED_ORIGINS: origin };
    const [chatGpt, claude] = [await coreToken(), await coreToken({ client_id: claudeClient })];
    await post(chatGpt, overrides).set('Origin', origin).send(toolsList).expect(403, { error: 'CORE_ORIGIN_DENIED' });
    expect(backend.events).toEqual([{ level: 'warn', event: 'core.origin.denied', data: { origin } }]);
    await post(claude, overrides).set('Origin', origin).send(toolsList).expect(200);
    const resourceOrigin = new URL(coreEnvironment.CHATGPT_CORE_RESOURCE).origin;
    for (const bearer of [chatGpt, claude]) {
      await post(bearer, overrides).set('Origin', resourceOrigin).send(toolsList).expect(200);
      await post(bearer, overrides).send(toolsList).expect(200);
    }
    expect(backend.events).toHaveLength(1);
    expect(backend.effects()).toEqual(NO_EFFECTS);
  });

  it.each([
    ['https://person:secret@frontend.invalid/path?note=private', 'https://frontend.invalid'],
    ['null', 'invalid'], ['private note', 'invalid'], [`https://${'a'.repeat(400)}`, `https://${'a'.repeat(248)}`],
  ])('logs the denied header %s only as an origin', async (header, logged) => {
    await post(undefined).set('Origin', header).send(toolsList).expect(403, { error: 'CORE_ORIGIN_DENIED' });
    expect(backend.events).toEqual([{ level: 'warn', event: 'core.origin.denied', data: { origin: logged } }]);
  });
});
