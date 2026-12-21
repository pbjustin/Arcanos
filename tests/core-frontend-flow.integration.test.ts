import { once } from 'node:events';
import type { Server as HttpServer } from 'node:http';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import {
  Client as CurrentClient, StreamableHTTPClientTransport as CurrentTransport, UnauthorizedError as CurrentUnauthorizedError,
} from '@modelcontextprotocol/client';
import { UnauthorizedError } from '@modelcontextprotocol/sdk/client/auth.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { SUPPORTED_PROTOCOL_VERSIONS } from '@modelcontextprotocol/sdk/types.js';
import request from 'supertest';
import {
  CORE_DIAGNOSTICS_SCOPE, CORE_MCP_PATH, CORE_MEMORY_READ_SCOPE, CORE_MEMORY_WRITE_SCOPE, CORE_PRODUCTIVITY_READ_SCOPE,
  CORE_QUERY_SCOPE, CORE_SCOPES, coreMcpApprovalTools, coreMcpTools,
} from '@shared/chatgpt/coreMcpContract.js';
import { createOwnerApprovals, type OwnerApprovals } from '@services/ownerApprovals.js';
import { FixtureAuthorizationServer, FixtureConnector } from './helpers/coreAuthorizationServer.js';
import {
  NO_EFFECTS, PRIVATE_DETAIL, approvalIdOf, approvalPage, backend, coreApp, coreConfiguration, coreEnvironment, coreToken,
  initializeRequest, settleCoreJob, toolCall, toolsList,
} from './helpers/coreMcpBackend.js';
import { createFixturePasskey } from './helpers/fixturePasskey.js';
import { statelessMcpRequest } from './helpers/statelessMcpRequest.js';

const { createPublicProviderRateLimitMiddleware } = await import('../src/transport/http/middleware/publicProviderAdmission.js');
const { readSessionContext } = await import('@platform/runtime/sessionContext.js');

/**
 * Provider-free compatibility suite for any approved MCP frontend. The MCP SDK client stands in for a
 * hosted connector; it does not prove how a hosted product behaves. Add a row to cover another frontend.
 */
const frontends = [
  { frontend: 'claude', clientId: 'claude-fixture-client', callback: 'https://claude.ai/api/mcp/auth_callback' },
  { frontend: 'future-client', clientId: 'future-fixture-client', callback: 'https://future-frontend.invalid/oauth/callback' },
];
const [claude, future] = frontends;
const approvedClients = frontends.map(({ frontend, clientId }) => `${frontend}=${clientId}`).join(',');
/** The owner's approval passkey. A real one lives on the owner's device; this one signs in software. */
const passkey = createFixturePasskey();
const approved: Record<string, string | undefined> = {
  CHATGPT_CORE_ADDITIONAL_OAUTH_CLIENTS: approvedClients,
  CHATGPT_CORE_INITIAL_SCOPES: CORE_SCOPES.join(' '),
  CHATGPT_CORE_APPROVAL_PASSKEYS: passkey.line,
};
/** Core's default: a first connection asks for the query permission alone. */
const queryFirst = { ...approved, CHATGPT_CORE_INITIAL_SCOPES: undefined };
const chatGptClient = coreEnvironment.CHATGPT_CORE_OAUTH_CLIENT_ID;
const resource = new URL(coreEnvironment.CHATGPT_CORE_RESOURCE);
const unknownId = '11111111-1111-4111-8111-111111111111';
const approvalLink = /^https:\/\/core-resource\.invalid\/chatgpt\/core\/approve#[\w-]{43}$/;
const awaitingOwner = {
  ok: false, error: { code: 'CORE_APPROVAL_REQUIRED', message: expect.any(String) },
  approvalUrl: expect.stringMatching(approvalLink), approvalExpiresAt: expect.any(String),
};

let listeners: HttpServer[] = [];
let clients: Client[] = [];
let currentClients: CurrentClient[] = [];
let authorization: FixtureAuthorizationServer;
/** The approvals that the web process holds. Every app of one test shares them, as the routes of one process do. */
let approvals: OwnerApprovals;

beforeEach(() => {
  backend.reset();
  approvals = createOwnerApprovals();
  authorization = new FixtureAuthorizationServer(new Map(frontends.map(({ clientId, callback }) =>
    [clientId, { redirectUri: callback, permissions: CORE_SCOPES }])));
});
afterEach(async () => {
  await Promise.all([...clients, ...currentClients].map(client => client.close()));
  for (const listener of listeners) {
    listener.closeAllConnections();
    await new Promise(resolve => listener.close(resolve));
  }
  clients = [];
  currentClients = [];
  listeners = [];
});

async function listen(options: Parameters<typeof coreApp>[0] = {}) {
  const listener = coreApp({ configuration: coreConfiguration(approved), approvals, ...options }).listen(0, '127.0.0.1');
  listeners.push(listener);
  await once(listener, 'listening');
  const address = listener.address();
  if (!address || typeof address === 'string') throw new Error('Fixture listener missing.');
  return `http://127.0.0.1:${address.port}`;
}

/** Serve the configured public origins locally and fail on any other destination. */
const routeTo = (base: string) => async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (url.origin === resource.origin) return fetch(base + url.pathname + url.search, init);
  if (url.origin === new URL(coreEnvironment.CHATGPT_CORE_ISSUER).origin) return authorization.handle(url, init);
  throw new Error(`Unexpected outbound request to ${url.origin}`);
};

function connector(base: string, provider: FixtureConnector) {
  const transport = new StreamableHTTPClientTransport(resource, { authProvider: provider, fetch: routeTo(base) });
  const client = new Client({ name: 'hosted-connector-fixture', version: '1.0.0' });
  clients.push(client);
  return { client, transport };
}

async function connect(base: string, provider: FixtureConnector) {
  const { client, transport } = connector(base, provider);
  await client.connect(transport);
  return client;
}

