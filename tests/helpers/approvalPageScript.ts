import vm from 'node:vm';
import {
  FIXTURE_APPROVAL_ORIGIN, FIXTURE_RELYING_PARTY, USER_PRESENT, USER_VERIFIED, type FixturePasskey,
} from './fixturePasskey.js';

/** What the server answers the page: a status with a JSON body, or an Error for a request that got no answer. */
export type PageReply = { readonly status: number; readonly body?: unknown } | Error;

const heldReplies = new WeakSet<Promise<PageReply>>();
/** Mark a reply that the test delivers later, when it chooses: waiting for the page to settle does not wait for it. */
export function heldReply(reply: Promise<PageReply>): Promise<PageReply> {
  heldReplies.add(reply);
  return reply;
}

/** One request as the page's browser sends it, read from the page's own fetch arguments. */
export interface PageRequest {
  readonly url: string;
  readonly mode: string;
  readonly method: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
  readonly credentials: string;
  readonly cache: string;
  readonly redirect: string;
  readonly referrerPolicy: string;
}

interface PublicKeyRequest {
  readonly challenge: Uint8Array;
  readonly rpId?: string;
  readonly userVerification?: string;
  readonly allowCredentials?: ReadonlyArray<{ readonly type: string; readonly id: Uint8Array }>;
}

const VOID_ELEMENTS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decodeEntities = (text: string) => text.replace(/&(?:#(\d+)|([a-z]+));/gu,
  (whole, code: string | undefined, name: string | undefined) => code ? String.fromCodePoint(Number(code)) : ENTITIES[name!] ?? whole);

/** An element or text node with the few DOM features that the page script uses, and the same detaching rules. */
class StubNode {
  readonly listeners = new Map<string, Array<() => unknown>>();
  readonly dataset: Record<string, string> = {};
  children: StubNode[] = [];
  parent: StubNode | undefined;
  hidden = false;
  disabled = false;
  private ownText = '';

  constructor(readonly tag: string, readonly id?: string, readonly created = false) {}

  static textNode(value: string): StubNode {
    const node = new StubNode('#text');
    node.ownText = value;
    return node;
  }

  get textContent(): string {
    return this.tag === '#text' ? this.ownText : this.children.map(child => child.textContent).join('');
  }

  /** As in a browser, setting the text detaches every child, elements included. */
  set textContent(value: string) {
    this.replaceChildren(...(value === '' ? [] : [StubNode.textNode(value)]));
  }

  append(...nodes: StubNode[]): void {
    for (const node of nodes) {
      node.remove();
      node.parent = this;
      this.children.push(node);
    }
  }

  replaceChildren(...nodes: StubNode[]): void {
    for (const child of this.children) child.parent = undefined;
    this.children = [];
    this.append(...nodes);
  }

  remove(): void {
    if (!this.parent) return;
    this.parent.children = this.parent.children.filter(child => child !== this);
    this.parent = undefined;
  }

  addEventListener(type: string, listener: () => unknown): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }

  *descendants(): Generator<StubNode> {
    for (const child of this.children) {
      yield child;
      yield* child.descendants();
    }
  }
}

/** The page's body, built from its markup as a browser would. The served markup has no comments or unclosed elements. */
function parseBody(html: string): StubNode {
  const start = html.indexOf('<body>');
  const markup = html.slice(start + '<body>'.length, html.indexOf('<script>', start));
  const body = new StubNode('body');
  let current = body;
  for (const [, closing, tag, attributes = '', text] of markup.matchAll(/<(\/?)([a-z0-9]+)((?:\s[^>]*)?)>|([^<]+)/gu)) {
    if (text !== undefined) {
      current.append(StubNode.textNode(decodeEntities(text)));
    } else if (closing) {
      if (current.tag !== tag) throw new Error(`The page closes ${tag} inside ${current.tag}.`);
      current = current.parent!;
    } else {
      const node = new StubNode(tag!, /(?:^|\s)id="([^"]+)"/u.exec(attributes)?.[1]);
      node.hidden = /(?:^|\s)hidden(?:[\s=]|$)/u.test(attributes);
      node.disabled = /(?:^|\s)disabled(?:[\s=]|$)/u.test(attributes);
      current.append(node);
      if (!VOID_ELEMENTS.has(tag!)) current = node;
    }
  }
  if (current !== body) throw new Error(`The page leaves ${current.tag} open.`);
  return body;
}

const domError = (name: string, message: string) => Object.assign(new Error(message), { name });
/** The 16-byte user ID that the setup page gives a passkey, as a discoverable credential returns it. */
export const FIXTURE_USER_HANDLE = Buffer.alloc(16, 0x2a).toString('base64url');
const tick = () => new Promise<void>(resolve => { setImmediate(resolve); });
const arrayBuffer = (base64url: string) => {
  const bytes = Buffer.from(base64url, 'base64url');
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
};

