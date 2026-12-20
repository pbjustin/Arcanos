import express, { type RequestHandler } from 'express';
import { TextDecoder } from 'node:util';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import {
  CallToolRequestSchema, JSONRPCRequestSchema, ListToolsRequestSchema, SUPPORTED_PROTOCOL_VERSIONS,
} from '@modelcontextprotocol/sdk/types.js';
import { getRequestAbortSignal, getRequestRemainingMs, runWithRequestAbortTimeout } from '@arcanos/runtime/requestAbort';
import { apiLogger } from '@platform/logging/structuredLogging.js';
import { config as runtimeConfig } from '@platform/runtime/config.js';
import { createRateLimitMiddleware } from '@platform/runtime/security.js';
import {
  CORE_MCP_PATH, CORE_METADATA_PATH, CORE_MEMORY_READ_SCOPE, CORE_MEMORY_WRITE_SCOPE, coreMcpTools, coreMcpToolScope,
  isCoreMcpInput, isCoreMcpMutation, isCoreMcpOutput, isCoreMcpToolName, type CoreMcpToolName, type CoreScope,
} from '@shared/chatgpt/coreMcpContract.js';
import { createClientDisconnectAbortScope } from '@shared/http/clientDisconnectAbort.js';
import { hasUnsafeBlockingConditions } from '@services/safety/runtimeState.js';
import {
  publicProviderRateLimit, resolvePublicProviderClientIdentity,
} from '@transport/http/middleware/publicProviderAdmission.js';
import type { ChatGptPrincipal } from '../chatgpt/auth.js';
import type { executeCoreMcp } from '../chatgpt/core.js';
import {
  CHATGPT_FRONTEND, coreAuthChallenge, corePrincipalActorKey, corePrincipalFrontend, coreProtectedResourceMetadata,
  createCoreTokenVerifier, hasCorePermission, readCoreAuthConfiguration, type CoreAuthConfiguration,
} from '../chatgpt/coreAuth.js';

const CORE_OPERATION_TIMEOUT_MS = 35_000;
const fatalUtf8Decoder = new TextDecoder('utf-8', { fatal: true });
const jsonContentType = /^[\t ]*application\/json(?:[\t ]*;[\t ]*charset[\t ]*=[\t ]*(?:utf-8|"utf-8"))?[\t ]*$/i;

/** Permissions this exact call still needs. A session-bound question also reads and writes Core memory. */
function missingScopes(principal: ChatGptPrincipal, name: CoreMcpToolName, args: unknown): CoreScope[] {
  const usesSession = name === 'coreAsk' && isCoreMcpInput(name, args) && args.sessionId !== undefined;
  return [coreMcpToolScope(name), ...(usesSession ? [CORE_MEMORY_READ_SCOPE, CORE_MEMORY_WRITE_SCOPE] as const : [])]
    .filter(scope => !hasCorePermission(principal, scope));
}

