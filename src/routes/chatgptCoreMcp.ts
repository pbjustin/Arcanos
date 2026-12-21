import express, { type RequestHandler, type Response } from 'express';
import { TextDecoder } from 'node:util';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import {
  CLIENT_CAPABILITIES_META_KEY, Server as StatelessServer, classifyInboundRequest, createMcpHandler, inputRequired, inputResponse,
  type ServerContext,
} from '@modelcontextprotocol/server';
import {
  CallToolRequestSchema, ErrorCode, JSONRPCRequestSchema, ListToolsRequestSchema, McpError, SUPPORTED_PROTOCOL_VERSIONS,
} from '@modelcontextprotocol/sdk/types.js';
import { getRequestAbortSignal, getRequestRemainingMs, runWithRequestAbortTimeout } from '@arcanos/runtime/requestAbort';
import { apiLogger } from '@platform/logging/structuredLogging.js';
import { config as runtimeConfig } from '@platform/runtime/config.js';
import { createRateLimitMiddleware } from '@platform/runtime/security.js';
import {
  CORE_MCP_PATH, CORE_METADATA_PATH, CORE_MEMORY_READ_SCOPE, CORE_MEMORY_WRITE_SCOPE, coreMcpFormTools, coreMcpTools,
  coreMcpToolScope, isCoreMcpInput, isCoreMcpMutation, isCoreMcpOutput, isCoreMcpToolName, type CoreMcpToolName, type CoreScope,
} from '@shared/chatgpt/coreMcpContract.js';
import { createClientDisconnectAbortScope } from '@shared/http/clientDisconnectAbort.js';
import { isRecord } from '@shared/typeGuards.js';
import { hasUnsafeBlockingConditions } from '@services/safety/runtimeState.js';
import {
  publicProviderRateLimit, resolvePublicProviderClientIdentity,
} from '@transport/http/middleware/publicProviderAdmission.js';
import type { ChatGptPrincipal } from '../chatgpt/auth.js';
import type { CoreApproval, CoreApprovalRequest, executeCoreMcp } from '../chatgpt/core.js';
import {
  CHATGPT_FRONTEND, coreAuthChallenge, corePrincipalActorKey, corePrincipalFrontend, coreProtectedResourceMetadata,
  createCoreTokenVerifier, hasCorePermission, isCoreToolAvailableForFrontend, readCoreAuthConfiguration,
  type CoreAuthConfiguration, type ReadyCoreAuthConfiguration,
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

/** The first MCP version that sends every request on its own. A client with a newer one is told to use this one. */
const STATELESS_PROTOCOL_VERSION = '2026-07-28';

/**
 * Only the stateless protocol lets Core ask the owner in a form. ChatGPT keeps the protocol and the save flow that
 * its installed app uses.
 */
function usesStatelessMcp(req: express.Request, frontend: string): boolean {
  const version = req.get('mcp-protocol-version');
  return frontend !== CHATGPT_FRONTEND && req.body?.method !== 'initialize'
    && version !== undefined && /^\d{4}-\d{2}-\d{2}$/u.test(version) && version >= STATELESS_PROTOCOL_VERSION;
}

/**
 * A protocol header as Core passes it to the SDK. The SDK repeats a mismatched value in its error, so values that no
 * client needs stay out.
 */
function statelessHeader(req: express.Request, name: string): string | undefined {
  const value = req.get(name);
  return value !== undefined && /^[\w./?=+*;," -]{1,256}$/u.test(value) ? value : undefined;
}

/**
 * A name header as the SDK reads it. A client may send any value as UTF-8 in base64 between `=?base64?` and `?=`. A
 * value that is not canonical base64 names nothing.
 */
function decodeNameHeader(value: string): string | undefined {
  if (!value.startsWith('=?base64?') || !value.endsWith('?=')) return value;
  const encoded = value.slice('=?base64?'.length, -'?='.length);
  if (!/^(?:[\dA-Za-z+/]{4})*(?:[\dA-Za-z+/]{2}==|[\dA-Za-z+/]{3}=)?$/u.test(encoded)) return undefined;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.from(encoded, 'base64'));
  } catch {
    return undefined;
  }
}

