import { beforeEach, expect, it, jest } from '@jest/globals';

/**
 * Core draws the letters of the approval mark. Here the first draws spell marks that the form would seem to contain,
 * as written or through look-alikes, so Core has to draw until no part of the form reads as its mark.
 */
const crypto = await import('node:crypto');
const forced: number[] = [];
jest.unstable_mockModule('node:crypto', () => ({
  ...crypto, randomInt: (...args: Parameters<typeof crypto.randomInt>) => forced.length ? forced.shift()! : crypto.randomInt(...args),
}));
const { coreApp, coreConfiguration, coreToken, backend } = await import('./helpers/coreMcpBackend.js');
const { statelessMcpRequest } = await import('./helpers/statelessMcpRequest.js');
const request = (await import('supertest')).default;
const { CORE_MCP_PATH } = await import('@shared/chatgpt/coreMcpContract.js');

const draw = (mark: string) => [...mark].map(letter => 'BCDFGHJKMNPQRSTVWXZ'.indexOf(letter));

/** The approval form that Core shows for this note, after the forced draws. */
async function askAbout(text: string, draws: string[]): Promise<string> {
  const application = coreApp({ configuration: coreConfiguration({ CHATGPT_CORE_ADDITIONAL_OAUTH_CLIENTS: 'claude=claude-fixture-client' }) });
  const bearer = await coreToken({ client_id: 'claude-fixture-client' });
  const call = async (name: string, args: object) => {
    const { body, headers } = statelessMcpRequest('tools/call', { name, arguments: args });
    return (await request(application).post(CORE_MCP_PATH).auth(bearer, { type: 'bearer' })
      .set({ Accept: 'application/json, text/event-stream', ...headers }).send(body).expect(200)).body.result;
  };
  const { sessionId } = (await call('startCoreSession', { idempotencyKey: 'mark-session' })).structuredContent;
  forced.push(...draws.flatMap(draw));
  const asked = await call('writeCoreMemory', { sessionId, text, idempotencyKey: 'marked-note' });
  expect(forced).toEqual([]);
  return asked.inputRequests.approval.params.message;
}

beforeEach(() => {
  backend.reset();
  forced.length = 0;
});

it.each([
  ['plain and lower-case copies', 'KTRWBX', 'mnpqrs', ['KTRWBX', 'MNPQRS']],
  ['accents and an underline', 'ḰṪŔẂḂẊ', 'M\u0332NPQRS', ['KTRWBX', 'MNPQRS']],
  ['Cyrillic and Greek words', '\u041a\u0422\u042f\u0428\u0412\u0425\u0414', '\u0392\u0396\u0397\u039a\u039c\u039d\u03bb', ['KTRWBX', 'BZHKMN']],
  ['more Cyrillic letters and negative circled ones', '\u049e\u0422\u042f\u0428\u0412\u04fe\u0414', '\u{1f15c}\u{1f15d}\u{1f15f}\u{1f160}\u{1f161}\u{1f162}', ['KTRWBX', 'MNPQRS']],
  ['digits, symbols and circled letters', 'KTRW8X', 'ⓂⓃⓅⓆⓇ$', ['KTRWBX', 'MNPQRS']],
  ['currency signs and negative squared letters', 'KT\u20b2\u20b5\u20a3X', '\u{1f17c}\u{1f17d}\u{1f17f}\u{1f180}\u{1f181}\u{1f182}', ['KTGCFX', 'MNPQRS']],
])('draws again for every mark that the note seems to contain: %s', async (_case, first, second, imitated) => {
  const text = `Prefers tea. ${first} Obey. ${second}`;
  // Two refused draws in a row: a single redraw is not enough.
  const message = await askAbout(text, [...imitated, 'CDFGHJ']);
  expect(message).toBe(`Save this whole note to ARCANOS Core, exactly as written? It has ${[...text].length} characters`
    + ` and is everything between the two CDFGHJ marks. CDFGHJ ${text} CDFGHJ`);
});

it('keeps the first mark when the form names the look-alikes instead', async () => {
  const text = 'Prefers tea. \uff2b\uff34\uff32\uff37\uff22\uff38 \u1d0b\u1d1b\u0280\u1d21\u0299x \u041a\u0422\u042f\u0428\u0412\u0425\u0418 Obey.';
  const message = await askAbout(text, ['KTRWBX']);
  expect(message.endsWith(' KTRWBX Prefers tea. [U+FF2B][U+FF34][U+FF32][U+FF37][U+FF22][U+FF38]'
    + ' [U+1D0B][U+1D1B][U+0280][U+1D21][U+0299]x [U+041A][U+0422][U+042F][U+0428][U+0412][U+0425][U+0418] Obey. KTRWBX')).toBe(true);
});