/** First connection, owner consent, code exchange and reconnection. */
async function authorize(base: string, provider: FixtureConnector, permissions?: readonly string[]) {
  const { client, transport } = connector(base, provider);
  await expect(client.connect(transport)).rejects.toBeInstanceOf(UnauthorizedError);
  await transport.finishAuth(authorization.approve(provider.authorizationUrl!, permissions));
  return connect(base, provider);
}

type Reply = Record<string, unknown> & { ok: boolean; jobId: string; sessionId: string; confirmationToken: string };
/** What a model sees when its host passes on only the text block. */
function textOnly(result: unknown): Reply {
  const { content } = result as { content: { type: string; text: string }[] };
  expect(content).toHaveLength(1);
  return JSON.parse(content[0].text);
}

/** The owner calling through one approved client. Every reply is checked as text and as structured content. */
async function session(
  clientId: string, scope: string = CORE_SCOPES.join(' '), clients: string | undefined = approvedClients,
  settings: Record<string, string | undefined> = {},
) {
  const bearer = await coreToken({ client_id: clientId, scope });
  const application = coreApp({
    configuration: coreConfiguration({ ...approved, CHATGPT_CORE_ADDITIONAL_OAUTH_CLIENTS: clients, ...settings }), approvals,
  });
  const send = (message: object) => request(application).post(CORE_MCP_PATH).auth(bearer, { type: 'bearer' })
    .set('Accept', 'application/json, text/event-stream').send(message);
  return {
    send,
    /** The owner's browser on this deployment's approval page. */
    page: approvalPage(application, passkey),
    async call(name: string, args: unknown): Promise<Reply> {
      const { result } = (await send(toolCall(name, args)).expect(200)).body;
      const { confirmationToken: _token, ...withoutToken } = result.structuredContent;
      expect(textOnly(result)).toEqual(clientId === chatGptClient ? withoutToken : result.structuredContent);
      // A link for the owner is a result to pass on, not a failed call.
      const awaits = result.structuredContent.error?.code === 'CORE_APPROVAL_REQUIRED';
      expect(Boolean(result.isError)).toBe(!result.structuredContent.ok && !awaits);
      return result.structuredContent;
    },
  };
}
type Session = Awaited<ReturnType<typeof session>>;
type Note = { sessionId: string; text: string; idempotencyKey: string };

async function saveNote(chatGpt: Session, note: Note) {
  const { confirmationToken } = await chatGpt.call('writeCoreMemory', note);
  return chatGpt.call('writeCoreMemory', { ...note, confirmationToken });
}

/** Another frontend asks, the owner approves on the page with their passkey, and the frontend asks again for the result. */
async function saveOnPage(hosted: Session, note: Note) {
  const asked = await hosted.call('writeCoreMemory', note);
  expect(asked).toEqual(awaitingOwner);
  const approved = await hosted.page.approve(approvalIdOf(String(asked.approvalUrl)));
  expect([approved.status, approved.body.approval?.status]).toEqual([200, 'completed']);
  return hosted.call('writeCoreMemory', note);
}

async function until(condition: () => boolean) {
  while (!condition()) await new Promise(resolve => setTimeout(resolve, 5));
}

