import { createHash } from 'node:crypto';
import { createRemoteJWKSet } from 'jose';
import { parseCorsAllowedOrigins } from '@platform/runtime/corsConfig.js';
import { getEnv } from '@platform/runtime/env.js';
import {
  CORE_APPROVAL_PATH, CORE_MCP_PATH, CORE_METADATA_PATH, CORE_QUERY_SCOPE, CORE_SCOPES, type CoreMcpToolName, type CoreScope,
} from '@shared/chatgpt/coreMcpContract.js';
import {
  readPasskeyCredentials, type PasskeyCredential, type PasskeyRelyingParty,
} from '@shared/security/passkeyAssertion.js';
import {
  createScopedChatGptTokenVerifier, hasVerifiedChatGptPermission, readHttpsIdentifier,
  type ChatGptPrincipal, type EnvironmentReader, type ReadyChatGptAuthConfiguration,
} from './auth.js';

/** The original registration. Its stored sessions and jobs predate frontend labels. */
export const CHATGPT_FRONTEND = 'chatgpt';

/**
 * ChatGPT keeps its own save flow. Any other frontend may save only where the owner can approve notes on the ARCANOS
 * approval page, which needs at least one registered approval passkey.
 */
export function isCoreToolAvailableForFrontend(frontend: string, name: CoreMcpToolName, approvalsAvailable = false): boolean {
  return name !== 'writeCoreMemory' || frontend === CHATGPT_FRONTEND || approvalsAvailable;
}

/** The setting that registers the owner's approval passkeys. */
export const CORE_APPROVAL_PASSKEYS_SETTING = 'CHATGPT_CORE_APPROVAL_PASSKEYS';

/** An approved OAuth registration. The label is server configuration, never a request value. */
interface CoreFrontendClient {
  readonly frontend: string;
  readonly oauthClientId: string;
}

export interface ReadyCoreAuthConfiguration extends ReadyChatGptAuthConfiguration {
  readonly ownerSubject: string;
  /** The ChatGPT registration. It may be absent only while another client is approved. */
  readonly oauthClientId?: string;
  readonly additionalClients?: readonly CoreFrontendClient[];
  /** Scopes a connection-level challenge requests. Core asks for the query scope alone by default. */
  readonly initialScopes?: readonly CoreScope[];
  /** Origins accepted in addition to the resource's own. */
  readonly allowedOrigins?: readonly string[];
  /** A malformed optional setting left only the independently valid ChatGPT configuration active. */
  readonly optionalFrontendConfigurationRejected?: true;
  /** The owner's approval passkeys. Without one, frontends other than ChatGPT cannot save notes. */
  readonly approvalPasskeys?: readonly PasskeyCredential[];
  /** The passkey setting was malformed, so no passkey is registered. */
  readonly approvalPasskeysRejected?: true;
}

export type CoreAuthConfiguration = { status: 'disabled' | 'misconfigured' } | ReadyCoreAuthConfiguration;

const verifiedCoreFrontends = new WeakMap<ChatGptPrincipal, string>();
const ownerIdentifier = /^[^\u0000-\u001f\u007f]{1,256}$/u;
const additionalClient = /^(?<frontend>[a-z0-9]+(?:-[a-z0-9]+)*)=(?<oauthClientId>[\w.~:/@-]{1,256})$/u;

/** Read `label=client-id` entries. One malformed, repeated or reserved entry rejects the whole list. */
function readAdditionalClients(value: string | undefined, chatGptClientId: string | undefined): CoreFrontendClient[] | null {
  if (value === undefined) return [];
  const clients: CoreFrontendClient[] = [];
  for (const entry of value.split(',')) {
    const { frontend, oauthClientId } = additionalClient.exec(entry.trim())?.groups ?? {};
    if (!frontend || !oauthClientId || frontend.length > 64 || frontend === CHATGPT_FRONTEND || oauthClientId === chatGptClientId
      || clients.some(client => client.frontend === frontend || client.oauthClientId === oauthClientId)) return null;
    clients.push(Object.freeze({ frontend, oauthClientId }));
  }
  return clients;
}

