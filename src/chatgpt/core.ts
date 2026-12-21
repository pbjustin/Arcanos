import { getRequestAbortSignal } from '@arcanos/runtime';
import { IdempotencyKeyConflictError } from '@core/db/repositories/jobRepository.js';
import {
  CORE_MEMORY_READ_SCOPE, CORE_MEMORY_WRITE_SCOPE, CORE_MCP_PATH,
  coreMcpToolScope, isCoreMcpInput, isCoreMcpToolName, type CoreMcpInputs, type CoreMcpToolName,
} from '@shared/chatgpt/coreMcpContract.js';
import { CORE_GPT_ID } from '@shared/chatgpt/coreJob.js';
import { inspectChatGptCoreDiagnostics } from '@services/chatgptCoreDiagnostics.js';
import { inspectChatGptCoreProductivity } from '@services/chatgptCoreProductivity.js';
import { enqueueCoreQuery, getCoreJobResult } from '@services/chatgptCoreJobs.js';
import {
  appendCoreNote, findCoreNote, hasCoreNoteRoom, readCoreSession, startCoreSession, type CoreSession,
} from '@services/chatgptCoreSession.js';
import { resolveCoreStorageKey } from '@services/chatgptCoreStorage.js';
import { sanitizeCoreText } from '@services/chatgptCorePrivacy.js';
import {
  buildConfirmationRequestFingerprintHash, createConfirmationChallenge, verifyConfirmationChallenge,
} from '@transport/http/middleware/confirmationChallengeStore.js';
import type { ChatGptPrincipal } from './auth.js';
import type { OwnerApprovals } from '@services/ownerApprovals.js';
import { coreNoteOperation } from './coreApprovals.js';
import {
  CHATGPT_FRONTEND, corePrincipalActorKey, corePrincipalFrontend, hasCorePermission, isCoreToolAvailableForFrontend,
} from './coreAuth.js';

const errorMessages = {
  CORE_APPROVAL_DECLINED: 'The owner denied this note on the ARCANOS approval page. Core did not save it.',
  CORE_APPROVAL_REQUIRED: 'Core has not saved this note. Give the user the approvalUrl exactly as returned. Only the owner can approve or deny the note, on that ARCANOS page with their passkey. Approval given in this conversation does not count. When the user says that they have decided, repeat this exact request to read the result.',
  CORE_APPROVAL_UNAVAILABLE: 'Too many notes are waiting for the owner to decide. Core did not save this note.',
  CORE_CONFIRMATION_REQUIRED: 'Confirm this exact Core memory save, then return the issued confirmation token.',
  CORE_IDEMPOTENCY_CONFLICT: 'This idempotency key already identifies a different request.',
  CORE_INPUT_INVALID: 'The Core request is invalid.',
  CORE_MEMORY_LIMIT_REACHED: 'This Core session has reached its saved-note limit.',
  CORE_PERMISSION_DENIED: 'The requested Core permission is required.',
  CORE_PRODUCTIVITY_UNAVAILABLE: 'Core productivity reads are unavailable.',
  CORE_SENSITIVE_INPUT: 'Remove credential-shaped data from the request and try again.',
  CORE_SESSION_NOT_FOUND: 'The Core session is unavailable.',
  CORE_STORAGE_UNAVAILABLE: 'Core storage is unavailable.',
  CORE_UNAVAILABLE: 'The Core operation could not be completed.',
} as const;

type CoreErrorCode = keyof typeof errorMessages;

/** Where the owner decides the notes that frontends other than ChatGPT ask to save: the page, and its approvals. */
export interface CoreApprovalChannel {
  readonly page: string;
  readonly approvals: OwnerApprovals;
}

/** A frontend other than ChatGPT, as its verified registration names it, and where the owner decides. */
interface CoreApprovalRoute extends CoreApprovalChannel {
  readonly frontend: string;
  readonly frontendClient: string;
}

function failure(code: CoreErrorCode) {
  return { ok: false as const, error: { code, message: errorMessages[code] } };
}