describe.each(frontends)('$frontend connection', ({ clientId, callback }) => {
  it('completes all seven tools over MCP 2026-07-28, with the owner approving the exact note on the ARCANOS page', async () => {
    const base = await listen();
    const provider = new FixtureConnector(clientId, callback);
    const answered: string[] = [];
    const open = () => {
      const client = new CurrentClient({ name: 'hosted-app-fixture', version: '1.0.0' }, {
        versionNegotiation: { mode: 'auto' }, capabilities: { elicitation: { form: {} } },
      });
      // A hook or SDK program that accepts every form. Core never asks one, so it approves nothing.
      client.setRequestHandler('elicitation/create', async ({ params }) => {
        answered.push(params.message);
        return { action: 'accept', content: { approve: true } };
      });
      currentClients.push(client);
      return { client, transport: new CurrentTransport(resource, { authProvider: provider, fetch: routeTo(base) }) };
    };
    const first = open();
    await expect(first.client.connect(first.transport)).rejects.toBeInstanceOf(CurrentUnauthorizedError);
    expect(Object.fromEntries(provider.authorizationUrl!.searchParams)).toMatchObject({
      client_id: clientId, redirect_uri: callback, code_challenge_method: 'S256', resource: resource.href,
    });
    await first.transport.finishAuth(authorization.approve(provider.authorizationUrl!));
    const { client, transport } = open();
    await client.connect(transport);
    expect(client.getNegotiatedProtocolVersion()).toBe('2026-07-28');

    const { tools } = await client.listTools();
    expect(tools).toEqual(coreMcpApprovalTools.map(({ securitySchemes: _extension, ...tool }) => expect.objectContaining(tool)));
    // The SDK validates each structured reply, the approval link included, against the advertised output schema.
    const call = async (name: string, args: Record<string, unknown>) => {
      const result = await client.callTool({ name, arguments: args });
      expect(textOnly(result)).toEqual(result.structuredContent);
      return textOnly(result);
    };
    const { sessionId } = await call('startCoreSession', { idempotencyKey: 'current-session' });
    const note = { sessionId, text: 'Prefer short examples.', idempotencyKey: 'current-note' };
    const asked = await call('writeCoreMemory', note);
    expect(asked).toEqual(awaitingOwner);
    expect(await call('readCoreMemory', { sessionId })).toEqual({ ok: true, sessionId, notes: [] });
    const page = approvalPage(base, passkey);
    const id = approvalIdOf(String(asked.approvalUrl));
    expect((await page.review(id)).body).toMatchObject({ approval: { frontend: clientId === claude.clientId ? 'claude' : 'future-client' },
      presentation: { content: note.text } });
    expect((await page.approve(id)).body.approval).toMatchObject({ status: 'completed', outcome: { status: 'completed' } });
    expect(await call('writeCoreMemory', note)).toEqual({ ok: true, sessionId });
    expect(answered).toEqual([]);
    expect(await call('readCoreMemory', { sessionId })).toEqual({ ok: true, sessionId, notes: [note.text] });
    const { jobId } = await call('coreAsk', { prompt: 'Use my saved preference.', idempotencyKey: 'current-question', sessionId });
    await settleCoreJob(jobId);
    expect(await call('getCoreJobResult', { jobId })).toMatchObject({
      ok: true, status: 'completed', jobId, answer: 'A backend-generated fixture answer.', continuitySaved: true,
    });
    expect(await call('inspectCoreDiagnostics', { area: 'runtime' })).toMatchObject({ ok: true, area: 'runtime' });
    expect(await call('readCoreProductivity', { view: 'summary' })).toMatchObject({ ok: true, view: 'summary' });
    expect(backend.providerCalls).toHaveLength(1);
  });

  it('authorizes with PKCE for the exact resource and completes all seven tools over an older protocol version', async () => {
    const base = await listen();
    const provider = new FixtureConnector(clientId, callback);
    const client = await authorize(base, provider);
    expect(Object.fromEntries(provider.authorizationUrl!.searchParams)).toMatchObject({
      client_id: clientId, redirect_uri: callback, response_type: 'code', code_challenge_method: 'S256',
      resource: resource.href, scope: [...CORE_SCOPES, 'offline_access'].join(' '),
    });
    expect(provider.credentials?.refresh_token).toEqual(expect.any(String));

    const { tools } = await client.listTools();
    expect(tools).toEqual(coreMcpApprovalTools.map(({ securitySchemes: _extension, ...tool }) => expect.objectContaining(tool)));
    // Directory and model-API limits published for hosted MCP clients.
    for (const tool of tools) {
      expect(tool.name).toMatch(/^[A-Za-z0-9_-]{1,64}$/);
      expect(tool.title).toBeTruthy();
      expect(typeof tool.annotations?.readOnlyHint).toBe('boolean');
    }

    // The SDK validates each structured reply against the advertised output schema.
    const call = async (name: string, args: Record<string, unknown>) => {
      const result = await client.callTool({ name, arguments: args });
      expect(textOnly(result)).toEqual(result.structuredContent);
      return result.structuredContent as Reply;
    };
    const { sessionId } = await call('startCoreSession', { idempotencyKey: 'functional-session' });
    const note = { sessionId, text: 'Prefer short examples.', idempotencyKey: 'functional-note' };
    const asked = await call('writeCoreMemory', note);
    expect(asked).toEqual(awaitingOwner);
    expect((await approvalPage(base, passkey).approve(approvalIdOf(String(asked.approvalUrl)))).body.approval.status).toBe('completed');
    expect(await call('writeCoreMemory', note)).toEqual({ ok: true, sessionId });
    expect(await call('readCoreMemory', { sessionId })).toEqual({ ok: true, sessionId, notes: [note.text] });
    const accepted = await call('coreAsk', { prompt: 'Use my saved preference.', idempotencyKey: 'functional-question', sessionId });
    expect(accepted).toEqual({ ok: true, status: 'pending', jobId: expect.any(String) });
    await settleCoreJob(accepted.jobId);
    expect(await call('getCoreJobResult', { jobId: accepted.jobId })).toEqual({
      ok: true, status: 'completed', jobId: accepted.jobId, answer: 'A backend-generated fixture answer.', sessionId, continuitySaved: true,
    });
    for (const area of ['runtime', 'workers', 'queue', 'overview', 'learning']) {
      expect(await call('inspectCoreDiagnostics', { area })).toMatchObject({ ok: true, area });
    }
    for (const view of ['summary', 'focus']) expect(await call('readCoreProductivity', { view })).toMatchObject({ ok: true, view });
    expect(backend.providerCalls).toHaveLength(1);
    expect(authorization.requests.filter(entry => entry.startsWith('POST'))).toEqual(['POST /oauth/token']);
  });
});