/** The Core resource authenticates every MCP request before allocating or parsing its body. */
export function createChatGptCoreMcpRouter(options: {
  configuration?: CoreAuthConfiguration;
  verification?: Parameters<typeof createCoreTokenVerifier>[1];
  execute?: typeof executeCoreMcp;
  providerAdmission?: RequestHandler;
  isUnsafe?: typeof hasUnsafeBlockingConditions;
  timeoutMs?: number;
} = {}) {
  const router = express.Router({ caseSensitive: true, strict: true });
  const configuration = options.configuration ?? readCoreAuthConfiguration();
  if (configuration.status === 'ready' && configuration.optionalFrontendConfigurationRejected) {
    apiLogger.warn('core.frontend_configuration.rejected', { fallback: CHATGPT_FRONTEND });
  }
  const verify = configuration.status === 'ready' ? createCoreTokenVerifier(configuration, options.verification) : undefined;
  const execute: typeof executeCoreMcp = options.execute
    ?? (async (...args) => (await import('../chatgpt/core.js')).executeCoreMcp(...args));
  const providerAdmission = options.providerAdmission ?? publicProviderRateLimit;
  const isUnsafe = options.isUnsafe ?? hasUnsafeBlockingConditions;
  const principals = new WeakMap<express.Request, ChatGptPrincipal>();
  const providerAdmitted = new WeakSet<express.Request>();
  const clientLimit = createRateLimitMiddleware({
    bucketName: 'chatgpt-core-client', maxRequests: 120, windowMs: 60_000,
    keyGenerator: req => resolvePublicProviderClientIdentity(req, {
      trustRailwayRealIp: runtimeConfig.limits.publicProviderTrustRailwayRealIp,
    }),
  });
  const ownerLimit = createRateLimitMiddleware({
    bucketName: 'chatgpt-core-owner', maxRequests: 30, windowMs: 60_000,
    keyGenerator: req => req.authenticatedActorKey!,
  });
  router.get(CORE_METADATA_PATH, (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (configuration.status !== 'ready') {
      res.status(configuration.status === 'disabled' ? 404 : 503).json({ error: 'CORE_INTEGRATION_UNAVAILABLE' });
      return;
    }
    res.json(coreProtectedResourceMetadata(configuration));
  });
  const authenticate: RequestHandler = async (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Pragma', 'no-cache');
    if (configuration.status !== 'ready' || !verify) {
      res.status(configuration.status === 'disabled' ? 404 : 503).json({ error: 'CORE_INTEGRATION_UNAVAILABLE' });
      return;
    }
    const origin = req.header('origin');
    if (origin && origin !== new URL(configuration.resource).origin && !configuration.allowedOrigins?.includes(origin)) {
      // The header is caller text. Record only the origin it parses to.
      req.logger?.warn('core.origin.denied', { origin: URL.canParse(origin) ? new URL(origin).origin.slice(0, 256) : 'invalid' });
      res.status(403).json({ error: 'CORE_ORIGIN_DENIED' });
      return;
    }
    // An unauthenticated request cannot be attributed to a client, so every connection gets the same consent scopes.
    const challenge = (error: Parameters<typeof coreAuthChallenge>[2]) =>
      res.setHeader('WWW-Authenticate', coreAuthChallenge(configuration, configuration.initialScopes ?? [], error));
    const authorization = req.headersDistinct.authorization;
    const result = await verify(authorization?.length === 1 ? authorization[0] : undefined);
    if (!result.ok) {
      challenge(result.error);
      res.status(result.status).json({ error: 'CORE_AUTHORIZATION_REQUIRED' });
      return;
    }
    try {
      req.authenticatedActorKey = corePrincipalActorKey(result.principal);
    } catch {
      challenge('invalid_token');
      res.status(401).json({ error: 'CORE_AUTHORIZATION_REQUIRED' });
      return;
    }
    principals.set(req, result.principal);
    next();
  };
  router.all(CORE_MCP_PATH, clientLimit, authenticate, ownerLimit);

  const parse = express.json({ limit: 196_608, strict: true, inflate: false, verify: (_req, _res, body) => {
    fatalUtf8Decoder.decode(body);
  } });
  const boundedParser: RequestHandler = (req, res, next) => {
    if (!jsonContentType.test(req.get('content-type') ?? '')) {
      res.status(415).json({ error: 'CORE_REQUEST_INVALID' });
      return;
    }
    parse(req, res, error => {
      if (!error) { next(); return; }
      res.status(error.status === 413 ? 413 : error.status === 415 ? 415 : 400).json({ error: 'CORE_REQUEST_INVALID' });
    });
  };

  const admitQuery: RequestHandler = (req, res, next) => {
    if (Array.isArray(req.body)) {
      res.status(400).json({ error: 'CORE_BATCH_UNSUPPORTED' });
      return;
    }
    // The SDK's version error echoes the header. Keep arbitrary header values out of replies.
    const protocol = req.get('mcp-protocol-version');
    if (req.body?.method !== 'initialize' && protocol !== undefined && !SUPPORTED_PROTOCOL_VERSIONS.includes(protocol)) {
      res.status(400).json({ error: 'CORE_PROTOCOL_UNSUPPORTED' });
      return;
    }
    if (req.body?.method === 'tools/call' && !CallToolRequestSchema.safeParse(req.body).success) {
      res.status(400).json({ error: 'CORE_REQUEST_INVALID' });
      return;
    }
    const principal = principals.get(req)!;
    const name: unknown = req.body?.params?.name;
    const args: unknown = req.body?.params?.arguments;
    if (req.body?.method !== 'tools/call' || !isCoreMcpToolName(name) || !JSONRPCRequestSchema.safeParse(req.body).success) {
      next();
      return;
    }
    const missing = missingScopes(principal, name, args);
    const frontend = corePrincipalFrontend(principal);
    if (missing.length && frontend !== CHATGPT_FRONTEND && configuration.status === 'ready') {
      // ChatGPT reads the authorization challenge in a tool result. Standard MCP clients act only on the HTTP
      // response. The granted scopes are repeated so that renewed consent does not drop them.
      const expired = !hasCorePermission(principal);
      req.logger?.warn('core.scope.required', { frontend, tool: name, scopes: missing });
      res.setHeader('WWW-Authenticate', coreAuthChallenge(
        configuration, [...principal.scopes, ...missing], expired ? 'invalid_token' : 'insufficient_scope'));
      res.status(expired ? 401 : 403).json({ error: 'CORE_AUTHORIZATION_REQUIRED' });
      return;
    }
    if (name !== 'coreAsk' || missing.length || !isCoreMcpInput(name, args)) {
      next();
      return;
    }
    if (isUnsafe()) {
      res.status(503).json({ error: 'CORE_UNAVAILABLE' });
      return;
    }
    providerAdmission(req, res, error => {
      if (error) {
        res.status(503).json({ error: 'CORE_UNAVAILABLE' });
        return;
      }
      providerAdmitted.add(req);
      next();
    });
  };

  router.post(CORE_MCP_PATH, boundedParser, admitQuery, async (req, res) => {
    const principal = principals.get(req)!;
    const frontend = corePrincipalFrontend(principal);
    const disconnect = createClientDisconnectAbortScope(req, res, 'Core client disconnected.');
    const server = new Server({ name: 'arcanos-core-private', version: '1.0.0' }, {
      capabilities: { tools: {} },
      instructions: 'Use Core for backend-dependent questions. Preserve the original prompt and the same idempotency key for an uncertain submission. Continue an accepted job by polling getCoreJobResult for that job ID only, up to three times per turn. If still pending, report it as pending. Present a Core answer only after backend completion. Use only an owned Core session for backend memory. Obtain explicit user approval after a memory save challenge before returning its token with the exact original request.',
    });
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    server.setRequestHandler(ListToolsRequestSchema, async () => ({
      tools: coreMcpTools.filter(tool => hasCorePermission(principal, coreMcpToolScope(tool.name))),
    }));
    server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
      const name = request.params.name;
      if (!isCoreMcpToolName(name)) return toolError('CORE_TOOL_UNAVAILABLE');
      const args = request.params.arguments;
      const [missingScope] = missingScopes(principal, name, args);
      if (missingScope) {
        return {
          ...toolError('CORE_PERMISSION_DENIED'),
          _meta: {
            'mcp/www_authenticate': configuration.status === 'ready'
              ? [coreAuthChallenge(configuration, [missingScope], hasCorePermission(principal) ? 'insufficient_scope' : 'invalid_token')]
              : [],
          },
        };
      }
      if (!isCoreMcpInput(name, args)) return toolError('CORE_INPUT_INVALID');
      if (name === 'coreAsk' && !providerAdmitted.has(req)) return toolError('CORE_UNAVAILABLE');
      if (isCoreMcpMutation(name) && isUnsafe()) return toolError('CORE_UNAVAILABLE');

      const inheritedSignal = getRequestAbortSignal();
      const signal = AbortSignal.any([disconnect.signal, extra.signal, ...(inheritedSignal ? [inheritedSignal] : [])]);
      const timeoutMs = Math.min(CORE_OPERATION_TIMEOUT_MS, options.timeoutMs ?? CORE_OPERATION_TIMEOUT_MS,
        getRequestRemainingMs() ?? CORE_OPERATION_TIMEOUT_MS, principal.expiresAt * 1_000 - Date.now());
      if (timeoutMs <= 0) return toolError('CORE_TIMEOUT');
      // Attribute each execution to its verified frontend without recording any content or identifier.
      const observe = (outcome: string) => req.logger?.info('core.tool.completed', { frontend, tool: name, outcome });
      let aborted = false;
      try {
        const output = await runWithRequestAbortTimeout({
          timeoutMs, requestId: req.requestId, parentSignal: signal, abortMessage: 'Core request timed out.',
          onAbort: () => { aborted = true; },
        }, () => execute(principal, name, args, { requestId: req.requestId, traceId: req.traceId }));
        if (!isCoreMcpOutput(name, output)) {
          observe('CORE_OUTPUT_INVALID');
          return toolError('CORE_OUTPUT_INVALID');
        }
        observe(!output.ok ? output.error.code : 'status' in output ? output.status : 'ok');
        // ChatGPT reads the structured reply, so its text omits the short-lived confirmation token. Other MCP
        // clients may show their model only the text, which must then carry the complete structured reply.
        const text: Record<string, unknown> = { ...output };
        if (frontend === CHATGPT_FRONTEND) delete text.confirmationToken;
        return {
          structuredContent: { ...output },
          content: [{ type: 'text' as const, text: JSON.stringify(text) }],
          ...(!output.ok ? { isError: true } : {}),
        };
      } catch {
        const code = aborted ? (signal.aborted ? 'CORE_CANCELLED' : 'CORE_TIMEOUT') : 'CORE_UNAVAILABLE';
        observe(code);
        return toolError(code);
      }
    });
    res.once('close', () => {
      disconnect.cleanup();
      void server.close().catch(() => {});
    });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch {
      if (!res.headersSent) res.status(500).json({ error: 'CORE_REQUEST_FAILED' });
    }
  });

  router.all(CORE_MCP_PATH, (_req, res) => {
    res.status(405).set('Allow', 'POST').json({ error: 'CORE_METHOD_UNSUPPORTED' });
  });
  return router;
}

function toolError(code: string) {
  return { isError: true, content: [{ type: 'text' as const, text: code }] };
}