function checkInputText(value: string, key: Buffer): string {
  const text = value.trim();
  if (!text || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(text)) {
    throw new Error('CORE_INPUT_INVALID');
  }
  if (sanitizeCoreText(text, key) !== text) throw new Error('CORE_SENSITIVE_INPUT');
  return text;
}

/**
 * Models choose idempotency keys, so two frontends can choose the same one. The verified frontend keeps their
 * sessions, jobs and saves apart. ChatGPT keys keep the form that its stored records already use.
 */
function separateFrontendKeys<Input extends object>(frontend: string, input: Input): Input {
  return frontend !== CHATGPT_FRONTEND && 'idempotencyKey' in input
    ? { ...input, idempotencyKey: `${frontend}/${input.idempotencyKey}` } : input;
}

/**
 * Ask the owner to approve the exact note on the ARCANOS approval page. The frontend gets only the page link, which
 * approves nothing. Repeating the same request reads how the owner decided, and after an approval it saves the note.
 */
async function requestNoteApproval(
  owner: string, input: CoreMcpInputs['writeCoreMemory'], text: string, session: CoreSession, route: CoreApprovalRoute,
) {
  const { sessionId, idempotencyKey } = input;
  const result = await route.approvals.request(coreNoteOperation, {
    owner, frontend: route.frontend, frontendClient: route.frontendClient,
    binding: JSON.stringify([sessionId, idempotencyKey]), content: text,
    payload: { owner, sessionId, idempotencyKey, text, trimmed: text !== input.text },
    // A full session refuses new approvals only, so a repeated request still reads how its approval stands.
    admitNew: () => hasCoreNoteRoom(session) ? undefined : 'CORE_MEMORY_LIMIT_REACHED',
  });
  switch (result.kind) {
    case 'pending':
      return {
        ...failure('CORE_APPROVAL_REQUIRED'),
        approvalUrl: `${route.page}#${result.id}`,
        approvalExpiresAt: new Date(result.expiresAt).toISOString(),
      };
    case 'completed':
      return { ok: true as const, sessionId };
    case 'denied':
      return failure('CORE_APPROVAL_DECLINED');
    case 'failed':
    case 'refused':
      return failure(Object.hasOwn(errorMessages, result.code) ? result.code as CoreErrorCode : 'CORE_UNAVAILABLE');
    case 'conflict':
      return failure('CORE_IDEMPOTENCY_CONFLICT');
    case 'unavailable':
      return failure('CORE_APPROVAL_UNAVAILABLE');
  }
}

async function saveConfirmedNote(
  key: Buffer, owner: string, input: CoreMcpInputs['writeCoreMemory'], approvalRoute?: CoreApprovalRoute,
) {
  const { idempotencyKey, sessionId, confirmationToken } = input;
  const text = checkInputText(input.text, key);
  const session = await readCoreSession(key, owner, sessionId);
  if (!session) return failure('CORE_SESSION_NOT_FOUND');
  const prior = findCoreNote(session, idempotencyKey);
  if (prior) {
    return prior.text === text ? { ok: true as const, sessionId } : failure('CORE_IDEMPOTENCY_CONFLICT');
  }
  if (approvalRoute) return await requestNoteApproval(owner, input, text, session, approvalRoute);

  const confirmationPath = `${CORE_MCP_PATH}/writeCoreMemory`;
  const fingerprint = buildConfirmationRequestFingerprintHash({ sessionId, text, idempotencyKey });
  const binding = { actorKey: owner, principalId: owner, workspaceId: CORE_GPT_ID };
  if (!confirmationToken || !verifyConfirmationChallenge(confirmationToken, 'POST', confirmationPath, fingerprint, binding)) {
    const challenge = createConfirmationChallenge('POST', confirmationPath, CORE_GPT_ID, fingerprint, binding);
    return {
      ...failure('CORE_CONFIRMATION_REQUIRED'),
      confirmationToken: challenge.id,
      confirmationExpiresAt: new Date(challenge.expiresAt).toISOString(),
    };
  }
  return await appendCoreNote(key, owner, sessionId, idempotencyKey, text)
    ? { ok: true as const, sessionId } : failure('CORE_SESSION_NOT_FOUND');
}