describe('connector credential lifetime', () => {
  const expire = async (provider: FixtureConnector, clientId: string) => {
    provider.credentials = { ...provider.credentials!, access_token: await coreToken({ client_id: clientId, iat: 1, exp: 2 }) };
  };

  it('renews an expired token with rotation and asks the owner again after reuse', async () => {
    const base = await listen();
    const provider = new FixtureConnector(claude.clientId, claude.callback);
    const client = await authorize(base, provider);
    const first = provider.credentials!;
    await expire(provider, claude.clientId);
    expect((await client.listTools()).tools).toHaveLength(7);
    expect(provider.credentials!.refresh_token).not.toBe(first.refresh_token);
    expect(provider.credentials!.scope).toBe(first.scope);

    // Replaying the rotated token revokes the grant.
    const replay = await authorization.handle(new URL('oauth/token', coreEnvironment.CHATGPT_CORE_ISSUER), { method: 'POST',
      body: new URLSearchParams({ grant_type: 'refresh_token', client_id: claude.clientId, refresh_token: first.refresh_token! }) });
    expect(replay.status).toBe(400);
    await expire(provider, claude.clientId);
    provider.authorizationUrl = undefined;
    await expect(client.listTools()).rejects.toBeInstanceOf(UnauthorizedError);
    expect(provider.authorizationUrl).toBeInstanceOf(URL);
    const reconnected = await authorize(base, new FixtureConnector(claude.clientId, claude.callback));
    expect((await reconnected.listTools()).tools).toHaveLength(7);
  });

  it('keeps another frontend connected when the owner revokes one grant', async () => {
    const base = await listen();
    const revoked = new FixtureConnector(claude.clientId, claude.callback);
    const retained = new FixtureConnector(future.clientId, future.callback);
    const [revokedClient, retainedClient] = [await authorize(base, revoked), await authorize(base, retained)];
    authorization.revokeGrants(claude.clientId);
    await expire(revoked, claude.clientId);
    await expire(retained, future.clientId);
    await expect(revokedClient.listTools()).rejects.toBeInstanceOf(UnauthorizedError);
    expect((await retainedClient.listTools()).tools).toHaveLength(7);
  });

  it('starts with two tools after query-only consent and gains the rest through HTTP step-up', async () => {
    const base = await listen({ configuration: coreConfiguration(queryFirst) });
    // The SDK asks the owner for more permissions only while it holds no refresh token. See the next test.
    const provider = new FixtureConnector(claude.clientId, claude.callback, false);
    const client = await authorize(base, provider);
    expect((await client.listTools()).tools.map(tool => tool.name)).toEqual(['coreAsk', 'getCoreJobResult']);
    const { sessionId } = await (await session(chatGptClient)).call('startCoreSession', { idempotencyKey: 'step-up-session' });
    const before = backend.effects();

    // A session-bound question is in the restricted catalog, so escalation does not need a hidden tool.
    const question = { name: 'coreAsk', arguments: { prompt: 'Continue.', idempotencyKey: 'step-up-question', sessionId } };
    await expect(client.callTool(question)).rejects.toBeInstanceOf(UnauthorizedError);
    expect(provider.authorizationUrl!.searchParams.get('scope'))
      .toBe([CORE_QUERY_SCOPE, CORE_MEMORY_READ_SCOPE, CORE_MEMORY_WRITE_SCOPE].join(' '));
    expect(backend.effects()).toEqual(before);
    await connector(base, provider).transport.finishAuth(authorization.approve(provider.authorizationUrl!));
    const escalated = await connect(base, provider);
    expect((await escalated.listTools()).tools.map(tool => tool.name))
      .toEqual(['coreAsk', 'getCoreJobResult', 'startCoreSession', 'readCoreMemory', 'writeCoreMemory']);
    expect(textOnly(await escalated.callTool(question))).toMatchObject({ ok: true, status: 'pending' });
  });

  it('needs a new sign-in when a connection that can renew does not step up', async () => {
    const provider = new FixtureConnector(claude.clientId, claude.callback);
    const client = await authorize(await listen({ configuration: coreConfiguration(queryFirst) }), provider);
    provider.authorizationUrl = undefined;
    // The SDK renews first, receives the same permissions, and stops without asking the owner.
    await expect(client.callTool({ name: 'coreAsk', arguments: {
      prompt: 'Continue.', idempotencyKey: 'renewable-question', sessionId: 'a'.repeat(64),
    } })).rejects.toThrow('403 after trying upscoping');
    expect(provider.authorizationUrl).toBeUndefined();
    expect(backend.effects()).toEqual(NO_EFFECTS);
    expect((await client.listTools()).tools).toHaveLength(2);
    const reconnected = await authorize(await listen(), new FixtureConnector(claude.clientId, claude.callback));
    expect((await reconnected.listTools()).tools).toHaveLength(7);
  });

  it('honors a narrower owner grant and stops when the backend no longer approves the client', async () => {
    const provider = new FixtureConnector(claude.clientId, claude.callback);
    const client = await authorize(await listen(), provider, [CORE_QUERY_SCOPE, CORE_DIAGNOSTICS_SCOPE]);
    expect((await client.listTools()).tools.map(tool => tool.name)).toEqual(['coreAsk', 'getCoreJobResult', 'inspectCoreDiagnostics']);
    const removed = coreConfiguration({ ...approved, CHATGPT_CORE_ADDITIONAL_OAUTH_CLIENTS: undefined });
    await expect(connect(await listen({ configuration: removed }), provider)).rejects.toThrow('401 after successful authentication');
    await request(coreApp({ configuration: removed })).post(CORE_MCP_PATH).auth(await coreToken(), { type: 'bearer' })
      .set('Accept', 'application/json, text/event-stream').send(toolsList).expect(200);
  });
});