/**
 * Whether the SDK will run this stateless tool call. It checks the headers, envelope and request state only after Core
 * has admitted a question, so Core checks them first, with the SDK's classifier and rules. A call that the SDK refuses
 * for them does not count against the question budget.
 */
function isRunnableStatelessCall(req: express.Request, name: string): boolean {
  const header = (field: string) => statelessHeader(req, field)?.replace(/^ +| +$/gu, '');
  const [mcpMethodHeader, mcpNameHeader] = [header('mcp-method'), header('mcp-name')];
  const route = classifyInboundRequest({
    httpMethod: 'POST', protocolVersionHeader: header('mcp-protocol-version'), mcpMethodHeader, mcpNameHeader, body: req.body,
  });
  const requestState: unknown = req.body.params.requestState;
  return route.kind === 'modern' && route.classification.revision === STATELESS_PROTOCOL_VERSION
    && mcpMethodHeader === 'tools/call' && mcpNameHeader !== undefined && decodeNameHeader(mcpNameHeader) === name
    && (requestState === undefined || typeof requestState === 'string');
}

const APPROVAL_REQUEST = 'approval';

/** Ask the owner through the app. The app returns the challenge as state, and its model sees neither. */
function askOwner({ message, challengeId }: CoreApprovalRequest['approvalRequest']) {
  return inputRequired({
    inputRequests: {
      [APPROVAL_REQUEST]: inputRequired.elicit({
        message,
        requestedSchema: {
          type: 'object', properties: { approve: { type: 'boolean', title: 'Save this exact note', default: false } },
        },
      }),
    },
    requestState: challengeId,
  });
}

/** Read the owner's answer from where the app puts it, beside the tool arguments. Only a ticked box approves. */
function readApproval({ mcpReq }: ServerContext): CoreApproval {
  const declared = (mcpReq.envelope as Record<string, unknown> | undefined)?.[CLIENT_CAPABILITIES_META_KEY];
  const elicitation = isRecord(declared) ? declared.elicitation : undefined;
  const reply = inputResponse(mcpReq.inputResponses, APPROVAL_REQUEST);
  return {
    // An empty declaration means forms. One that names only links does not.
    canAsk: isRecord(elicitation) && (isRecord(elicitation.form) || elicitation.url === undefined),
    challengeId: mcpReq.requestState<string>(),
    ...(reply.kind !== 'elicit' ? {} : {
      answer: reply.action === 'cancel' ? 'unanswered'
        : reply.action === 'accept' && reply.content?.approve === true ? 'approved' : 'declined',
    }),
  };
}

/** Answer one stateless request. Core has already authenticated, bounded and parsed it. */
async function answerStatelessRequest(req: express.Request, res: Response, server: StatelessServer, signal: AbortSignal) {
  // Core has already accepted the body as JSON.
  const headers = new Headers({ 'content-type': 'application/json', accept: req.get('accept') ?? '' });
  for (const name of ['mcp-protocol-version', 'mcp-method', 'mcp-name']) {
    const value = statelessHeader(req, name);
    if (value !== undefined) headers.set(name, value);
  }
  // Core publishes no changes, so it holds no subscription open. ChatGPT and older clients never reach this handler.
  const handler = createMcpHandler(() => server, { legacy: 'reject', maxSubscriptions: 0 });
  const reply = await handler.fetch(
    new Request(new URL(CORE_MCP_PATH, 'http://localhost'), { method: 'POST', headers, signal }), { parsedBody: req.body });
  reply.headers.forEach((value, name) => res.setHeader(name, value));
  res.status(reply.status).end(await reply.text());
}

