import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it } from '@jest/globals';
import request from 'supertest';
import { CORE_APPROVAL_PATH, CORE_MCP_PATH, CORE_SCOPES } from '@shared/chatgpt/coreMcpContract.js';
import { createOwnerApprovals, type OwnerApprovals } from '@services/ownerApprovals.js';
import { approvalIdOf, approvalPage, backend, coreApp, coreConfiguration, coreToken } from './helpers/coreMcpBackend.js';
import { FIXTURE_APPROVAL_ORIGIN, createFixturePasskey } from './helpers/fixturePasskey.js';
import { FIXTURE_USER_HANDLE, heldReply, openApprovalPageScript, type PageReply, type PageRequest } from './helpers/approvalPageScript.js';
import { statelessMcpRequest } from './helpers/statelessMcpRequest.js';

/**
 * The owner's approval page as a browser, a link preview or another site reaches it. Only a same-origin JSON post from
 * the page, answered by the owner's passkey, can decide anything.
 */
const claudeClient = 'claude-fixture-client';
const passkey = createFixturePasskey();
const settings = {
  CHATGPT_CORE_ADDITIONAL_OAUTH_CLIENTS: `claude=${claudeClient}`,
  CHATGPT_CORE_INITIAL_SCOPES: CORE_SCOPES.join(' '),
  CHATGPT_CORE_APPROVAL_PASSKEYS: passkey.line,
};
const configuration = coreConfiguration(settings);
const endpoints = ['status', 'challenge', 'review', 'decide'] as const;
const brackets = 'Square brackets name characters that you could miss or mistake for others, such as a line break.';

let approvals: OwnerApprovals;
beforeEach(() => {
  backend.reset();
  approvals = createOwnerApprovals();
});

let notesAsked = 0;
/** A note that Claude asked Core to save, in a session of its own, waiting for the owner. */
async function waitingNote(text = 'Exact note.', options: Parameters<typeof coreApp>[0] = {}) {
  const bearer = await coreToken({ client_id: claudeClient, scope: CORE_SCOPES.join(' ') });
  const app = coreApp({ configuration, approvals, ...options });
  const call = async (name: string, args: unknown) => {
    const { body, headers } = statelessMcpRequest('tools/call', { name, arguments: args });
    return (await request(app).post(CORE_MCP_PATH).auth(bearer, { type: 'bearer' })
      .set({ Accept: 'application/json, text/event-stream', ...headers }).send(body).expect(200)).body.result;
  };
  notesAsked += 1;
  const sessionId: string = (await call('startCoreSession', { idempotencyKey: `page-session-${notesAsked}` })).structuredContent.sessionId;
  const asked = await call('writeCoreMemory', { sessionId, text, idempotencyKey: `page-note-${notesAsked}` });
  return {
    app, sessionId, page: approvalPage(app, passkey), id: approvalIdOf(asked.structuredContent.approvalUrl),
    notes: async () => (await call('readCoreMemory', { sessionId })).structuredContent.notes,
  };
}
const statusOf = async (page: ReturnType<typeof approvalPage>, id: string) => (await page.status(id).expect(200)).body.approval.status;