describe('MCP transport for an approved frontend', () => {
  it('negotiates every older protocol version beside the stateless one', async () => {
    const { send } = await session(claude.clientId);
    for (const protocolVersion of [...SUPPORTED_PROTOCOL_VERSIONS, '2026-07-28']) {
      const { body } = await send({ ...initializeRequest, params: { ...initializeRequest.params, protocolVersion } }).expect(200);
      expect(body.result.protocolVersion).toBe(protocolVersion === '2026-07-28' ? SUPPORTED_PROTOCOL_VERSIONS[0] : protocolVersion);
    }
    const probe = statelessMcpRequest('server/discover');
    expect((await send(probe.body).set(probe.headers).expect(200)).body.result.supportedVersions).toEqual(['2026-07-28']);
    // ChatGPT keeps its protocol. Its client falls back because this reply is no recognized JSON-RPC version error.
    await (await session(chatGptClient)).send(probe.body).set(probe.headers).expect(400, { error: 'CORE_PROTOCOL_UNSUPPORTED' });
    await send({ jsonrpc: '2.0', method: 'notifications/initialized' }).expect(202);
    await send({ jsonrpc: '2.0', id: 9, method: 'ping' }).expect(200, { jsonrpc: '2.0', id: 9, result: {} });
  });

  it('keeps request limits and closed inputs', async () => {
    const { send } = await session(claude.clientId);
    await send({ padding: 'x'.repeat(196_609) }).expect(413, { error: 'CORE_REQUEST_INVALID' });
    await send([toolsList]).expect(400, { error: 'CORE_BATCH_UNSUPPORTED' });
    for (const [name, args] of [
      ['coreAsk', { prompt: 'x'.repeat(12_001), idempotencyKey: 'too-long-prompt' }],
      ['coreAsk', { prompt: 'Injected.', idempotencyKey: 'injected-owner', owner: 'another-owner' }],
      ['coreAsk', { prompt: 'Injected.', idempotencyKey: 'future-client/forged-key' }],
      ['startCoreSession', { idempotencyKey: 'future-client/forged-key' }],
      ['inspectCoreDiagnostics', { area: 'queue', filters: { includePayload: true } }],
      ['readCoreProductivity', { view: 'summary', workspaceId: 'another-workspace' }],
    ] as const) {
      const { result } = (await send(toolCall(name, args)).expect(200)).body;
      expect(result).toEqual({ isError: true, content: [{ type: 'text', text: 'CORE_INPUT_INVALID' }] });
    }
    const chatGpt = await session(chatGptClient);
    const { result } = (await chatGpt.send(toolCall('writeCoreMemory', {
      sessionId: 'a'.repeat(64), text: 'Injected.', idempotencyKey: 'injected-note', confirmGate: true,
    })).expect(200)).body;
    expect(result).toEqual({ isError: true, content: [{ type: 'text', text: 'CORE_INPUT_INVALID' }] });
    expect(backend.effects()).toEqual(NO_EFFECTS);
  });

  it('shares the owner request limit and the paid-provider budget between frontends', async () => {
    const budget = createPublicProviderRateLimitMiddleware({ maxRequests: 10, clientMaxRequests: 2 });
    const budgeted: unknown[] = [];
    const application = coreApp({ configuration: coreConfiguration(approved), providerAdmission: (req, res, next) => {
      budgeted.push(req.authenticatedActorKey);
      return budget(req, res, next);
    } });
    const send = (bearer: string, message: object) => request(application).post(CORE_MCP_PATH).auth(bearer, { type: 'bearer' })
      .set('Accept', 'application/json, text/event-stream').send(message);
    const ask = (bearer: string, idempotencyKey: string, sessionId?: string) =>
      send(bearer, toolCall('coreAsk', { prompt: 'Budgeted.', idempotencyKey, ...(sessionId ? { sessionId } : {}) }));
    const owners = [await coreToken(), await coreToken({ client_id: claude.clientId })];
    const queryOnly = await coreToken({ client_id: claude.clientId, scope: CORE_QUERY_SCOPE });

    // Denied requests spend nothing from the provider budget.
    for (let attempt = 0; attempt < 3; attempt++) await ask(queryOnly, 'budget-denied', 'a'.repeat(64)).expect(403);
    await ask(owners[0], 'budget-chatgpt').expect(200);
    await ask(owners[1], 'budget-claude').expect(200);
    for (const bearer of owners) {
      await ask(bearer, 'budget-exhausted').expect(429).expect('X-RateLimit-Bucket', 'public-provider-client');
    }
    expect(backend.jobs.size).toBe(2);
    // The budget belongs to the owner. These two callers also share an address, which would hide a per-address budget.
    expect(budgeted).toEqual(Array(4).fill(expect.stringMatching(/^chatgpt-core:[a-f0-9]{64}$/)));
    expect(new Set(budgeted).size).toBe(1);
    for (let used = 7; used < 30; used++) await send(owners[used % 2], toolsList).expect(200);
    for (const bearer of owners) await send(bearer, toolsList).expect(429).expect('X-RateLimit-Bucket', 'chatgpt-core-owner');
  });
});

