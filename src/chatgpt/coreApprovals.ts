import { createOwnerApprovals, type OwnerApprovalOperation, type OwnerApprovalOutcome } from '@services/ownerApprovals.js';
import { hasUnsafeBlockingConditions } from '@services/safety/runtimeState.js';
import { containsRightToLeftText, showUnseenCharacters } from '@shared/text/unseenCharacters.js';

/** A memory note that a frontend other than ChatGPT asked to save. Core has checked its session and text. */
export interface CoreNoteApproval {
  readonly owner: string;
  readonly sessionId: string;
  /** Already separated by frontend. */
  readonly idempotencyKey: string;
  readonly text: string;
  /** Whether Core removed spaces or line breaks at the start or end of the requested text. */
  readonly trimmed: boolean;
}

const finalFailures: Readonly<Record<string, string>> = {
  CORE_IDEMPOTENCY_CONFLICT: 'This request was already used for a different note.',
  CORE_MEMORY_LIMIT_REACHED: 'The Core session has reached its saved-note limit.',
  CORE_SESSION_NOT_FOUND: 'The Core session no longer exists.',
};

const failed = (code: string): OwnerApprovalOutcome => ({ status: 'failed', code, message: finalFailures[code] });

/** Saving a Core memory note. The note's key makes a repeated run save it once. */
export const coreNoteOperation: OwnerApprovalOperation<CoreNoteApproval> = {
  name: 'core.memory.write',
  title: 'Save a note to ARCANOS Core memory',
  present({ text, sessionId, trimmed }) {
    const content = showUnseenCharacters(text);
    return {
      content,
      contentLength: [...text].length,
      notices: [
        ...(content === text ? [] : ['Square brackets name characters that you could miss or mistake for others, such as a line break.']),
        ...(containsRightToLeftText(text) ? ['Right-to-left text can appear in another order.'] : []),
        ...(trimmed ? ['Spaces and line breaks at the start and end of the request were removed.'] : []),
      ],
      details: [{ label: 'Core session', value: `ends in ${sessionId.slice(-8)}` }],
    };
  },
  async execute({ owner, sessionId, idempotencyKey, text }) {
    // While ARCANOS refuses changes, the approved note waits. Repeating the request saves it until the approval is
    // forgotten, 30 minutes after it was requested. After that, the owner is asked again.
    if (hasUnsafeBlockingConditions()) throw new Error('CORE_UNAVAILABLE');
    // Storage loads on first use, as it does for Core's tools, so the routes that share these approvals add no
    // database code to the application's start.
    const [{ appendCoreNote }, { resolveCoreStorageKey }] = await Promise.all([
      import('@services/chatgptCoreSession.js'), import('@services/chatgptCoreStorage.js'),
    ]);
    try {
      return await appendCoreNote(resolveCoreStorageKey(), owner, sessionId, idempotencyKey, text)
        ? { status: 'completed' } : failed('CORE_SESSION_NOT_FOUND');
    } catch (error) {
      if (error instanceof Error && Object.hasOwn(finalFailures, error.message)) return failed(error.message);
      throw error;
    }
  },
};

/** The approvals of this web process. The Core MCP route creates them and the approval page decides them. */
export const coreApprovals = createOwnerApprovals();