function sendAuthorizationChallenge(
  res: Response,
  config: ReadyCoreAuthConfiguration,
  scopes: readonly string[],
  error: 'invalid_token' | 'insufficient_scope',
): void {
  res.setHeader('WWW-Authenticate', coreAuthChallenge(config, scopes, error));
  res.status(error === 'invalid_token' ? 401 : 403).json({ error: 'CORE_AUTHORIZATION_REQUIRED' });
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
    const foreignOrigin = Boolean(origin) && origin !== new URL(configuration.resource).origin;
    const denyOrigin = () => {
      // The header is caller text. Record only the origin it parses to.
      req.logger?.warn('core.origin.denied', { origin: URL.canParse(origin!) ? new URL(origin!).origin.slice(0, 256) : 'invalid' });
      res.status(403).json({ error: 'CORE_ORIGIN_DENIED' });
    };
    if (foreignOrigin && !configuration.allowedOrigins?.includes(origin!)) {
      denyOrigin();
      return;
    }
    // An unauthenticated request cannot be attributed to a client, so every connection gets the same consent scopes.
    const challenge = (error: Parameters<typeof coreAuthChallenge>[2]) =>
      sendAuthorizationChallenge(res, configuration, configuration.initialScopes ?? [], error);
    const authorization = req.headersDistinct.authorization;
    const result = await verify(authorization?.length === 1 ? authorization[0] : undefined);
    if (!result.ok) {
      challenge(result.error);
      return;
    }
    try {
      req.authenticatedActorKey = corePrincipalActorKey(result.principal);
    } catch {
      if (corePrincipalFrontend(result.principal) === CHATGPT_FRONTEND) {
        challenge('invalid_token');
      } else {
        sendAuthorizationChallenge(res, configuration, result.principal.scopes, 'invalid_token');
      }
      return;
    }
    // Origins approved for other frontends do not extend ChatGPT's. It keeps only the resource's own.
    if (foreignOrigin && corePrincipalFrontend(result.principal) === CHATGPT_FRONTEND) {
      denyOrigin();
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

  // A verified generic credential can expire while the request arrives or awaits admission.
  // Renewal can request only its existing grants. A fresh token may then negotiate additional scopes.
  const rejectExpiredGenericCredential = (res: Response, principal: ChatGptPrincipal, frontend: string): boolean => {
    if (frontend === CHATGPT_FRONTEND || configuration.status !== 'ready' || hasCorePermission(principal)) return false;
    sendAuthorizationChallenge(res, configuration, principal.scopes, 'invalid_token');
    return true;
  };

  const admitQuery: RequestHandler = (req, res, next) => {
    const principal = principals.get(req)!;
    const frontend = corePrincipalFrontend(principal);
    if (rejectExpiredGenericCredential(res, principal, frontend)) return;
    if (Array.isArray(req.body)) {
      res.status(400).json({ error: 'CORE_BATCH_UNSUPPORTED' });
      return;
    }
    // The SDK's version error echoes the header. Keep arbitrary header values out of replies.
    const protocol = req.get('mcp-protocol-version');
    const hasApprovalForm = usesStatelessMcp(req, frontend);
    if (req.body?.method !== 'initialize' && protocol !== undefined && !hasApprovalForm
      && !SUPPORTED_PROTOCOL_VERSIONS.includes(protocol)) {
      res.status(400).json({ error: 'CORE_PROTOCOL_UNSUPPORTED' });
      return;
    }
    if (req.body?.method === 'tools/call' && !CallToolRequestSchema.safeParse(req.body).success) {
      res.status(400).json({ error: 'CORE_REQUEST_INVALID' });
      return;
    }
    const name: unknown = req.body?.params?.name;
    const args: unknown = req.body?.params?.arguments;
    if (req.body?.method !== 'tools/call' || !isCoreMcpToolName(name)
      || !isCoreToolAvailableForFrontend(frontend, name, hasApprovalForm)
      || !JSONRPCRequestSchema.safeParse(req.body).success) {
      next();
      return;
    }
    const missing = missingScopes(principal, name, args);
    if (missing.length && frontend !== CHATGPT_FRONTEND && configuration.status === 'ready') {
      if (rejectExpiredGenericCredential(res, principal, frontend)) return;
      req.logger?.warn('core.scope.required', { frontend, tool: name, scopes: missing });
      sendAuthorizationChallenge(res, configuration, [...principal.scopes, ...missing], 'insufficient_scope');
      return;
    }
    if (name !== 'coreAsk' || missing.length || !isCoreMcpInput(name, args)
      || (hasApprovalForm && !isRunnableStatelessCall(req, name))) {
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
    const hasApprovalForm = usesStatelessMcp(req, frontend);
    const disconnect = createClientDisconnectAbortScope(req, res, 'Core client disconnected.');
    const serverInfo = { name: 'arcanos-core-private', version: '1.0.0' };
    const serverOptions = {
      capabilities: { tools: {} },
      instructions: 'Use Core for backend-dependent questions. Preserve the original prompt and the same idempotency key for an uncertain submission. Continue an accepted job by polling getCoreJobResult for that job ID only, up to three times per turn. If still pending, report it as pending. Present a Core answer only after backend completion. Use only an owned Core session for backend memory.'
        + (frontend === CHATGPT_FRONTEND
          ? ' Obtain explicit user approval after a memory save challenge before returning its token with the exact original request.'
          : hasApprovalForm
            ? ' To save a memory note, send its exact text once. Core asks the owner to approve it in a form, and only that answer counts.'
            : ' Saving memory notes is unavailable on this connection.'),
    };
    const listTools = async () => {
      if (frontend !== CHATGPT_FRONTEND && !hasCorePermission(principal)) {
        throw new McpError(ErrorCode.InternalError, 'CORE_TIMEOUT');
      }
      return {
        tools: (hasApprovalForm ? coreMcpFormTools : coreMcpTools).filter(tool =>
          isCoreToolAvailableForFrontend(frontend, tool.name, hasApprovalForm)
          && hasCorePermission(principal, coreMcpToolScope(tool.name))),
      };
    };
    const callTool = async (
      { name, arguments: args }: { name: string; arguments?: unknown }, requestSignal: AbortSignal, approval?: CoreApproval,
    ) => {
      if (!isCoreMcpToolName(name) || !isCoreToolAvailableForFrontend(frontend, name, hasApprovalForm)) {
        return toolError('CORE_TOOL_UNAVAILABLE');
      }
      const [missingScope] = missingScopes(principal, name, args);
      if (missingScope) {
        // If transport processing outlasted a generic credential, stop without a tool-level scope challenge.
        if (frontend !== CHATGPT_FRONTEND) return toolError('CORE_TIMEOUT');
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
      const signal = AbortSignal.any([disconnect.signal, requestSignal, ...(inheritedSignal ? [inheritedSignal] : [])]);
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
        }, () => execute(principal, name, args, {
          requestId: req.requestId, traceId: req.traceId, ...(approval ? { approval } : {}),
        }));
        if ('approvalRequest' in output) {
          observe('approval_requested');
          return output;
        }
        if (!isCoreMcpOutput(name, output)) {
          observe('CORE_OUTPUT_INVALID');
          return toolError('CORE_OUTPUT_INVALID');
        }
        observe(!output.ok ? output.error.code : 'status' in output ? output.status : 'ok');
        // Only ChatGPT's model handles the save token, and only in its structured reply.
        const { confirmationToken: _token, ...withoutToken } = output as Record<string, unknown>;
        return {
          structuredContent: frontend === CHATGPT_FRONTEND ? { ...output } : withoutToken,
          content: [{ type: 'text' as const, text: JSON.stringify(withoutToken) }],
          ...(!output.ok ? { isError: true } : {}),
        };
      } catch {
        const code = aborted ? (signal.aborted ? 'CORE_CANCELLED' : 'CORE_TIMEOUT') : 'CORE_UNAVAILABLE';
        observe(code);
        return toolError(code);
      }
    };
    if (hasApprovalForm) {
      const server = new StatelessServer(serverInfo, serverOptions);
      server.setRequestHandler('tools/list', listTools);
      server.setRequestHandler('tools/call', async (request, context) => {
        const reply = await callTool(request.params, context.mcpReq.signal, readApproval(context));
        return 'approvalRequest' in reply ? askOwner(reply.approvalRequest) : reply;
      });
      res.once('close', () => {
        disconnect.cleanup();
        void server.close().catch(() => {});
      });
      if (rejectExpiredGenericCredential(res, principal, frontend)) return;
      try {
        await answerStatelessRequest(req, res, server, disconnect.signal);
      } catch {
        if (!res.headersSent) res.status(500).json({ error: 'CORE_REQUEST_FAILED' });
      }
      return;
    }
    const server = new Server(serverInfo, serverOptions);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    server.setRequestHandler(ListToolsRequestSchema, listTools);
    server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
      const reply = await callTool(request.params, extra.signal);
      return 'approvalRequest' in reply ? toolError('CORE_TOOL_UNAVAILABLE') : reply;
    });
    res.once('close', () => {
      disconnect.cleanup();
      void server.close().catch(() => {});
    });
    try {
      await server.connect(transport);
      if (rejectExpiredGenericCredential(res, principal, frontend)) return;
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