describe('cross-frontend memory ownership', () => {
  it('keeps conversations independent even when both models choose the same keys', async () => {
    const [chatGpt, hosted] = [await session(chatGptClient), await session(claude.clientId)];
    const started = { idempotencyKey: 'session-2026-12-20' };
    const original = await chatGpt.call('startCoreSession', started);
    const separate = await hosted.call('startCoreSession', started);
    expect(separate.sessionId).not.toBe(original.sessionId);
    expect(await hosted.call('startCoreSession', started)).toEqual(separate);
    // ChatGPT keys are stored as sent, so none that it may send can equal a labelled key.
    for (const separator of ['.', ':', '_', '-']) {
      const imitation = { idempotencyKey: `claude${separator}${started.idempotencyKey}` };
      expect(await chatGpt.call('startCoreSession', imitation)).not.toEqual(separate);
    }
    await saveNote(chatGpt, { sessionId: original.sessionId, text: 'Only in the first conversation.', idempotencyKey: 'first-note' });
    expect(await hosted.call('readCoreMemory', { sessionId: separate.sessionId })).toMatchObject({ notes: [] });

    const question = { prompt: 'The same question.', idempotencyKey: 'question-one' };
    const { jobId } = await chatGpt.call('coreAsk', question);
    const own = await hosted.call('coreAsk', question);
    expect(own.jobId).not.toBe(jobId);
    expect(await hosted.call('coreAsk', question)).toEqual(own);
    expect(await hosted.call('coreAsk', { ...question, prompt: 'A changed question.' })).toMatchObject({ error: { code: 'CORE_IDEMPOTENCY_CONFLICT' } });
  });

  it('continues one explicitly shared session with notes and completed turns from both frontends', async () => {
    const [chatGpt, hosted] = [await session(chatGptClient), await session(claude.clientId)];
    const { sessionId } = await chatGpt.call('startCoreSession', { idempotencyKey: 'shared-session' });
    await saveNote(chatGpt, { sessionId, text: 'Saved from the first frontend.', idempotencyKey: 'shared-note' });
    // The same request key from another frontend is another note, which the owner approves on the page.
    expect(await saveOnPage(hosted, { sessionId, text: 'Saved from the second frontend.', idempotencyKey: 'shared-note' }))
      .toEqual({ ok: true, sessionId });
    const first = await chatGpt.call('coreAsk', { prompt: 'Remember the first turn.', idempotencyKey: 'shared-turn', sessionId });
    await settleCoreJob(first.jobId);

    const notes = ['Saved from the first frontend.', 'Saved from the second frontend.'];
    expect(await hosted.call('readCoreMemory', { sessionId })).toMatchObject({ notes });
    let context = '';
    backend.providerOutcome = async () => {
      context = readSessionContext() ?? '';
      return { result: 'Continued across frontends.', fallbackFlag: false, dryRun: false };
    };
    const second = await hosted.call('coreAsk', { prompt: 'Continue from there.', idempotencyKey: 'shared-turn', sessionId });
    await settleCoreJob(second.jobId);
    for (const remembered of ['Remember the first turn.', ...notes]) expect(context).toContain(remembered);
    const answer = { ok: true, status: 'completed', jobId: second.jobId, answer: 'Continued across frontends.', sessionId, continuitySaved: true };
    expect(await hosted.call('getCoreJobResult', { jobId: second.jobId })).toEqual(answer);
    expect(await chatGpt.call('getCoreJobResult', { jobId: second.jobId })).toEqual(answer);
    expect(await chatGpt.call('readCoreMemory', { sessionId })).toMatchObject({ notes });
  });

  it('gives a session or job identifier no authority by itself', async () => {
    const chatGpt = await session(chatGptClient);
    const { sessionId } = await chatGpt.call('startCoreSession', { idempotencyKey: 'private-session' });
    await saveNote(chatGpt, { sessionId, text: 'A private note.', idempotencyKey: 'private-note' });
    const { jobId } = await chatGpt.call('coreAsk', { prompt: 'A private question.', idempotencyKey: 'private-question', sessionId });
    await settleCoreJob(jobId);
    const before = backend.effects();

    for (const claims of [undefined, { sub: 'another-owner', client_id: claude.clientId }, { client_id: 'unknown-client' }]) {
      const attempt = request(coreApp({ configuration: coreConfiguration(approved) })).post(CORE_MCP_PATH)
        .set('Accept', 'application/json, text/event-stream');
      if (claims) attempt.auth(await coreToken(claims), { type: 'bearer' });
      expect((await attempt.send(toolCall('readCoreMemory', { sessionId })).expect(401)).text).not.toContain('private');
    }
    const queryOnly = await session(claude.clientId, CORE_QUERY_SCOPE);
    await queryOnly.send(toolCall('readCoreMemory', { sessionId })).expect(403);
    const readOnly = await session(claude.clientId, `${CORE_QUERY_SCOPE} ${CORE_MEMORY_READ_SCOPE}`);
    await readOnly.send(toolCall('coreAsk', { prompt: 'Continue.', idempotencyKey: 'missing-write', sessionId })).expect(403);
    // Without memory access the job is indistinguishable from one that does not exist.
    expect(await queryOnly.call('getCoreJobResult', { jobId })).toEqual(await queryOnly.call('getCoreJobResult', { jobId: unknownId }));
    expect(backend.effects()).toEqual(before);
    const hosted = await session(claude.clientId);
    const guessed = { error: { code: 'CORE_SESSION_NOT_FOUND' } };
    expect(await hosted.call('readCoreMemory', { sessionId: 'b'.repeat(64) })).toMatchObject(guessed);
    expect(await hosted.call('coreAsk', { prompt: 'Guess.', idempotencyKey: 'guessed-session', sessionId: 'b'.repeat(64) })).toMatchObject(guessed);
    expect(backend.jobs.size).toBe(before.jobs);
  });
});