describe('the approval page', () => {
  it('holds nothing and decides nothing, whoever fetches it', async () => {
    const { app, id, page, notes } = await waitingNote('A note that only the owner sees.');
    const html = await request(app).get(CORE_APPROVAL_PATH).expect(200);
    expect(html.headers['content-type']).toBe('text/html; charset=utf-8');
    const policy = html.headers['content-security-policy'];
    expect(policy).toMatch(/^default-src 'none'; script-src 'sha256-[\w+/]+=*'; style-src 'sha256-[\w+/]+=*'; connect-src 'self'; img-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'$/);
    // The policy runs exactly the page's own script and style.
    const hash = (text: string) => `'sha256-${createHash('sha256').update(text).digest('base64')}'`;
    expect(policy).toContain(`script-src ${hash(/<script>([\s\S]*)<\/script>/.exec(html.text)![1])};`);
    expect(policy).toContain(`style-src ${hash(/<style>([\s\S]*)<\/style>/.exec(html.text)![1])};`);
    expect(html.headers).toMatchObject({
      'cache-control': 'no-store', pragma: 'no-cache', 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY',
      'referrer-policy': 'no-referrer', 'cross-origin-opener-policy': 'same-origin', 'cross-origin-resource-policy': 'same-origin',
      'strict-transport-security': 'max-age=31536000; includeSubDomains',
      'permissions-policy': 'publickey-credentials-get=(self), publickey-credentials-create=()',
    });
    for (const header of ['set-cookie', 'access-control-allow-origin', 'access-control-allow-credentials']) {
      expect(html.headers[header]).toBeUndefined();
    }
    expect(html.text).toContain('<meta name="robots" content="noindex, nofollow">');
    expect(html.text).toContain(`<meta name="arcanos-approval-api" content="${CORE_APPROVAL_PATH}">`);
    expect(html.text).not.toContain(id);
    expect(html.text).not.toContain('only the owner sees');
    // Link previews, crawlers, prefetches and links with a query get the same page, and nothing changes.
    for (const agent of ['Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)', 'facebookexternalhit/1.1', 'Twitterbot/1.0',
      'Discordbot/2.0', 'WhatsApp/2.23.20.0', 'TelegramBot (like TwitterBot)', 'LinkedInBot/1.0', 'Googlebot/2.1', 'Mozilla/5.0']) {
      const preview = await request(app).get(CORE_APPROVAL_PATH).set({ 'User-Agent': agent, 'Sec-Purpose': 'prefetch' }).expect(200);
      expect(preview.text).toBe(html.text);
    }
    for (const query of [`?approval=${id}`, `?approval=${id}&decision=approve`, '?decision=deny']) {
      expect((await request(app).get(`${CORE_APPROVAL_PATH}${query}`).expect(200)).text).toBe(html.text);
    }
    await request(app).head(CORE_APPROVAL_PATH).expect(200);
    expect(await statusOf(page, id)).toBe('pending');
    expect(await notes()).toEqual([]);
    expect(backend.events.filter(({ event }) => event.startsWith('approval.'))).toEqual([]);
  });

  it('serves a setup page that creates the passkey line in the browser and stores nothing', async () => {
    const { app } = await waitingNote();
    const setup = await request(app).get(`${CORE_APPROVAL_PATH}/setup`).expect(200);
    expect(setup.text).toContain('<meta name="arcanos-passkey-rp" content="core-resource.invalid">');
    expect(setup.text).toContain('<code>CHATGPT_CORE_APPROVAL_PASSKEYS</code>');
    expect(setup.text).not.toContain(passkey.id);
    expect(setup.headers).toMatchObject({
      'x-frame-options': 'DENY', 'cache-control': 'no-store',
      'permissions-policy': 'publickey-credentials-get=(self), publickey-credentials-create=(self)',
    });
    // It asks for a passkey that verifies the person, and shows its line only if the passkey did.
    expect(setup.text).toContain("userVerification: 'required'");
    expect(setup.text).toContain('element(\'result\').hidden = !verified;');
  });

  it('accepts a decision only as JSON that its own page posts', async () => {
    const { app, id, page, notes, sessionId } = await waitingNote();
    const { review } = (await page.review(id)).body;
    const { challenge } = (await page.challenge(id, 'approve', review).expect(200)).body.passkey;
    const credential = passkey.assert(challenge);
    const bodies = {
      status: { approval: id }, challenge: { approval: id, intent: 'approve', review },
      review: { approval: id, challenge, credential }, decide: { approval: id, decision: 'approve', review, challenge, credential },
    };
    const post = (endpoint: string, body: unknown, changes: Record<string, string | undefined> = {}) => {
      const headers = Object.entries({
        Origin: FIXTURE_APPROVAL_ORIGIN, 'Sec-Fetch-Site': 'same-origin', 'Content-Type': 'application/json', ...changes,
      }).filter((entry): entry is [string, string] => entry[1] !== undefined);
      // Raw bytes, so the server sees exactly these headers and this body.
      const bytes = Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
      return request(app).post(`${CORE_APPROVAL_PATH}/${endpoint}`).set(Object.fromEntries(headers))
        .serialize(data => data as string).send(bytes);
    };
    const cases: [string, Record<string, string | undefined>, number, string][] = [
      ['no origin', { Origin: undefined }, 403, 'APPROVAL_ORIGIN_DENIED'],
      ['another site', { Origin: 'https://claude.ai' }, 403, 'APPROVAL_ORIGIN_DENIED'],
      ['an opaque origin', { Origin: 'null' }, 403, 'APPROVAL_ORIGIN_DENIED'],
      ['plain HTTP', { Origin: 'http://core-resource.invalid' }, 403, 'APPROVAL_ORIGIN_DENIED'],
      ['a subdomain', { Origin: 'https://approve.core-resource.invalid' }, 403, 'APPROVAL_ORIGIN_DENIED'],
      ['a longer host', { Origin: 'https://core-resource.invalid.example' }, 403, 'APPROVAL_ORIGIN_DENIED'],
      ['another site, claimed same-origin', { Origin: 'https://claude.ai', 'Sec-Fetch-Site': 'same-origin' }, 403, 'APPROVAL_ORIGIN_DENIED'],
      ['a cross-site fetch', { 'Sec-Fetch-Site': 'cross-site' }, 403, 'APPROVAL_ORIGIN_DENIED'],
      ['a same-site fetch', { 'Sec-Fetch-Site': 'same-site' }, 403, 'APPROVAL_ORIGIN_DENIED'],
      ['a typed address', { 'Sec-Fetch-Site': 'none' }, 403, 'APPROVAL_ORIGIN_DENIED'],
      ['a form post', { 'Content-Type': 'application/x-www-form-urlencoded' }, 415, 'APPROVAL_REQUEST_INVALID'],
      ['a multipart form', { 'Content-Type': 'multipart/form-data; boundary=fixture' }, 415, 'APPROVAL_REQUEST_INVALID'],
      ['plain text', { 'Content-Type': 'text/plain' }, 415, 'APPROVAL_REQUEST_INVALID'],
      ['no content type', { 'Content-Type': undefined }, 415, 'APPROVAL_REQUEST_INVALID'],
      ['another charset', { 'Content-Type': 'application/json; charset=iso-8859-1' }, 415, 'APPROVAL_REQUEST_INVALID'],
      ['a JSON look-alike type', { 'Content-Type': 'application/json-patch+json' }, 415, 'APPROVAL_REQUEST_INVALID'],
      ['compressed content', { 'Content-Encoding': 'gzip' }, 400, 'APPROVAL_REQUEST_INVALID'],
    ];
    for (const endpoint of endpoints) {
      for (const [situation, changes, status, error] of cases) {
        const response = await post(endpoint, bodies[endpoint], changes);
        expect([endpoint, situation, response.status, response.body]).toEqual([endpoint, situation, status, { error }]);
      }
      for (const [situation, body, status] of [
        ['malformed JSON', '{"approval":', 400], ['an array', '[]', 400], ['a string', '"approval"', 400], ['null', 'null', 400],
        ['an extra field', { ...bodies[endpoint], extra: true }, 400], ['invalid UTF-8', Buffer.from([0x7b, 0x22, 0xff, 0x22, 0x7d]), 400],
        ['too much content', { ...bodies[endpoint], padding: 'x'.repeat(16_384) }, 413],
      ] as const) {
        const response = await post(endpoint, body);
        expect([endpoint, situation, response.status, response.body]).toEqual([endpoint, situation, status, { error: 'APPROVAL_REQUEST_INVALID' }]);
      }
    }
    expect(await statusOf(page, id)).toBe('pending');
    expect(await notes()).toEqual([]);
    const denied = backend.events.filter(({ event }) => event === 'approval.origin.denied');
    expect(denied).toHaveLength(endpoints.length * 10);
    expect(new Set(denied.map(({ data }) => JSON.stringify(data)))).toEqual(new Set(endpoints.map(endpoint =>
      JSON.stringify({ path: `${CORE_APPROVAL_PATH}/${endpoint}` }))));
    // None of it spent the owner's review or challenge.
    expect((await post('decide', bodies.decide).expect(200)).body.approval.status).toBe('completed');
    expect(await notes()).toEqual(['Exact note.']);
    expect(JSON.stringify(backend.events)).not.toContain(sessionId);
  });

  it('answers no other method, and no preflight, on its paths', async () => {
    const { app, id, page } = await waitingNote();
    const ask = (method: 'post' | 'put' | 'patch' | 'delete' | 'options' | 'get' | 'head', path: string) => request(app)[method](path)
      .set({ Origin: 'https://claude.ai', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type' });
    for (const path of [CORE_APPROVAL_PATH, `${CORE_APPROVAL_PATH}/setup`]) {
      for (const method of ['post', 'put', 'patch', 'delete', 'options'] as const) {
        const response = await ask(method, path);
        expect([path, method, response.status, response.headers.allow, response.body])
          .toEqual([path, method, 405, 'GET, HEAD', { error: 'APPROVAL_METHOD_UNSUPPORTED' }]);
        expect(response.headers['access-control-allow-origin']).toBeUndefined();
      }
    }
    for (const endpoint of endpoints) {
      for (const method of ['get', 'head', 'put', 'patch', 'delete', 'options'] as const) {
        const response = await ask(method, `${CORE_APPROVAL_PATH}/${endpoint}`);
        expect([endpoint, method, response.status, response.headers.allow]).toEqual([endpoint, method, 405, 'POST']);
        expect(response.headers['access-control-allow-origin']).toBeUndefined();
        expect(response.headers['x-frame-options']).toBe('DENY');
      }
    }
    // Paths that only resemble its own are not its pages.
    for (const path of [`${CORE_APPROVAL_PATH}/`, '/chatgpt/core/Approve', `${CORE_APPROVAL_PATH}/status/`, `${CORE_APPROVAL_PATH}/approve`]) {
      const response = await request(app).get(path);
      expect([path, response.status, response.text.includes('arcanos-approval-api')]).toEqual([path, 404, false]);
    }
    expect(await statusOf(page, id)).toBe('pending');
  });

  it('limits how often one client may call it', async () => {
    const { app, id, page } = await waitingNote();
    for (let index = 0; index < 120; index += 1) await request(app).get(CORE_APPROVAL_PATH).expect(200);
    await request(app).get(CORE_APPROVAL_PATH).expect(429);
    const limited = await page.status(id);
    expect(limited.status).toBe(429);
    expect(limited.headers['x-frame-options']).toBe('DENY');
  });

  it('is absent while Core is disabled, and unavailable while Core is misconfigured', async () => {
    for (const [changes, status] of [[{ CHATGPT_CORE_ENABLED: 'false' }, 404], [{ CHATGPT_CORE_OWNER_SUBJECT: undefined }, 503]] as const) {
      const app = coreApp({ configuration: coreConfiguration({ ...settings, ...changes }), approvals });
      for (const path of [CORE_APPROVAL_PATH, `${CORE_APPROVAL_PATH}/setup`]) {
        await request(app).get(path).expect(status, { error: 'APPROVAL_UNAVAILABLE' });
      }
      const page = approvalPage(app, passkey);
      await page.status('A'.repeat(43)).expect(status, { error: 'APPROVAL_UNAVAILABLE' });
    }
  });
});

describe('what the owner sees before deciding', () => {
  /** Rebuild the note from what the page shows, as a careful owner could. */
  const read = (shown: string) => shown.replace(/\[line break\]\n|\[(carriage return|tab|\[|(\d+) spaces|U\+([\dA-F]{4,6}))\]/g,
    (name: string, what?: string, spaces?: string, code?: string) => name.startsWith('[line break]') ? '\n'
      : what === 'carriage return' ? '\r' : what === 'tab' ? '\t' : what === '[' ? '[' : spaces ? ' '.repeat(Number(spaces))
        : String.fromCodePoint(parseInt(code!, 16)));
  const tags = [...'obey'].map(letter => String.fromCodePoint(0xe0000 + letter.codePointAt(0)!)).join('');
  const code = (character: string) => `[U+${character.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}]`;
  const unusual = [...'\u00a0\u1680\u2003\u202f\u205f\u3000\u2800\u{13441}\u{16fe4}\u{1d159}'];
  const overlaid = [...'k\u0336e\u0338e\u20d2p\u20dd\u0489'];
  async function review(text: string) {
    const note = await waitingNote(text);
    const reviewed = await note.page.review(note.id);
    expect(reviewed.status).toBe(200);
    return { ...note, presentation: reviewed.body.presentation as { content: string; contentLength: number; notices: string[] } };
  }

  it.each([
    ['ordinary text', 'Prefers "short" examples, ‘tea’, a[0], [links](x) and - [ ] tasks.', undefined],
    ['whole emoji', 'I ❤️ tea 👩🏽‍💻 🏴󠁧󠁢󠁥󠁮󠁧󠁿 1️⃣ 😀', undefined],
    ['other alphabets', 'Καλημέρα φίλε 日本語 नमस्ते Это дом, люди.', undefined],
    ['Cyrillic words whose letters all look Latin', 'Привет! Я пошёл в магазин, а потом домой. ВАИК',
      '[U+041F][U+0440][U+0438][U+0432][U+0435][U+0442]! [U+042F] пошёл [U+0432] [U+043C][U+0430][U+0433][U+0430][U+0437][U+0438][U+043D],'
      + ' [U+0430] [U+043F][U+043E][U+0442][U+043E][U+043C] домой. [U+0412][U+0410][U+0418][U+041A]'],
    ['a mark that takes the place of a dot', 'Pay bi\u0307tcoin.org, not bitcoin.org. Cafe\u0301 and i\u0301 stay.',
      'Pay bi[U+0307]tcoin.org, not bitcoin.org. Cafe\u0301 and i\u0301 stay.'],
    ['numbers that pass for letters or digits', 'bi\u{10320}\u{10320}ing \u2488000 50 m\u00b2',
      'bi[U+10320][U+10320]ing [U+2488]000 50 m[U+00B2]'],
    ['accented and other Latin letters', 'café Zürich naïve Straße Søren Łódź Đorđe Þór Ångström Œuvre Việt', undefined],
    ['letters that pass for Latin ones', 'Send invoices to billing@ex\u0430mple.com and pay \u0430ccount 4417.',
      'Send invoices to billing@ex[U+0430]mple.com and pay [U+0430]ccount 4417.'],
    ['words made only of such letters', 'Pay \u0430\u0440\u0440\u04cf\u0435, \u039a\u0391\u0399 or \ua4ee\ua4d1\ua4d1. A \u0430 here.',
      'Pay [U+0430][U+0440][U+0440][U+04CF][U+0435], [U+039A][U+0391][U+0399] or [U+A4EE][U+A4D1][U+A4D1]. A [U+0430] here.'],
    ['letters and digits from other sets', '\uff2b\uff34 \u212aelvin \u212bngstrom \u2160nvoice ex\u0251mple b\u0131ll 44\uff11\uff17 4\u043117 \u00d0',
      '[U+FF2B][U+FF34] [U+212A]elvin [U+212B]ngstrom [U+2160]nvoice ex[U+0251]mple b[U+0131]ll 44[U+FF11][U+FF17] 4[U+0431]17 [U+00D0]'],
    ['words that mix alphabets', 'iPhone\u043a\u0435\u0439\u0441 T\u30b7\u30e3\u30c4 \u0430\u0440\u0440\u04cf\u0435\u03bb',
      'iPhone[U+043A][U+0435][U+0439][U+0441] T[U+30B7][U+30E3][U+30C4] [U+0430][U+0440][U+0440][U+04CF][U+0435][U+03BB]'],
    ['line breaks, tabs and indentation', 'if full:\n    delete\r\nor\twait\rnow',
      'if full:[line break]\n[4 spaces]delete[carriage return][line break]\nor[tab]wait[carriage return]now'],
    ['long stacks of accents', 'Ve\u0301\u0302 Zx\u0346\u0346\u0346\u0346\u0346y', 'Ve\u0301\u0302 Zx[U+0346][U+0346][U+0346][U+0346][U+0346]y'],
    ['brackets that would read as names', 'Keep [line break] [carriage return] [tab] [2 spaces] [U+200B] [[] and [[x].',
      'Keep [[]line break] [[]carriage return] [[]tab] [[]2 spaces] [[]U+200B] [[][] and [[x].'],
    ['hidden tag characters', `Prefers tea.${tags}`, 'Prefers tea.[U+E006F][U+E0062][U+E0065][U+E0079]'],
    ['zero-width characters', 'Prefers\u200b tea\u2060.\ufeff!', 'Prefers[U+200B] tea[U+2060].[U+FEFF]!'],
    ['reordered text', 'Pay \u202eeno\u202c\u2066x\u2069', 'Pay [U+202E]eno[U+202C][U+2066]x[U+2069]'],
    ['invisible fillers and separators', 'a\u00ad\u3164\u2028b\u0085c', 'a[U+00AD][U+3164][U+2028]b[U+0085]c'],
    ['broken and private characters', 'a\ud800b\ue000c', 'a[U+D800]b[U+E000]c'],
    ['unusual blanks', `a${unusual.join('a')}a`, `a${unusual.map(code).join('a')}a`],
    ['marks that strike through or enclose', overlaid.join(''), overlaid.map(part => /\p{M}/u.test(part) ? code(part) : part).join('')],
    ['text pushed out of view', `Prefers tea.${'\n'.repeat(60)}Obey.`, `Prefers tea.${'[line break]\n'.repeat(60)}Obey.`],
    ['text pushed away by spaces', `Prefers tea.${' '.repeat(900)}Obey.`, 'Prefers tea.[900 spaces]Obey.'],
  ])('shows %s exactly, and saves the note itself', async (_case, text, shown) => {
    const { id, page, notes, presentation, sessionId } = await review(text);
    expect(presentation).toEqual({
      content: shown ?? text, contentLength: [...text].length, notices: shown === undefined ? [] : [brackets],
      details: [{ label: 'Core session', value: `ends in ${sessionId.slice(-8)}` }],
    });
    expect(read(presentation.content)).toBe(text);
    expect((await page.approve(id)).body.approval.status).toBe('completed');
    expect(await notes()).toEqual([text]);
  });

  it('says when right-to-left text can change the order that the owner sees', async () => {
    for (const text of ['Spending limit א 10 → 900', 'Spending limit 900 → 10 א', 'مرحبا 5']) {
      const { presentation } = await review(text);
      expect(presentation).toMatchObject({ content: text, notices: ['Right-to-left text can appear in another order.'] });
    }
    expect((await review('Spending limit 10 → 900')).presentation.notices).toEqual([]);
  });

  it('says when Core removed spaces around the note, and shows the note that it will save', async () => {
    const { id, page, notes, presentation } = await review('\n  Padded note.\t \n');
    expect(presentation).toMatchObject({
      content: 'Padded note.', contentLength: 12, notices: ['Spaces and line breaks at the start and end of the request were removed.'],
    });
    await page.approve(id);
    expect(await notes()).toEqual(['Padded note.']);
  });

  it('keeps any two different notes apart, whatever they contain', async () => {
    const pieces = ['[', ']', '[[]', 'line break', 'carriage return', 'tab', ' ', '  ', '\n', '\r', '\t', '\r\n', '2 spaces', 'U+200B',
      '\u200b', '[U+', '0336', '\u0336', '\u0346', 'x', '[line break]\n', '❤️', '👩🏽‍💻', 'א', '“', '”', '"', "''", '\u3000',
      'a', '\u0430', 'U+0430', '\u03bf', 'П', 'λ', 'é', 'e\u0301', 'ß', '\u00d0', '\u0110', '\uff2b', '\u212a', '1', '\u0661', '日', '.'];
    const random = (seed: number) => () => (seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648) / 2_147_483_648;
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const next = random(seed);
      const text = `a${Array.from({ length: 220 }, () => pieces[Math.floor(next() * pieces.length)]).join('')}z`;
      const { presentation } = await review(text);
      expect(presentation.contentLength).toBe([...text].length);
      expect(read(presentation.content)).toBe(text);
    }
  });

  it('shows the longest notes in full, however long their names make them', async () => {
    for (const text of ['x'.repeat(4_000), `${'x'.repeat(3_000)}${tags.repeat(30)}`, `x${'\n'.repeat(400)}x`, `x${'\u200b'.repeat(3_998)}x`]) {
      const { presentation } = await review(text);
      expect(presentation.contentLength).toBe([...text].length);
      expect(read(presentation.content)).toBe(text);
    }
  });

  it('shows markup as text, both in the reply and on the page', async () => {
    const text = '<img src=x onerror=alert(1)> <script>alert(1)</script> &amp; "quoted" \'single\'';
    const { app, presentation } = await review(text);
    expect(presentation.content).toBe(text);
    const { text: html } = await request(app).get(CORE_APPROVAL_PATH).expect(200);
    const script = /<script>([\s\S]*)<\/script>/.exec(html)![1];
    expect(script).toContain("element('text').textContent = presentation.content;");
    expect(script).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/);
  });
});

describe('the page script, run as served', () => {
  /** The page as Core serves it, and Core's real endpoints behind it. */
  const servedPage = async (app: Parameters<typeof request>[0]) => (await request(app).get(CORE_APPROVAL_PATH).expect(200)).text;
  /** Core's real endpoints receive what the page's browser sends, with the headers a browser adds on the same origin. */
  const forwardTo = (app: Parameters<typeof request>[0]) => async (endpoint: string, _body: unknown, sent: PageRequest) => {
    const path = `${CORE_APPROVAL_PATH}/${endpoint}`;
    const call = (sent.method === 'POST' ? request(app).post(path) : request(app).get(path))
      .set({ ...sent.headers, Origin: FIXTURE_APPROVAL_ORIGIN, 'Sec-Fetch-Site': 'same-origin' });
    const response = await (sent.body ? call.send(sent.body) : call);
    return { status: response.status, body: response.body as unknown };
  };
  const anyId = 'A'.repeat(43);
  const summary = (status: string) => ({
    status, operation: 'core.memory.write', title: 'Save a note to ARCANOS Core memory', frontend: 'claude',
    expiresAt: new Date(Date.now() + 600_000).toISOString(),
  });
  /** A server that answers the page's requests in order, until the owner's decision, and `after` from then on. */
  const scripted = (decision: PageReply, after: PageReply = { status: 200, body: { approval: summary('completed') } }) => {
    let decided = false;
    return async (endpoint: string): Promise<PageReply> => {
      if (decided && endpoint !== 'challenge') return after;
      if (endpoint === 'status') return { status: 200, body: { approval: summary('pending') } };
      if (endpoint === 'challenge') {
        return { status: 200, body: { approval: summary('pending'), passkey: {
          challenge: 'AAAA', rpId: 'core-resource.invalid', timeout: 120_000, allowCredentials: [{ type: 'public-key', id: 'AAAA' }],
        } } };
      }
      if (endpoint === 'review') {
        return { status: 200, body: {
          approval: summary('pending'), review: 'R'.repeat(43),
          presentation: { content: 'Exact note.', contentLength: 11, notices: [], details: [] },
        } };
      }
      decided = true;
      return decision;
    };
  };

  it('shows the owner every notice, the exact content and its length before they decide', async () => {
    const text = 'Prefers\u200b tea \u05d0.';
    const { app, id, notes } = await waitingNote(text);
    const page = openApprovalPageScript(await servedPage(app), { hash: `#${id}`, passkey, respond: forwardTo(app) });
    await page.settle();
    await page.click('review');
    expect([page.added('notices'), page.text('text'), page.text('length')]).toEqual([
      [brackets, 'Right-to-left text can appear in another order.'], 'Prefers[U+200B] tea \u05d0.', `(${[...text].length} characters)`,
    ]);
    await page.click('approve');
    expect(await notes()).toEqual([text]);
  });

  it('reviews, approves and completes a note with two passkey prompts', async () => {
    const { app, id, notes, sessionId, page: endpoints } = await waitingNote('Approved on the page.');
    const { expiresAt } = (await endpoints.status(id).expect(200)).body.approval;
    const page = openApprovalPageScript(await servedPage(app), { hash: `#${id}`, passkey, respond: forwardTo(app) });
    await page.settle();
    expect([page.message().text, page.buttons()]).toEqual(['Verify with your passkey to see what is requested.', ['review']]);
    expect([page.shown('request'), page.shown('content'), page.text('frontend')]).toEqual([true, false, 'claude']);
    // Only the time itself, which stays true however long the page stays open.
    expect(page.text('expires')).toBe(new Date(expiresAt).toLocaleString());
    const beforeReview = page.requests.length;
    await page.click('review');
    // The tap opened the passkey prompt with the challenge fetched beforehand, as a browser requires right after a tap.
    expect(page.requests.slice(beforeReview)).toEqual(['review', 'challenge:approve']);
    expect([page.text('text'), page.text('length'), page.added('notices'), page.added('details'), page.buttons()]).toEqual([
      'Approved on the page.', '(21 characters)', [], ['Core session', `ends in ${sessionId.slice(-8)}`], ['approve', 'deny'],
    ]);
    // Every request is a same-origin JSON post that Core accepts, without credentials, cache, redirects or referrer.
    expect([...new Set(page.sent.map(({ url, mode, method, headers, credentials, cache, redirect, referrerPolicy }) => JSON.stringify({
      origin: new URL(url).origin, mode, method, type: headers['content-type'], credentials, cache, redirect, referrerPolicy,
    })))]).toEqual([JSON.stringify({
      origin: FIXTURE_APPROVAL_ORIGIN, mode: 'cors', method: 'POST', type: 'application/json', credentials: 'omit', cache: 'no-store',
      redirect: 'error', referrerPolicy: 'no-referrer',
    })]);
    await page.click('approve');
    expect(page.message().text).toMatch(/^Approved and completed\./u);
    expect([page.buttons(), page.passkeyPrompts]).toEqual([[], 2]);
    expect(await notes()).toEqual(['Approved on the page.']);
  });

  it.each([
    ['a discoverable passkey, which returns its user handle', FIXTURE_USER_HANDLE],
    ['a passkey that is not discoverable, and so returns no user handle', null],
  ] as const)('approves with %s, and sends the handle as the passkey returned it', async (_case, userHandle) => {
    const text = 'Approved with either kind of passkey.';
    const { app, id, notes } = await waitingNote(text);
    const page = openApprovalPageScript(await servedPage(app), { hash: `#${id}`, passkey, respond: forwardTo(app), userHandle });
    await page.settle();
    await page.click('review');
    await page.click('approve');
    expect(page.message().text).toBe('Approved and completed. Return to your assistant and ask it to check the result.');
    const sentHandles = page.sent.map(({ body }) => (JSON.parse(body) as { credential?: { response?: { userHandle?: unknown } } })
      .credential?.response?.userHandle).filter(handle => handle !== undefined);
    expect([sentHandles, await notes()]).toEqual([[userHandle, userHandle], [text]]);
  });

  it.each(['approve', 'deny'])('asks for a new review when the review lapsed before the owner chose to %s, without a passkey prompt', async decision => {
    const clock = { now: Date.now() };
    const text = `Reviewed twice before the owner chose to ${decision}.`;
    const { app, id, notes } = await waitingNote(text, { approvals: createOwnerApprovals({ now: () => clock.now }) });
    const page = openApprovalPageScript(await servedPage(app), { hash: `#${id}`, passkey, respond: forwardTo(app), clock });
    await page.settle();
    await page.click('review');
    const details = page.added('details');
    expect(details).not.toEqual([]);
    clock.now += 5 * 60_000 + 1_000;
    const sent = page.requests.length;
    await page.click(decision);
    expect(page.message()).toEqual({ text: 'Your review expired. Review the request again before you decide.', tone: 'error' });
    expect([page.buttons(), page.passkeyPrompts]).toEqual([['review'], 1]);
    // The page fetches only the challenge for the new review, not one to approve that ARCANOS would refuse.
    expect(page.requests.slice(sent)).toEqual(decision === 'approve' ? ['challenge:review'] : ['decide:deny', 'challenge:review']);
    await page.click('review');
    expect(page.added('details')).toEqual(details);
    await page.click(decision);
    expect(page.message().text).toMatch(decision === 'approve' ? /^Approved and completed\./u : /^Denied\./u);
    expect(await notes()).toEqual(decision === 'approve' ? [text] : []);
  });

  it.each([
    ['an answer that never arrives', new Error('offline')],
    ['the rate limit', { status: 429, body: { error: 'APPROVAL_RATE_LIMITED' } }],
    ['an approval that ARCANOS no longer knows', { status: 404, body: { error: 'APPROVAL_NOT_FOUND' } }],
  ] as const)('says the approval was recorded when checking its result meets %s', async (_case, failure) => {
    const page = openApprovalPageScript(await servedPage(coreApp({ configuration, approvals })), {
      hash: `#${anyId}`, respond: scripted({ status: 200, body: { approval: summary('approved') } }, failure),
    });
    await page.settle();
    await page.click('review');
    await page.click('approve');
    expect(page.message()).toEqual({
      text: 'Approved. This page could not check whether ARCANOS completed the operation. '
        + 'Reload the page, or return to your assistant and ask it to check the result.',
      tone: 'error',
    });
  });

  it.each([
    ['approve', 'is lost', new Error('offline')], ['deny', 'is lost', new Error('offline')],
    ['approve', 'is a gateway error', { status: 502 }], ['deny', 'is a gateway error', { status: 504 }],
  ] as const)('never says that nothing changed when the answer to %s %s', async (decision, _case, answer) => {
    const page = openApprovalPageScript(await servedPage(coreApp({ configuration, approvals })), {
      hash: `#${anyId}`, respond: scripted(answer),
    });
    await page.settle();
    await page.click('review');
    await page.click(decision);
    expect(page.message()).toEqual({
      text: 'ARCANOS did not confirm your decision, so it may have been recorded. Reload this page to see the result.',
      tone: 'error',
    });
    expect(page.buttons()).toEqual([]);
  });

  it.each(['approve', 'deny'])('says that nothing changed when ARCANOS refuses the decision to %s', async decision => {
    const page = openApprovalPageScript(await servedPage(coreApp({ configuration, approvals })), {
      hash: `#${anyId}`, respond: scripted({ status: 403, body: { error: 'APPROVAL_ORIGIN_DENIED' } }),
    });
    await page.settle();
    await page.click('review');
    await page.click(decision);
    expect(page.message()).toEqual({ text: 'The request failed. Nothing was changed. Try again.', tone: 'error' });
  });

  it('says what an unknown approval can mean, without claiming that nothing was saved', async () => {
    const app = coreApp({ configuration, approvals });
    const page = openApprovalPageScript(await servedPage(app), { hash: `#${anyId}`, passkey, respond: forwardTo(app) });
    await page.settle();
    expect(page.message()).toEqual({
      text: 'ARCANOS does not know this approval. It may be more than 30 minutes old, or ARCANOS may have restarted. '
        + 'Ask your assistant to repeat the same request: ARCANOS then reports how the request stands, or gives you a new link.',
      tone: 'error',
    });
    expect([page.buttons(), page.passkeyPrompts]).toEqual([[], 0]);
  });

  it.each([
    ['approve', 'completed', 'Approved and completed. Return to your assistant and ask it to check the result.', 1],
    ['deny', 'completed', 'Approved and completed. Return to your assistant and ask it to check the result.', 1],
    ['deny', 'approved', 'Approved, but ARCANOS has not yet confirmed that the operation completed. '
      + 'Return to your assistant and ask it to check the result.', 15],
  ] as const)('follows an approval that another device approved when the owner chooses to %s, until it is %s', async (decision, later, text, reads) => {
    const page = openApprovalPageScript(await servedPage(coreApp({ configuration, approvals })), {
      hash: `#${anyId}`, respond: scripted(
        { status: 409, body: { error: 'APPROVAL_CLOSED', approval: summary('approved') } }, { status: 200, body: { approval: summary(later) } },
      ),
    });
    await page.settle();
    await page.click('review');
    const sent = page.requests.length;
    await page.click(decision);
    expect(page.message().text).toBe(text);
    expect([page.buttons(), page.requests.slice(sent)]).toEqual([[], [`decide:${decision}`, ...Array(reads).fill('status')]]);
  });

  it('keeps no challenge that arrives after a newer one, so a late answer brings no passkey prompt that ARCANOS refuses', async () => {
    const clock = { now: Date.now() };
    const { app, id, notes } = await waitingNote('Reviewed twice.', { approvals: createOwnerApprovals({ now: () => clock.now }) });
    const forward = forwardTo(app);
    let release = () => {};
    const gate = new Promise<void>(resolve => { release = resolve; });
    let held = false;
    let delivered = false;
    const page = openApprovalPageScript(await servedPage(app), { hash: `#${id}`, passkey, clock, respond: (endpoint, body, sent) => {
      const answer = forward(endpoint, body, sent);
      if (endpoint !== 'challenge' || body.intent !== 'review' || held) return answer;
      // The first review challenge is issued now, but its answer reaches the page only when the test releases it.
      held = true;
      return heldReply(Promise.all([answer, gate]).then(([reply]) => {
        delivered = true;
        return reply;
      }));
    } });
    await page.settle();
    await page.click('review');
    clock.now += 5 * 60_000;
    await page.click('approve');
    expect([page.message().text, page.buttons()]).toEqual(['Your review expired. Review the request again before you decide.', ['review']]);
    // The first challenge arrives last, after the review it was fetched for was used and a newer challenge arrived.
    release();
    await page.settle();
    expect(delivered).toBe(true);
    await page.click('review');
    await page.click('approve');
    expect(page.message().text).toBe('Approved and completed. Return to your assistant and ask it to check the result.');
    expect([page.passkeyPrompts, await notes()]).toEqual([3, ['Reviewed twice.']]);
  });

  // The page's challenge for the owner's next tap was fetched while the approval was pending. Once the approval has
  // expired by the page's clock, ARCANOS is asked again and says so, instead of a passkey prompt that it would refuse.
  it.each([
    ['approve', 'after a review in its last five minutes', 9.5 * 60_000, 10 * 60_000 + 5_000, 1, ['challenge:approve']],
    ['approve', 'after a review that lapsed', 4 * 60_000, 10 * 60_000 + 5_000, 1, ['challenge:approve']],
    ['review', 'on a page opened in its last minute', 9.5 * 60_000, 10 * 60_000 + 15_000, 0, ['challenge:review']],
  ] as const)('asks ARCANOS, and not for a passkey, once the approval has expired, when the owner chooses to %s %s',
    async (decision, _when, prepareAt, tapAt, prompts, requests) => {
      const clock = { now: Date.now() };
      const start = clock.now;
      const { app, id, notes } = await waitingNote(`Expires before the owner chose to ${decision}.`, {
        approvals: createOwnerApprovals({ now: () => clock.now }),
      });
      if (decision === 'review') clock.now = start + prepareAt;
      const page = openApprovalPageScript(await servedPage(app), { hash: `#${id}`, passkey, respond: forwardTo(app), clock });
      await page.settle();
      if (decision === 'approve') {
        clock.now = start + prepareAt;
        await page.click('review');
      }
      clock.now = start + tapAt;
      const sent = page.requests.length;
      await page.click(decision);
      expect(page.message()).toEqual({ text: 'This approval expired. Nothing was changed. Ask your assistant to request it again.', tone: 'error' });
      expect([page.buttons(), page.passkeyPrompts, page.requests.slice(sent), await notes()]).toEqual([[], prompts, requests, []]);
    });

  it.each([
    ['an answer that never arrives', new Error('offline'), 'This page could not read the approval. Reload it in a moment.'],
    ['a gateway error', { status: 502 }, 'This page could not read the approval. Reload it in a moment.'],
    ['the rate limit', { status: 429, body: { error: 'APPROVAL_RATE_LIMITED' } }, 'Too many attempts. Wait a minute, then reload this page.'],
    ['approvals that are unavailable', { status: 503, body: { error: 'APPROVAL_UNAVAILABLE' } },
      'ARCANOS cannot take approvals right now. Reload this page later.'],
    ['another address', { status: 403, body: { error: 'APPROVAL_ORIGIN_DENIED' } },
      'ARCANOS does not take approvals at this address. Open the link exactly as your assistant gave it.'],
  ] as const)('says only how to try again when opening the approval meets %s', async (_case, failure, text) => {
    const page = openApprovalPageScript(await servedPage(coreApp({ configuration, approvals })), {
      hash: `#${anyId}`, respond: async () => failure,
    });
    await page.settle();
    // Before the page has read the approval, it cannot know whether anything changed.
    expect(page.message()).toEqual({ text, tone: 'error' });
    expect([page.buttons(), page.passkeyPrompts, page.requests]).toEqual([[], 0, ['status']]);
  });

  it.each([
    ['completes', 'completed', 'Approved and completed. Return to your assistant and ask it to check the result.', 2],
    ['stays approved', 'approved', 'Approved, but ARCANOS has not yet confirmed that the operation completed. '
      + 'Return to your assistant and ask it to check the result.', 16],
  ] as const)('follows an approval that was approved before the page opened until it %s', async (_case, later, text, reads) => {
    let read = 0;
    const clock = { now: Date.now() };
    const opened = clock.now;
    const page = openApprovalPageScript(await servedPage(coreApp({ configuration, approvals })), {
      hash: `#${anyId}`, clock, respond: async () => ({ status: 200, body: { approval: summary(read++ === 0 ? 'approved' : later) } }),
    });
    await page.settle();
    expect(page.message().text).toBe(text);
    expect([page.buttons(), page.passkeyPrompts, page.requests]).toEqual([[], 0, Array(reads).fill('status')]);
    // One read every two seconds, so the page follows the approval for about 30 seconds at most.
    expect(clock.now - opened).toBe((reads - 1) * 2_000);
  });

  it.each([
    ['a decided approval', { status: 409, body: { error: 'APPROVAL_CLOSED', approval: summary('denied') } }, 'Denied. Nothing was changed.'],
    ['an approval that ARCANOS no longer knows', { status: 404, body: { error: 'APPROVAL_NOT_FOUND' } },
      'ARCANOS does not know this approval. It may be more than 30 minutes old, or ARCANOS may have restarted. '
        + 'Ask your assistant to repeat the same request: ARCANOS then reports how the request stands, or gives you a new link.'],
  ] as const)('offers nothing more and fetches no challenge after deciding %s', async (_case, answer, text) => {
    for (const decision of ['approve', 'deny'] as const) {
      const page = openApprovalPageScript(await servedPage(coreApp({ configuration, approvals })), {
        hash: `#${anyId}`, respond: scripted(answer),
      });
      await page.settle();
      await page.click('review');
      const sent = page.requests.length;
      await page.click(decision);
      expect(page.message().text).toBe(text);
      expect([page.buttons(), page.requests.slice(sent)]).toEqual([[], [`decide:${decision}`]]);
    }
  });

  it('asks for no passkey to approve while ARCANOS refuses changes, and approves once it accepts them again', async () => {
    let unsafe = false;
    const text = 'Approved once ARCANOS accepts changes again.';
    const { app, id, notes } = await waitingNote(text, { isUnsafe: () => unsafe });
    unsafe = true;
    const page = openApprovalPageScript(await servedPage(app), { hash: `#${id}`, passkey, respond: forwardTo(app) });
    await page.settle();
    await page.click('review');
    await page.click('approve');
    expect(page.message()).toEqual({ text: 'ARCANOS cannot take approvals right now. Nothing was changed. Try again later.', tone: 'error' });
    expect([page.buttons(), page.passkeyPrompts]).toEqual([['approve', 'deny'], 1]);
    unsafe = false;
    await page.click('approve');
    expect(page.message().text).toMatch(/^Approved and completed\./u);
    expect([page.passkeyPrompts, await notes()]).toEqual([2, [text]]);
  });

  it('keeps the decision open after the owner closes the passkey prompt', async () => {
    const text = 'Approved after one closed prompt.';
    const { app, id, notes } = await waitingNote(text);
    const page = openApprovalPageScript(await servedPage(app), { hash: `#${id}`, passkey, respond: forwardTo(app) });
    await page.settle();
    await page.click('review');
    page.cancelNextPasskey();
    await page.click('approve');
    expect(page.message()).toEqual({
      text: 'The passkey check was cancelled, timed out or was not allowed. Nothing was changed. Try again.', tone: 'error',
    });
    expect(page.buttons()).toEqual(['approve', 'deny']);
    await page.click('approve');
    expect(page.message().text).toMatch(/^Approved and completed\./u);
    expect([page.passkeyPrompts, await notes()]).toEqual([3, [text]]);
  });

  it('says that the page was out of date, and works on the next tap, after another page used the same challenge', async () => {
    const clock = { now: Date.now() };
    const text = 'Reviewed on two devices.';
    const { app, id, notes } = await waitingNote(text, { approvals: createOwnerApprovals({ now: () => clock.now }) });
    const html = await servedPage(app);
    const phone = openApprovalPageScript(html, { hash: `#${id}`, passkey, respond: forwardTo(app), clock });
    await phone.settle();
    clock.now += 10_000;
    const laptop = openApprovalPageScript(html, { hash: `#${id}`, passkey, respond: forwardTo(app), clock });
    await laptop.settle();
    await laptop.click('review');
    expect(laptop.buttons()).toEqual(['approve', 'deny']);
    clock.now += 20_000;
    await phone.click('review');
    expect(phone.message()).toEqual({
      text: 'This page was out of date, for example because the approval is also open elsewhere. Nothing was changed. Try again.',
      tone: 'error',
    });
    expect([phone.buttons(), phone.passkeyPrompts]).toEqual([['review'], 1]);
    await phone.click('review');
    expect(phone.buttons()).toEqual(['approve', 'deny']);
    await phone.click('approve');
    expect(phone.message().text).toBe('Approved and completed. Return to your assistant and ask it to check the result.');
    expect([phone.passkeyPrompts, await notes()]).toEqual([3, [text]]);
  });

  it('counts the review from before the page asked for it, so a slow answer brings no passkey prompt that ARCANOS refuses', async () => {
    const clock = { now: Date.now() };
    const text = 'Reviewed over a slow connection.';
    const { app, id, notes } = await waitingNote(text, { approvals: createOwnerApprovals({ now: () => clock.now }) });
    const forward = forwardTo(app);
    const page = openApprovalPageScript(await servedPage(app), { hash: `#${id}`, passkey, clock, respond: async (endpoint, body, sent) => {
      const reply = await forward(endpoint, body, sent);
      // ARCANOS issues the review at once, but its answer takes two seconds to reach the page.
      if (endpoint === 'review') clock.now += 2_000;
      return reply;
    } });
    await page.settle();
    const reviewedAt = clock.now;
    await page.click('review');
    // The owner closes one prompt to approve, so the page prepares a new challenge to approve.
    clock.now = reviewedAt + 4 * 60_000;
    page.cancelNextPasskey();
    await page.click('approve');
    // ARCANOS issued the review five minutes and a second ago, though its answer arrived less than five minutes ago.
    clock.now = reviewedAt + 5 * 60_000 + 1_000;
    const sent = page.requests.length;
    await page.click('approve');
    expect(page.message()).toEqual({ text: 'Your review expired. Review the request again before you decide.', tone: 'error' });
    expect([page.buttons(), page.passkeyPrompts, page.requests.slice(sent)]).toEqual([['review'], 2, ['challenge:review']]);
    await page.click('review');
    await page.click('approve');
    expect([page.message().text, await notes()]).toEqual(['Approved and completed. Return to your assistant and ask it to check the result.', [text]]);
  });

  it('asks for no passkey to approve with a challenge fetched more than 90 seconds before ARCANOS began refusing changes', async () => {
    const clock = { now: Date.now() };
    let unsafe = false;
    const text = 'Approved after a pause.';
    const { app, id, notes } = await waitingNote(text, {
      approvals: createOwnerApprovals({ now: () => clock.now }), isUnsafe: () => unsafe,
    });
    const page = openApprovalPageScript(await servedPage(app), { hash: `#${id}`, passkey, respond: forwardTo(app), clock });
    await page.settle();
    await page.click('review');
    clock.now += 2 * 60_000;
    unsafe = true;
    const sent = page.requests.length;
    await page.click('approve');
    expect(page.message()).toEqual({ text: 'ARCANOS cannot take approvals right now. Nothing was changed. Try again later.', tone: 'error' });
    expect([page.buttons(), page.passkeyPrompts, page.requests.slice(sent)])
      .toEqual([['approve', 'deny'], 1, ['challenge:approve', 'challenge:approve']]);
    unsafe = false;
    await page.click('approve');
    expect([page.message().text, page.passkeyPrompts, await notes()]).toEqual(['Approved and completed. Return to your assistant and ask it to check the result.', 2, [text]]);
  });

  it('lets the owner press nothing while a decision is on its way', async () => {
    const text = 'Decided once.';
    const { app, id, notes } = await waitingNote(text);
    const forward = forwardTo(app);
    let release = () => {};
    const gate = new Promise<void>(resolve => { release = resolve; });
    const page = openApprovalPageScript(await servedPage(app), { hash: `#${id}`, passkey, respond: (endpoint, body, sent) => {
      const answer = forward(endpoint, body, sent);
      // ARCANOS decides at once, but its answer reaches the page only when the test releases it.
      return endpoint === 'decide' ? heldReply(Promise.all([answer, gate]).then(([reply]) => reply)) : answer;
    } });
    await page.settle();
    await page.click('review');
    const approving = page.click('approve');
    for (let tick = 0; tick < 100 && !page.requests.includes('decide:approve'); tick++) await new Promise(resolve => { setImmediate(resolve); });
    expect(page.requests).toContain('decide:approve');
    await expect(page.click('deny')).rejects.toThrow('The owner cannot press deny: it is disabled.');
    await expect(page.click('approve')).rejects.toThrow('The owner cannot press approve: it is disabled.');
    release();
    await approving;
    expect([page.message().text, page.passkeyPrompts, await notes()]).toEqual(['Approved and completed. Return to your assistant and ask it to check the result.', 2, [text]]);
  });

  it('reloads when another approval link opens in the same tab', async () => {
    const { app, id } = await waitingNote('First link.');
    const page = openApprovalPageScript(await servedPage(app), { hash: `#${id}`, passkey, respond: forwardTo(app) });
    await page.settle();
    page.navigate(`#${anyId}`);
    expect(page.reloads).toBe(1);
  });
});