/** Read an OAuth scope string of distinct Core scopes that keeps the base query permission. */
function readInitialScopes(value: string | undefined): CoreScope[] | null {
  const requested = value === undefined ? [CORE_QUERY_SCOPE] : value.split(' ');
  const scopes = CORE_SCOPES.filter(scope => requested.includes(scope));
  return scopes.length === requested.length && scopes.includes(CORE_QUERY_SCOPE) ? scopes : null;
}

function readAllowedOrigins(value: string | undefined): string[] | null {
  if (value === undefined) return [];
  const { origins, valid } = parseCorsAllowedOrigins(value);
  return valid && origins.every(origin => origin.startsWith('https://')) ? origins : null;
}

/** Core is unavailable until its exact resource, private owner and at least one OAuth client are configured. */
export function readCoreAuthConfiguration(read: EnvironmentReader = getEnv): CoreAuthConfiguration {
  if (read('CHATGPT_CORE_ENABLED') !== 'true') return { status: 'disabled' };
  const issuer = readHttpsIdentifier(read('CHATGPT_CORE_ISSUER'));
  const resource = readHttpsIdentifier(read('CHATGPT_CORE_RESOURCE'));
  const jwksUrl = readHttpsIdentifier(read('CHATGPT_CORE_JWKS_URL'));
  const ownerSubject = read('CHATGPT_CORE_OWNER_SUBJECT');
  const oauthClientId = read('CHATGPT_CORE_OAUTH_CLIENT_ID');
  if (!issuer || !resource || !jwksUrl || resource !== new URL(resource).origin + CORE_MCP_PATH
    || !ownerSubject || ownerSubject !== ownerSubject.trim() || !ownerIdentifier.test(ownerSubject)
    || (oauthClientId !== undefined && (oauthClientId !== oauthClientId.trim() || !ownerIdentifier.test(oauthClientId)))) {
    return { status: 'misconfigured' };
  }
  const additionalClients = readAdditionalClients(read('CHATGPT_CORE_ADDITIONAL_OAUTH_CLIENTS'), oauthClientId);
  const initialScopes = readInitialScopes(read('CHATGPT_CORE_INITIAL_SCOPES'));
  const allowedOrigins = readAllowedOrigins(read('CHATGPT_CORE_ALLOWED_ORIGINS'));
  const rejectOptionalConfiguration = !additionalClients || !initialScopes || !allowedOrigins;
  if (oauthClientId === undefined && (rejectOptionalConfiguration || additionalClients.length === 0)) {
    return { status: 'misconfigured' };
  }
  const approvalPasskeys = readPasskeyCredentials(read(CORE_APPROVAL_PASSKEYS_SETTING));
  return Object.freeze({
    status: 'ready', issuer, resource, jwksUrl, ownerSubject, oauthClientId,
    approvalPasskeys: Object.freeze(approvalPasskeys ?? []),
    ...(approvalPasskeys ? {} : { approvalPasskeysRejected: true as const }),
    ...(rejectOptionalConfiguration ? {
      additionalClients: [],
      initialScopes: [CORE_QUERY_SCOPE] as const,
      allowedOrigins: [],
      optionalFrontendConfigurationRejected: true as const,
    } : { additionalClients, initialScopes, allowedOrigins }),
    metadataUrl: new URL(CORE_METADATA_PATH, resource).href,
  });
}

/**
 * Every approved client gets its own complete verification policy, so a token is accepted only when its
 * signed client claims name exactly one of them. Removing one client leaves the others unchanged.
 */