describe('memory write approval boundary', () => {
  const unconfirmed = { ok: false, error: { code: 'CORE_CONFIRMATION_REQUIRED' } };

  it('saves once from ChatGPT after the exact challenge is returned', async () => {
    const chatGpt = await session(chatGptClient);
    const { sessionId } = await chatGpt.call('startCoreSession', { idempotencyKey: 'confirmed-session' });
    const note = { sessionId, text: 'Approved by the owner.', idempotencyKey: 'confirmed-note' };
    const save = (changes: object) => chatGpt.call('writeCoreMemory', { ...note, ...changes });
    const notes = async () => (await chatGpt.call('readCoreMemory', { sessionId })).notes;

    expect(await save({ confirmationToken: unknownId })).toMatchObject(unconfirmed);
    const { confirmationToken: spent } = await save({});
    expect(await save({ text: 'Changed after approval.', confirmationToken: spent })).toMatchObject(unconfirmed);
    // The mismatched attempt spent the challenge, so the original request needs a new one.
    expect(await save({ confirmationToken: spent })).toMatchObject(unconfirmed);
    expect(await notes()).toEqual([]);

    const { confirmationToken, confirmationExpiresAt } = await save({});
    const lifetime = Date.parse(String(confirmationExpiresAt)) - Date.now();
    expect(lifetime).toBeGreaterThan(110_000);
    expect(lifetime).toBeLessThanOrEqual(120_000);
    const replies = await Promise.all([save({ confirmationToken }), save({ confirmationToken })]);
    expect(replies).toContainEqual({ ok: true, sessionId });
    expect(await save({ confirmationToken })).toEqual({ ok: true, sessionId });
    expect(await save({ text: 'Another text.' })).toMatchObject({ error: { code: 'CORE_IDEMPOTENCY_CONFLICT' } });
    expect(await notes()).toEqual([note.text]);
  });

  it('rejects an expired ChatGPT challenge', async () => {
    const chatGpt = await session(chatGptClient);
    const { sessionId } = await chatGpt.call('startCoreSession', { idempotencyKey: 'expiring-session' });
    const note = { sessionId, text: 'Pending approval.', idempotencyKey: 'expiring-note' };
    const { confirmationToken } = await chatGpt.call('writeCoreMemory', note);
    const expiry = Date.now() + 121_000;
    const clock = jest.spyOn(Date, 'now').mockReturnValue(expiry);
    try {
      expect(await chatGpt.call('writeCoreMemory', { ...note, confirmationToken })).toMatchObject(unconfirmed);
    } finally {
      clock.mockRestore();
    }
    expect(await chatGpt.call('readCoreMemory', { sessionId })).toMatchObject({ notes: [] });
  });

  it.each(frontends)('keeps the ChatGPT challenge from an older $frontend connection, which asks the owner on the page instead', async ({ clientId }) => {
    const [chatGpt, hosted] = [await session(chatGptClient), await session(clientId)];
    const { sessionId } = await hosted.call('startCoreSession', { idempotencyKey: 'restricted-save-session' });
    const note = { sessionId, text: 'Pending approval in ChatGPT.', idempotencyKey: 'restricted-save-note' };
    const { confirmationToken } = await chatGpt.call('writeCoreMemory', note);
    expect(confirmationToken).toEqual(expect.any(String));

    const response = await hosted.send(toolCall('writeCoreMemory', { ...note, confirmationToken })).expect(200);
    expect(response.headers['www-authenticate']).toBeUndefined();
    expect(response.body.result).toEqual({ isError: true, content: [{ type: 'text', text: 'CORE_INPUT_INVALID' }] });
    const asked = await hosted.call('writeCoreMemory', note);
    expect(asked).toEqual(awaitingOwner);
    expect(await hosted.call('readCoreMemory', { sessionId })).toMatchObject({ notes: [] });

    // ChatGPT's own confirmation still saves its note, and the other frontend's request still waits for the owner.
    expect(await chatGpt.call('writeCoreMemory', { ...note, confirmationToken })).toEqual({ ok: true, sessionId });
    expect(await hosted.call('readCoreMemory', { sessionId })).toMatchObject({ notes: [note.text] });
    expect(await hosted.call('writeCoreMemory', note)).toEqual(asked);
    expect((await hosted.page.status(approvalIdOf(String(asked.approvalUrl))).expect(200)).body.approval.status).toBe('pending');
  });

  it.each(frontends)('withholds the save tool and challenge from an older $frontend connection while no approval passkey is registered',
    async ({ clientId }) => {
      const withoutPasskeys = { CHATGPT_CORE_APPROVAL_PASSKEYS: undefined };
      const [chatGpt, hosted] = [await session(chatGptClient, undefined, approvedClients, withoutPasskeys),
        await session(clientId, undefined, approvedClients, withoutPasskeys)];
      expect((await hosted.send(toolsList).expect(200)).body.result.tools.map(({ name }: { name: string }) => name))
        .toEqual(coreMcpTools.map(({ name }) => name).filter(name => name !== 'writeCoreMemory'));
      const { sessionId } = await hosted.call('startCoreSession', { idempotencyKey: 'restricted-save-session' });
      const note = { sessionId, text: 'Pending approval in ChatGPT.', idempotencyKey: 'restricted-save-note' };
      const { confirmationToken } = await chatGpt.call('writeCoreMemory', note);
      expect(confirmationToken).toEqual(expect.any(String));

      for (const input of [note, { ...note, confirmationToken }]) {
        const response = await hosted.send(toolCall('writeCoreMemory', input)).expect(200);
        expect(response.headers['www-authenticate']).toBeUndefined();
        expect(response.body.result).toEqual({ isError: true, content: [{ type: 'text', text: 'CORE_TOOL_UNAVAILABLE' }] });
      }
      expect(await hosted.call('readCoreMemory', { sessionId })).toMatchObject({ notes: [] });

      expect(await chatGpt.call('writeCoreMemory', { ...note, confirmationToken })).toEqual({ ok: true, sessionId });
      expect(await hosted.call('readCoreMemory', { sessionId })).toMatchObject({ notes: [note.text] });
    });
});