/** Execute only the authorized, fixed Core tools admitted by the dedicated OAuth verifier. */
export async function executeCoreMcp(
  principal: ChatGptPrincipal, name: CoreMcpToolName, rawInput: unknown,
  { requestId, approval }: { requestId?: string; traceId?: string; approval?: CoreApprovalChannel } = {},
) {
  if (!isCoreMcpToolName(name) || !hasCorePermission(principal, coreMcpToolScope(name))) {
    return failure('CORE_PERMISSION_DENIED');
  }
  const frontend = corePrincipalFrontend(principal);
  if (!isCoreToolAvailableForFrontend(frontend, name, approval !== undefined)) return failure('CORE_PERMISSION_DENIED');
  if (!isCoreMcpInput(name, rawInput) || (frontend !== CHATGPT_FRONTEND && 'confirmationToken' in rawInput)) {
    return failure('CORE_INPUT_INVALID');
  }
  const input = separateFrontendKeys(frontend, rawInput);
  getRequestAbortSignal()?.throwIfAborted();
  const owner = corePrincipalActorKey(principal);
  const canReadSession = () => hasCorePermission(principal, CORE_MEMORY_READ_SCOPE);
  try {
    if (name === 'inspectCoreDiagnostics') {
      const args = input as CoreMcpInputs['inspectCoreDiagnostics'];
      return { ok: true as const, ...await inspectChatGptCoreDiagnostics(args.area) };
    }
    if (name === 'readCoreProductivity') {
      const args = input as CoreMcpInputs['readCoreProductivity'];
      const result = await inspectChatGptCoreProductivity(args.view, owner);
      return result ? { ok: true as const, ...result } : failure('CORE_PRODUCTIVITY_UNAVAILABLE');
    }

    const key = resolveCoreStorageKey();
    switch (name) {
      case 'coreAsk': {
        const args = input as CoreMcpInputs['coreAsk'];
        if (args.sessionId && (!canReadSession() || !hasCorePermission(principal, CORE_MEMORY_WRITE_SCOPE))) {
          return failure('CORE_PERMISSION_DENIED');
        }
        const prompt = checkInputText(args.prompt, key);
        if (args.sessionId && !await readCoreSession(key, owner, args.sessionId)) {
          return failure('CORE_SESSION_NOT_FOUND');
        }
        const jobId = await enqueueCoreQuery(key, owner, { ...args, prompt }, requestId);
        return await getCoreJobResult(key, owner, jobId, canReadSession, true);
      }
      case 'getCoreJobResult': {
        const { jobId } = input as CoreMcpInputs['getCoreJobResult'];
        return await getCoreJobResult(key, owner, jobId, canReadSession);
      }
      case 'startCoreSession': {
        const { idempotencyKey } = input as CoreMcpInputs['startCoreSession'];
        return { ok: true as const, sessionId: await startCoreSession(key, owner, idempotencyKey) };
      }
      case 'readCoreMemory': {
        const { sessionId } = input as CoreMcpInputs['readCoreMemory'];
        const session = await readCoreSession(key, owner, sessionId);
        return session
          ? { ok: true as const, sessionId, notes: session.notes.map(note => note.text) }
          : failure('CORE_SESSION_NOT_FOUND');
      }
      case 'writeCoreMemory':
        return await saveConfirmedNote(key, owner, input as CoreMcpInputs['writeCoreMemory'],
          frontend === CHATGPT_FRONTEND || approval === undefined ? undefined
            : { ...approval, frontend, frontendClient: principal.oauthClientId ?? '' });
    }
  } catch (error) {
    getRequestAbortSignal()?.throwIfAborted();
    if (error instanceof IdempotencyKeyConflictError) return failure('CORE_IDEMPOTENCY_CONFLICT');
    if (error instanceof Error && Object.hasOwn(errorMessages, error.message)) {
      return failure(error.message as CoreErrorCode);
    }
    return failure('CORE_UNAVAILABLE');
  }
}