export function createCoreTokenVerifier(
  config: ReadyCoreAuthConfiguration,
  options: Parameters<typeof createScopedChatGptTokenVerifier>[2] = {},
) {
  const clients: CoreFrontendClient[] = [
    ...(config.oauthClientId === undefined ? [] : [{ frontend: CHATGPT_FRONTEND, oauthClientId: config.oauthClientId }]),
    ...config.additionalClients ?? [],
  ];
  // The clients share one issuer and therefore one signing-key cache, with the shared verifier's bounds.
  const keyResolver = options.keyResolver ?? createRemoteJWKSet(new URL(config.jwksUrl), {
    timeoutDuration: 3_000, cooldownDuration: 30_000, cacheMaxAge: 600_000,
  });
  const verifiers = clients.map(({ oauthClientId }) => createScopedChatGptTokenVerifier(config, {
    requiredScope: CORE_QUERY_SCOPE,
    allowedScopes: CORE_SCOPES,
    ownerSubject: config.ownerSubject,
    oauthClientId,
    singleAudience: true,
  }, { ...options, keyResolver }));
  return async (authorization: string | undefined) => {
    const results = await Promise.all(verifiers.map(verify => verify(authorization)));
    // Client identifiers are distinct, so at most one policy accepts a token.
    const accepted = results.findIndex(result => result.ok);
    const result = results[Math.max(accepted, 0)];
    if (result.ok) verifiedCoreFrontends.set(result.principal, clients[accepted].frontend);
    return result;
  };
}

export function hasCorePermission(principal: ChatGptPrincipal | undefined, scope: CoreScope = CORE_QUERY_SCOPE): boolean {
  return Boolean(principal && verifiedCoreFrontends.has(principal)
    && hasVerifiedChatGptPermission(principal, CORE_QUERY_SCOPE)
    && hasVerifiedChatGptPermission(principal, scope));
}

/** The configured label of the client whose signed claims admitted this principal. */
export function corePrincipalFrontend(principal: ChatGptPrincipal): string {
  const frontend = verifiedCoreFrontends.get(principal);
  if (!frontend) throw new Error('CORE_PERMISSION_DENIED');
  return frontend;
}

/** Shared by the owner's approved clients, stable across token renewal, and separate from legacy actor namespaces. */
export function corePrincipalActorKey(principal: ChatGptPrincipal): string {
  if (!hasCorePermission(principal)) throw new Error('CORE_PERMISSION_DENIED');
  return 'chatgpt-core:' + createHash('sha256').update(JSON.stringify([principal.issuer, principal.subject])).digest('hex');
}

/** Approval passkeys belong to the Core resource's own host: its origin is the only page that can use them. */
export function coreApprovalRelyingParty(config: ReadyCoreAuthConfiguration): PasskeyRelyingParty {
  const { origin, hostname } = new URL(config.resource);
  return { origin, rpId: hostname };
}

/** The approval page, when the owner has a passkey to approve with. */
export function coreApprovalPage(config: CoreAuthConfiguration): string | undefined {
  return config.status === 'ready' && config.approvalPasskeys?.length
    ? coreApprovalRelyingParty(config).origin + CORE_APPROVAL_PATH : undefined;
}

export function coreProtectedResourceMetadata(config: ReadyCoreAuthConfiguration) {
  return {
    resource: config.resource,
    authorization_servers: [config.issuer],
    scopes_supported: [...CORE_SCOPES],
    bearer_methods_supported: ['header'],
  };
}

/** Request the listed scopes. Every Core tool also needs the query scope, so a challenge always includes it. */
export function coreAuthChallenge(
  config: ReadyCoreAuthConfiguration,
  scopes: readonly string[],
  error: 'invalid_token' | 'insufficient_scope',
) {
  const requested = CORE_SCOPES.filter(scope => scope === CORE_QUERY_SCOPE || scopes.includes(scope));
  return `Bearer resource_metadata="${config.metadataUrl}", scope="${requested.join(' ')}"`
    + `, error="${error}", error_description="Connect the authorized private Core owner account."`;
}