/**
 * Runs the approval page's own script, exactly as served, in a minimal browser: the element tree of its markup, the
 * Fetch standard's request rules, a passkey that checks what the page asks for, a clock and a server whose answers the
 * test chooses. It reports what the owner would read and could press.
 */
export function openApprovalPageScript(html: string, options: {
  readonly hash: string;
  readonly respond: (endpoint: string, body: Record<string, unknown>, request: PageRequest) => Promise<PageReply>;
  /** Signs each challenge as the owner's authenticator would. Without it, the passkey answers with fixed bytes. */
  readonly passkey?: FixturePasskey;
  /** The page's clock. Each timer the page sets moves it forward by its delay. */
  readonly clock?: { now: number };
  /**
   * The user handle that the passkey returns: by default the 16-byte ID that a discoverable credential returns, or null
   * for a credential that is not discoverable, such as a security key without room for a resident credential.
   */
  readonly userHandle?: string | null;
}) {
  const script = /<script>([\s\S]*)<\/script>/u.exec(html)![1];
  const api = /<meta name="arcanos-approval-api" content="([^"]*)">/u.exec(html)![1];
  const clock = options.clock ?? { now: Date.now() };
  const body = parseBody(html);
  /** An element that the page shows in its document. One that the script detached is gone, as in a browser. */
  const find = (id: string) => {
    for (const node of body.descendants()) if (node.id === id) return node;
    return null;
  };
  const element = (id: string) => {
    const found = find(id);
    if (!found) throw new Error(`The page has no element ${id}.`);
    return found;
  };
  const shown = (node: StubNode) => {
    for (let current: StubNode | undefined = node; current; current = current.parent) if (current.hidden) return false;
    return true;
  };
  /** What the owner can read: an element in the document, with no hidden element around it. */
  const readable = (id: string) => {
    const found = element(id);
    if (!shown(found)) throw new Error(`The owner cannot read ${id}: it is hidden.`);
    return found;
  };

  const requests: string[] = [];
  const sent: PageRequest[] = [];
  const inFlight = new Set<Promise<unknown>>();
  let timers = 0;
  let passkeyPrompts = 0;
  let cancelNextPasskey = false;
  let reloads = 0;
  const windowListeners = new Map<string, Array<() => unknown>>();
  const location = { hash: options.hash, reload: () => { reloads += 1; } };

  class PageDate extends Date {
    constructor(...values: [] | [string | number | Date]) {
      if (values.length === 0) super(clock.now);
      else super(values[0]);
    }
    static override now() { return clock.now; }
  }

  async function fetch(url: string, init: RequestInit) {
    // The browser resolves the page's address against its origin, and applies the Fetch standard's defaults and
    // refusals, such as a text/plain body type or no body on GET, which Node's Request applies too. Node's Request does
    // not strip the headers of a no-cors request, so the tests check the recorded mode instead.
    const request = new Request(new URL(url, FIXTURE_APPROVAL_ORIGIN), init);
    // The page's policy allows connections only to its own origin, so the browser blocks any other before sending.
    if (new URL(request.url).origin !== FIXTURE_APPROVAL_ORIGIN) throw new TypeError('Failed to fetch');
    const text = await request.text();
    const endpoint = new URL(request.url).pathname.slice(api.length + 1);
    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(text) as Record<string, unknown>;
    } catch {
      parsed = {};
    }
    requests.push(endpoint === 'challenge' ? `challenge:${String(parsed.intent)}`
      : endpoint === 'decide' ? `decide:${String(parsed.decision)}` : endpoint);
    const page: PageRequest = {
      url: request.url, mode: request.mode, method: request.method, headers: Object.fromEntries(request.headers), body: text, credentials: request.credentials,
      cache: request.cache, redirect: request.redirect, referrerPolicy: request.referrerPolicy,
    };
    sent.push(page);
    const pending = options.respond(endpoint, parsed, page);
    if (!heldReplies.has(pending)) inFlight.add(pending);
    const reply = await pending.finally(() => inFlight.delete(pending));
    if (reply instanceof Error) throw new TypeError('Failed to fetch');
    return {
      ok: reply.status >= 200 && reply.status < 300, status: reply.status,
      json: async () => {
        if (reply.body === undefined) throw new SyntaxError('Unexpected end of JSON input');
        return structuredClone(reply.body);
      },
    };
  }

  const credentialId = Buffer.from(options.passkey?.id ?? 'AAAA', 'base64url');
  const credentials = {
    async get({ publicKey }: { publicKey: PublicKeyRequest }) {
      // What a browser and the authenticator refuse, as WebAuthn specifies, so that a page that asks wrongly fails here.
      if (publicKey.rpId !== FIXTURE_RELYING_PARTY) {
        throw domError('SecurityError', 'The relying party ID is not a registrable domain suffix of the origin.');
      }
      passkeyPrompts += 1;
      if (cancelNextPasskey) {
        cancelNextPasskey = false;
        // What a browser reports when the owner closes the passkey prompt.
        throw domError('NotAllowedError', 'The operation either timed out or was not allowed.');
      }
      if (!publicKey.allowCredentials?.some(entry => entry.type === 'public-key' && credentialId.equals(Buffer.from(entry.id)))) {
        throw domError('NotAllowedError', 'No passkey for this request is available.');
      }
      // The authenticator verifies the owner only when the page requires it.
      const flags = publicKey.userVerification === 'required' ? USER_PRESENT | USER_VERIFIED : USER_PRESENT;
      const challenge = Buffer.from(publicKey.challenge).toString('base64url');
      const signed = options.passkey?.assert(challenge, { origin: FIXTURE_APPROVAL_ORIGIN, rpId: publicKey.rpId, flags })
        ?? { id: 'fixture', rawId: 'AAAA', type: 'public-key', response: {
          clientDataJSON: 'AAAA', authenticatorData: 'AAAA', signature: 'AAAA', userHandle: null } };
      return {
        id: signed.id, rawId: arrayBuffer(signed.rawId), type: signed.type,
        response: {
          clientDataJSON: arrayBuffer(signed.response.clientDataJSON),
          authenticatorData: arrayBuffer(signed.response.authenticatorData),
          signature: arrayBuffer(signed.response.signature),
          userHandle: options.userHandle === null ? null : arrayBuffer(options.userHandle ?? FIXTURE_USER_HANDLE),
        },
      };
    },
  };

  const context = vm.createContext({
    document: {
      getElementById: find,
      querySelector: (selector: string) => selector === 'meta[name="arcanos-approval-api"]' ? { content: api } : null,
      querySelectorAll: (selector: string) => [...body.descendants()].filter(node => node.tag === selector),
      createElement: (tag: string) => new StubNode(tag, undefined, true),
    },
    window: {
      PublicKeyCredential: class {},
      isSecureContext: true,
      addEventListener: (type: string, listener: () => unknown) => {
        windowListeners.set(type, [...(windowListeners.get(type) ?? []), listener]);
      },
    },
    navigator: { credentials },
    location,
    fetch,
    btoa,
    atob,
    Date: PageDate,
    setTimeout: (callback: () => void, delay = 0) => {
      clock.now += delay;
      timers += 1;
      setImmediate(() => {
        timers -= 1;
        callback();
      });
      return 0;
    },
  });
  vm.runInContext(script, context);

  /** Wait until the page sends nothing more, every answer has arrived and no timer of the page is waiting. */
  async function settle() {
    for (let quiet = 0; quiet < 5;) {
      await tick();
      if (inFlight.size === 0 && timers === 0) quiet += 1;
      else {
        quiet = 0;
        await Promise.allSettled([...inFlight]);
      }
    }
  }

  return {
    settle,
    /** Press a button as the owner would, then wait for the page to finish. */
    async click(id: string) {
      const button = element(id);
      // The owner can press only what the page shows and enables, so a test cannot press what they could not.
      if (!shown(button) || button.disabled) throw new Error(`The owner cannot press ${id}: it is ${button.disabled ? 'disabled' : 'hidden'}.`);
      await Promise.all((button.listeners.get('click') ?? []).map(listener => listener()));
      await settle();
    },
    /** Close the next passkey prompt without verifying, as the owner can. */
    cancelNextPasskey() { cancelNextPasskey = true; },
    /** Change the fragment in the address bar, as pasting another link into the same tab does. */
    navigate(hash: string) {
      location.hash = hash;
      for (const listener of windowListeners.get('hashchange') ?? []) listener();
    },
    message: () => ({ text: readable('message').textContent, tone: element('message').dataset.tone ?? '' }),
    buttons: () => ['review', 'approve', 'deny'].filter(id => {
      const found = find(id);
      return found !== null && shown(found);
    }),
    /** Whether the owner can see an element. */
    shown: (id: string) => shown(element(id)),
    /** The text that the owner can read in an element. Reading a hidden one fails, as the owner could not read it. */
    text: (id: string) => readable(id).textContent,
    /** The text of each node that the page script added to an element, such as the rows of a list. */
    added: (id: string) => readable(id).children.filter(child => child.created).map(child => child.textContent),
    /** Every request as the browser sent it, in order. */
    get sent() { return [...sent]; },
    get requests() { return [...requests]; },
    get passkeyPrompts() { return passkeyPrompts; },
    get reloads() { return reloads; },
  };
}
