import { expect, it, jest } from '@jest/globals';

/**
 * The routes that share Core's approvals load when the application starts. Core storage, and the database behind it,
 * must load only to save an approved note, as it does for Core's tools.
 */
const loaded: string[] = [];
const appendCoreNote = jest.fn<
  (storageKey: string, owner: string, sessionId: string, idempotencyKey: string, text: string) => Promise<boolean>
>(async () => true);
jest.unstable_mockModule('@services/chatgptCoreSession.js', () => {
  loaded.push('session');
  return { appendCoreNote };
});
jest.unstable_mockModule('@services/chatgptCoreStorage.js', () => {
  loaded.push('storage');
  return { resolveCoreStorageKey: () => 'fixture-storage-key' };
});
jest.unstable_mockModule('@services/safety/runtimeState.js', () => ({ hasUnsafeBlockingConditions: () => false }));

it('loads Core storage only to save an approved note, so its routes add no database code to the application start', async () => {
  const { createChatGptCoreApprovalRouter } = await import('../src/routes/chatgptCoreApproval.js');
  await import('../src/routes/chatgptCoreMcp.js');
  createChatGptCoreApprovalRouter();
  expect(loaded).toEqual([]);

  const { coreNoteOperation } = await import('../src/chatgpt/coreApprovals.js');
  const note = {
    owner: 'fixture-owner', sessionId: 'fixture-session', idempotencyKey: 'claude/fixture-note', text: 'Exact note.', trimmed: false,
  };
  await expect(coreNoteOperation.execute(note)).resolves.toEqual({ status: 'completed' });
  expect([...loaded].sort()).toEqual(['session', 'storage']);
  expect(appendCoreNote).toHaveBeenCalledWith(
    'fixture-storage-key', 'fixture-owner', 'fixture-session', 'claude/fixture-note', 'Exact note.',
  );
});