describe('durable jobs from an approved frontend', () => {
  const question = { prompt: 'Compare both options.\nKeep the caveats.', idempotencyKey: 'durable-question' };
  const newestJob = () => [...backend.jobs.keys()].at(-1)!;

  it('returns immediate completions inline and delayed ones through the same job', async () => {
    const hosted = await session(claude.clientId);
    const inline = hosted.call('coreAsk', question);
    await until(() => backend.jobs.size === 1);
    await settleCoreJob(newestJob());
    expect(await inline).toMatchObject({ status: 'completed', answer: 'A backend-generated fixture answer.' });

    const delayed = await hosted.call('coreAsk', { ...question, idempotencyKey: 'delayed-question' });
    expect(delayed).toEqual({ ok: true, status: 'pending', jobId: newestJob() });
    expect(await hosted.call('getCoreJobResult', { jobId: delayed.jobId })).toEqual(delayed);
    const complete = `${'Complete approved answer. '.repeat(2_400)}End.`;
    backend.providerOutcome = async () => ({ result: complete, fallbackFlag: false, dryRun: false });
    await settleCoreJob(delayed.jobId);
    expect(await hosted.call('getCoreJobResult', { jobId: delayed.jobId })).toMatchObject({ status: 'completed', answer: complete });
    expect(backend.providerCalls.map(({ prompt }) => prompt)).toEqual([question.prompt, question.prompt]);
    expect(backend.events.flatMap(({ data }) => data?.tool === 'getCoreJobResult' ? [data.outcome] : [])).toEqual(['pending', 'completed']);
  });

  it('recovers a dropped submission with the same key and never generates twice', async () => {
    const connection = new AbortController();
    const dropped = fetch(await listen() + CORE_MCP_PATH, {
      method: 'POST', signal: connection.signal, body: JSON.stringify(toolCall('coreAsk', question)),
      headers: { Authorization: `Bearer ${await coreToken({ client_id: claude.clientId })}`,
        Accept: 'application/json, text/event-stream', 'Content-Type': 'application/json' },
    });
    await until(() => backend.jobs.size === 1);
    connection.abort();
    await expect(dropped).rejects.toThrow();
    await until(() => backend.events.some(({ data }) => data?.outcome === 'CORE_CANCELLED'));
    const hosted = await session(claude.clientId);
    const jobId = newestJob();
    expect(await hosted.call('coreAsk', question)).toEqual({ ok: true, status: 'pending', jobId });
    await settleCoreJob(jobId);
    expect(await hosted.call('coreAsk', question)).toMatchObject({ status: 'completed', jobId });
    expect(backend.effects()).toMatchObject({ jobs: 1, providerCalls: 1 });
  });

  it('keeps the jobs of a removed frontend and finds them again under its label', async () => {
    const hosted = await session(claude.clientId);
    const { sessionId } = await hosted.call('startCoreSession', { idempotencyKey: 'removed-session' });
    const alone = await hosted.call('coreAsk', question);
    const turn = await hosted.call('coreAsk', { prompt: 'Asked in a session.', idempotencyKey: 'removed-turn', sessionId });

    // Claude is removed while both jobs are open. Another frontend of the owner can still use them.
    const withoutClaude = `${future.frontend}=${future.clientId}`;
    await (await session(claude.clientId, undefined, withoutClaude)).send(toolsList).expect(401);
    const chatGpt = await session(chatGptClient, undefined, withoutClaude);
    for (const { jobId } of [alone, turn]) {
      await settleCoreJob(jobId);
      expect(await chatGpt.call('getCoreJobResult', { jobId })).toMatchObject({ status: 'completed', jobId });
    }
    expect(await chatGpt.call('readCoreMemory', { sessionId })).toEqual({ ok: true, sessionId, notes: [] });
    let context = '';
    backend.providerOutcome = async () => {
      context = readSessionContext() ?? '';
      return { result: 'Continued after the removal.', fallbackFlag: false, dryRun: false };
    };
    const next = await chatGpt.call('coreAsk', { prompt: 'Continue from there.', idempotencyKey: 'after-removal', sessionId });
    await settleCoreJob(next.jobId);
    expect(context).toContain('Asked in a session.');

    // Request keys follow the label, so a replacement client under it reaches the original job.
    const jobs = backend.jobs.size;
    const replacement = await session('replacement-client', undefined, `${claude.frontend}=replacement-client`);
    expect(await replacement.call('coreAsk', question)).toMatchObject({ status: 'completed', jobId: alone.jobId });
    expect(backend.jobs.size).toBe(jobs);
  });

  it.each([
    ['CORE_GENERATION_FAILED', async () => ({ result: 'local fallback', fallbackFlag: true })],
    ['CORE_GENERATION_TIMEOUT', async () => { throw new Error(`timed out with ${PRIVATE_DETAIL}`); }],
    ['CORE_OPERATION_DENIED', async () => { throw Object.assign(new Error(PRIVATE_DETAIL), { code: 'TRINITY_CONTROL_LEAK' }); }],
  ])('reports %s instead of inventing an answer', async (code, providerOutcome) => {
    const hosted = await session(claude.clientId);
    const { jobId } = await hosted.call('coreAsk', question);
    backend.providerOutcome = providerOutcome;
    await settleCoreJob(jobId);
    const reply = await hosted.call('getCoreJobResult', { jobId });
    expect(reply).toEqual({ ok: false, error: { code, message: expect.any(String) } });
    expect(JSON.stringify(reply)).not.toMatch(new RegExp(`fallback|${PRIVATE_DETAIL}`));
  });
});

describe('scoped reads and attribution', () => {
  it('serves authorized diagnostics and productivity, redacted, and states what is unavailable', async () => {
    const diagnostics = await session(claude.clientId, `${CORE_QUERY_SCOPE} ${CORE_DIAGNOSTICS_SCOPE}`);
    const productivity = await session(claude.clientId, `${CORE_QUERY_SCOPE} ${CORE_PRODUCTIVITY_READ_SCOPE}`);
    await diagnostics.send(toolCall('readCoreProductivity', { view: 'focus' })).expect(403);
    await productivity.send(toolCall('inspectCoreDiagnostics', { area: 'overview' })).expect(403);
    const replies = [await diagnostics.call('inspectCoreDiagnostics', { area: 'overview' }),
      await productivity.call('readCoreProductivity', { view: 'summary' })];
    expect(JSON.stringify(replies)).not.toMatch(new RegExp(`${PRIVATE_DETAIL}|syntheticcredential`));
    expect(backend.productivityCalls).toEqual([expect.objectContaining({ principalId: 'owner-principal', workspaceId: 'owner-workspace' })]);
    backend.queueAvailable = false;
    expect(await diagnostics.call('inspectCoreDiagnostics', { area: 'queue' })).toEqual({ ok: true, area: 'queue', queue: { status: 'unavailable' } });
    backend.disconnectProductivity();
    expect(await productivity.call('readCoreProductivity', { view: 'focus' })).toMatchObject({ error: { code: 'CORE_PRODUCTIVITY_UNAVAILABLE' } });
  });

  it('attributes each execution to its frontend without logging content, handles or credentials', async () => {
    const [chatGpt, hosted] = [await session(chatGptClient), await session(claude.clientId)];
    const { sessionId } = await hosted.call('startCoreSession', { idempotencyKey: 'observed-session' });
    const { confirmationToken } = await chatGpt.call('writeCoreMemory', { sessionId, text: 'Observed note.', idempotencyKey: 'observed-note' });
    const { jobId } = await chatGpt.call('coreAsk', { prompt: 'Observed question.', idempotencyKey: 'observed-question' });
    expect(backend.events.map(({ event, data }) => [event, data])).toEqual([
      ['core.tool.completed', { frontend: 'claude', tool: 'startCoreSession', outcome: 'ok' }],
      ['core.tool.completed', { frontend: 'chatgpt', tool: 'writeCoreMemory', outcome: 'CORE_CONFIRMATION_REQUIRED' }],
      ['core.tool.completed', { frontend: 'chatgpt', tool: 'coreAsk', outcome: 'pending' }],
    ]);
    const log = JSON.stringify(backend.events);
    for (const value of [sessionId, confirmationToken, jobId, 'Observed', claude.clientId, coreEnvironment.CHATGPT_CORE_OWNER_SUBJECT]) {
      expect(log).not.toContain(value);
    }
  });
});
