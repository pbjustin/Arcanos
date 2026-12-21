import { createHash } from 'node:crypto';

/**
 * The owner's approval page and the passkey setup page. Both are static: they hold no approval, content or
 * credential, so a link preview, crawler or cache that fetches one learns nothing and changes nothing. The approval
 * ID travels in the URL fragment, which browsers never send to a server; the page script reads it and calls the
 * approval endpoints. Text from the server is only ever set as text, never as markup.
 */

const style = String.raw`
:root { color-scheme: light dark; --ink: #1b1830; --muted: #5d5873; --line: #c9c4dc; --panel: #f6f4fb; --accent: #4b3aa8;
  --accent-ink: #ffffff; --danger: #a32035; font: 16px/1.5 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
@media (prefers-color-scheme: dark) { :root { --ink: #ece9f7; --muted: #aaa4c2; --line: #4a4566; --panel: #1f1c30;
  --accent: #9d8cf2; --accent-ink: #120f22; --danger: #ff8a99; } body { background: #141223; } }
* { box-sizing: border-box; }
body { margin: 0; color: var(--ink); }
main { max-width: 40rem; margin: 0 auto; padding: 1.25rem 1rem 3rem; }
header { display: flex; flex-wrap: wrap; align-items: baseline; gap: .5rem; padding-bottom: .75rem; border-bottom: 1px solid var(--line); }
.brand { font-weight: 700; letter-spacing: .18em; }
.product { color: var(--muted); }
h1 { font-size: 1.35rem; margin: 1.25rem 0 .75rem; }
h2 { font-size: 1.05rem; margin: 1.25rem 0 .5rem; }
dl { display: grid; grid-template-columns: max-content 1fr; gap: .35rem 1rem; margin: 0; }
dt { color: var(--muted); }
dd { margin: 0; overflow-wrap: anywhere; }
pre { margin: .5rem 0 0; padding: .85rem; border: 2px solid var(--accent); border-radius: .5rem; background: var(--panel);
  white-space: pre-wrap; overflow-wrap: anywhere; word-break: break-word; unicode-bidi: isolate; direction: ltr; text-align: left;
  font: 15px/1.55 ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace; }
#notices { margin: .5rem 0 0; padding-left: 1.2rem; color: var(--muted); }
#message { margin: 1.25rem 0; padding: .75rem; border-radius: .5rem; background: var(--panel); }
#message[data-tone="error"] { color: var(--danger); }
.actions { display: flex; flex-wrap: wrap; gap: .75rem; }
button { flex: 1 1 12rem; min-height: 3rem; padding: .6rem 1rem; border-radius: .5rem; border: 2px solid var(--accent);
  font: inherit; font-weight: 600; cursor: pointer; background: var(--accent); color: var(--accent-ink); }
button.secondary { background: transparent; color: var(--ink); border-color: var(--line); }
button:disabled { opacity: .55; cursor: wait; }
footer { margin-top: 2rem; font-size: .875rem; color: var(--muted); }
code { overflow-wrap: anywhere; }
[hidden] { display: none !important; }
`;

/** Shared by both pages: base64url conversion and messages. */
const helpers = String.raw`
const encode = buffer => btoa(String.fromCharCode(...new Uint8Array(buffer))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const decode = text => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), character => character.charCodeAt(0));
const element = id => document.getElementById(id);
const say = (text, tone) => { const box = element('message'); box.textContent = text; box.dataset.tone = tone || ''; };
const canUsePasskeys = () => Boolean(window.PublicKeyCredential && navigator.credentials && window.isSecureContext);
`;

const approvalScript = String.raw`(() => {
'use strict';
${helpers}
const api = document.querySelector('meta[name="arcanos-approval-api"]').content;
const approval = location.hash.slice(1);
// Another approval link opened in this tab changes only the fragment. Reloading keeps the page on the approval it shows.
window.addEventListener('hashchange', () => location.reload());
const statusText = {
  pending: 'Waiting for your decision.',
  approved: 'Approved. Waiting for ARCANOS to confirm that the operation completed.',
  completed: 'Approved and completed. Return to your assistant and ask it to check the result.',
  denied: 'Denied. Nothing was changed.',
  expired: 'This approval expired. Nothing was changed. Ask your assistant to request it again.',
};
// After approving, the page reports only what ARCANOS has confirmed.
const unconfirmedText = 'Approved, but ARCANOS has not yet confirmed that the operation completed. '
  + 'Return to your assistant and ask it to check the result.';
const uncheckedText = 'Approved. This page could not check whether ARCANOS completed the operation. '
  + 'Reload the page, or return to your assistant and ask it to check the result.';
const errorText = {
  APPROVAL_NOT_FOUND: 'ARCANOS does not know this approval. It may be more than 30 minutes old, or ARCANOS may have restarted. '
    + 'Ask your assistant to repeat the same request: ARCANOS then reports how the request stands, or gives you a new link.',
  APPROVAL_UNAVAILABLE: 'ARCANOS cannot take approvals right now. Nothing was changed. Try again later.',
  APPROVAL_VERIFICATION_FAILED: 'Your passkey could not be verified for this approval. Nothing was changed.',
  APPROVAL_REVIEW_REQUIRED: 'Your review expired. Review the request again before you decide.',
  APPROVAL_CHALLENGE_STALE: 'This page was out of date, for example because the approval is also open elsewhere. '
    + 'Nothing was changed. Try again.',
  APPROVAL_RATE_LIMITED: 'Too many attempts. Wait a minute, then try again. Nothing was changed.',
  APPROVAL_DECISION_UNKNOWN: 'ARCANOS did not confirm your decision, so it may have been recorded. Reload this page to see the result.',
};
// Before the page has read the approval, it cannot know what changed, so it says nothing about that.
const loadErrorText = {
  APPROVAL_NOT_FOUND: errorText.APPROVAL_NOT_FOUND,
  APPROVAL_UNAVAILABLE: 'ARCANOS cannot take approvals right now. Reload this page later.',
  APPROVAL_RATE_LIMITED: 'Too many attempts. Wait a minute, then reload this page.',
  APPROVAL_ORIGIN_DENIED: 'ARCANOS does not take approvals at this address. Open the link exactly as your assistant gave it.',
};
let review = null;
let reviewedAt = 0;
let expiresAt = Infinity;
let presented = [];
let busy = false;
const prepared = {};
const preparing = { review: 0, approve: 0 };
async function post(path, body) {
  const response = await fetch(api + path, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body), credentials: 'omit', cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer' });
  let data = null;
  try { data = await response.json(); } catch { data = null; }
  if (!response.ok) {
    const code = response.status === 429 ? 'APPROVAL_RATE_LIMITED' : (data && typeof data.error === 'string' ? data.error : '');
    throw Object.assign(new Error(code), { code, summary: data && data.approval });
  }
  return data;
}
const failure = code => Object.assign(new Error(code), { code });
async function fetchChallenge(intent) {
  return (await post('/challenge', intent === 'approve' ? { approval, intent, review } : { approval, intent })).passkey;
}
/**
 * Fetch a challenge before the owner taps, so the passkey prompt opens directly from the tap. Only the latest fetch
 * counts: an earlier one that answers late could hold a challenge that a verified review has since replaced.
 */
function prepare(intent) {
  const attempt = ++preparing[intent];
  delete prepared[intent];
  fetchChallenge(intent).then(passkey => {
    if (preparing[intent] === attempt) prepared[intent] = { passkey, at: Date.now() };
  }, () => {});
}
/**
 * A prepared challenge serves only while it is recent and, by this page's clock, the approval has not expired. Otherwise
 * ARCANOS is asked again, so that it reports a closed approval before the owner is asked for a passkey.
 */
async function takeChallenge(intent) {
  const ready = prepared[intent];
  delete prepared[intent];
  return ready && Date.now() - ready.at < 90000 && Date.now() < expiresAt ? ready.passkey : fetchChallenge(intent);
}
async function usePasskey(options) {
  const credential = await navigator.credentials.get({ publicKey: {
    challenge: decode(options.challenge), rpId: options.rpId, timeout: options.timeout, userVerification: 'required',
    allowCredentials: options.allowCredentials.map(entry => ({ type: 'public-key', id: decode(entry.id) })),
  } });
  const answer = credential.response;
  return { id: credential.id, rawId: encode(credential.rawId), type: credential.type, response: {
    clientDataJSON: encode(answer.clientDataJSON), authenticatorData: encode(answer.authenticatorData),
    signature: encode(answer.signature), userHandle: answer.userHandle ? encode(answer.userHandle) : null } };
}
/** Show only these action buttons. */
function offer(...ids) {
  ['review', 'approve', 'deny'].forEach(id => { element(id).hidden = !ids.includes(id); });
}
function showSummary(summary) {
  element('request').hidden = false;
  element('title').textContent = summary.title;
  element('frontend').textContent = summary.frontend;
  expiresAt = Date.parse(summary.expiresAt);
  // Only the time itself, which stays true however long the page stays open.
  element('expires').textContent = new Date(summary.expiresAt).toLocaleString();
  if (summary.status !== 'pending') offer();
  if (summary.status === 'failed' && summary.outcome) say('Approved, but not completed: ' + summary.outcome.message, 'error');
  else say(statusText[summary.status] || '', ['denied', 'expired'].includes(summary.status) ? 'error' : '');
}
function showContent(presentation) {
  element('content').hidden = false;
  element('length').textContent = '(' + presentation.contentLength + (presentation.contentLength === 1 ? ' character)' : ' characters)');
  element('notices').replaceChildren(...presentation.notices.map(text => Object.assign(document.createElement('li'), { textContent: text })));
  // A second review shows the details once, not twice.
  presented.forEach(node => node.remove());
  presented = presentation.details.flatMap(({ label, value }) => [
    Object.assign(document.createElement('dt'), { textContent: label }), Object.assign(document.createElement('dd'), { textContent: value }),
  ]);
  element('details').append(...presented);
  element('text').textContent = presentation.content;
}
async function fail(error) {
  const summary = error && error.summary;
  if (summary) showSummary(summary);
  // A closed approval says how it ended, and an approved one is followed until ARCANOS confirms that, as when this page
  // approves it. Otherwise the reason for the failure stays on screen.
  if (summary && summary.status !== 'pending') return summary.status === 'approved' ? follow(summary) : undefined;
  const code = error && error.code;
  if (code === 'APPROVAL_REVIEW_REQUIRED') {
    review = null;
    offer('review');
  } else if (code === 'APPROVAL_NOT_FOUND' || code === 'APPROVAL_DECISION_UNKNOWN') {
    // The page no longer knows how the approval stands, so it offers nothing that could act on it.
    offer();
  }
  if (error && error.name === 'NotAllowedError') say('The passkey check was cancelled, timed out or was not allowed. Nothing was changed. Try again.', 'error');
  else say(errorText[code] || 'The request failed. Nothing was changed. Try again.', 'error');
  // The next challenge is fetched only now, once it is clear what the owner can do next.
  if (!element('review').hidden) prepare('review');
  else if (review && !element('approve').hidden) prepare('approve');
}
function failLoad(error) {
  say(loadErrorText[error && error.code] || 'This page could not read the approval. Reload it in a moment.', 'error');
}
async function act(task, onError = fail) {
  if (busy) return;
  busy = true;
  document.querySelectorAll('button').forEach(button => { button.disabled = true; });
  try { await task(); } catch (error) { await onError(error); } finally {
    busy = false;
    document.querySelectorAll('button').forEach(button => { button.disabled = false; });
  }
}
/** Send the owner's decision. Without an answer from ARCANOS it may have been recorded, so the page never says otherwise. */
async function decide(body) {
  let data = null;
  try {
    data = await post('/decide', body);
  } catch (error) {
    // An error that ARCANOS sends means it recorded nothing. A lost answer or a gateway's error page says nothing.
    if (error && (error.summary || /^APPROVAL_/.test(error.code))) throw error;
  }
  if (!data || !data.approval) throw failure('APPROVAL_DECISION_UNKNOWN');
  return data.approval;
}
/** Show how an approval stands, and follow an approved one until ARCANOS confirms how it ended. */
async function follow(summary) {
  showSummary(summary);
  for (let attempt = 0; summary.status === 'approved' && attempt < 15; attempt++) {
    await new Promise(resolve => setTimeout(resolve, 2000));
    let next = null;
    try { next = (await post('/status', { approval })).approval; } catch { next = null; }
    // The approval is recorded. Only its result could not be read.
    if (!next) return say(uncheckedText, 'error');
    summary = next;
    showSummary(summary);
  }
  if (summary.status === 'approved') say(unconfirmedText, 'error');
}
element('review').addEventListener('click', () => act(async () => {
  const passkey = await takeChallenge('review');
  const credential = await usePasskey(passkey);
  // ARCANOS counts the review's five minutes from when it issues the review, so the page counts from before it asks.
  const askedAt = Date.now();
  const reviewed = await post('/review', { approval, challenge: passkey.challenge, credential });
  review = reviewed.review;
  reviewedAt = askedAt;
  showContent(reviewed.presentation);
  showSummary(reviewed.approval);
  offer('approve', 'deny');
  say('Read the whole content. Approve it only if it is exactly what you want.');
  prepare('approve');
}));
element('approve').addEventListener('click', () => act(async () => {
  // ARCANOS keeps a review for at most five minutes from when it issued it, and never past the approval's expiry. A
  // review older than that, counted from before the page asked for it, asks for a new review instead of a passkey that
  // ARCANOS would refuse. A review that lapses while the passkey prompt is open is still refused by ARCANOS. Once the
  // approval has expired by this page's clock, ARCANOS itself says how it ended.
  if (Date.now() < expiresAt && Date.now() - reviewedAt >= 300000) throw failure('APPROVAL_REVIEW_REQUIRED');
  const passkey = await takeChallenge('approve');
  const credential = await usePasskey(passkey);
  await follow(await decide({ approval, decision: 'approve', review, challenge: passkey.challenge, credential }));
}));
element('deny').addEventListener('click', () => act(async () => {
  showSummary(await decide({ approval, decision: 'deny', review }));
}));
if (!/^[A-Za-z0-9_-]{43}$/.test(approval)) {
  say('This link is incomplete. Open the complete approval link from your assistant.', 'error');
} else if (!canUsePasskeys()) {
  say('This browser cannot use passkeys on this page. Open the link in a current version of Safari, Chrome, Edge or Firefox.', 'error');
} else {
  act(async () => {
    const opened = (await post('/status', { approval })).approval;
    if (opened.status !== 'pending') return follow(opened);
    showSummary(opened);
    offer('review');
    say('Verify with your passkey to see what is requested.');
    prepare('review');
  }, failLoad);
}
})();`;

const setupScript = String.raw`(() => {
'use strict';
${helpers}
const rpId = document.querySelector('meta[name="arcanos-passkey-rp"]').content;
const names = { '-7': 'ES256', '-8': 'EdDSA', '-257': 'RS256' };
element('create').addEventListener('click', async () => {
  element('create').disabled = true;
  try {
    const credential = await navigator.credentials.create({ publicKey: {
      rp: { id: rpId, name: 'ARCANOS approvals' },
      user: { id: crypto.getRandomValues(new Uint8Array(16)), name: 'ARCANOS owner', displayName: 'ARCANOS owner' },
      challenge: crypto.getRandomValues(new Uint8Array(32)),
      pubKeyCredParams: [-7, -8, -257].map(alg => ({ type: 'public-key', alg })),
      authenticatorSelection: { residentKey: 'preferred', userVerification: 'required' },
      attestation: 'none', timeout: 120000,
    } });
    const answer = credential.response;
    const algorithm = names[String(answer.getPublicKeyAlgorithm && answer.getPublicKeyAlgorithm())];
    const publicKey = answer.getPublicKey && answer.getPublicKey();
    if (!algorithm || !publicKey || !answer.getAuthenticatorData) throw new Error('unsupported');
    const verified = (new Uint8Array(answer.getAuthenticatorData())[32] & 4) !== 0;
    element('line').textContent = algorithm + ':' + encode(credential.rawId) + ':' + encode(publicKey);
    element('result').hidden = !verified;
    say(verified ? 'Passkey created. Configure the line below.'
      : 'The device created a passkey without verifying you, so ARCANOS would refuse it. Use a device that checks your fingerprint, face or PIN.',
      verified ? '' : 'error');
  } catch (error) {
    say(error && error.message === 'unsupported'
      ? 'This browser cannot report the passkey public key. Use a current version of Safari, Chrome, Edge or Firefox.'
      : 'No passkey was created.', 'error');
  } finally {
    element('create').disabled = false;
  }
});
if (location.hostname !== rpId) say('Open this page at https://' + rpId + ' to create a passkey for it.', 'error');
else if (!canUsePasskeys()) say('This browser cannot use passkeys on this page.', 'error');
else { element('create').hidden = false; say('Create the passkey on the device or password manager that you will approve with.'); }
})();`;

const hashSource = (text: string) => `'sha256-${createHash('sha256').update(text, 'utf8').digest('base64')}'`;
const STYLE_SOURCE = hashSource(style);

/** Headers for both pages: only their own inline script and style run, nothing frames them, and nothing caches them. */
function pageHeaders(script: string, createsPasskeys: boolean): Record<string, string> {
  return {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Security-Policy': `default-src 'none'; script-src ${hashSource(script)}; style-src ${STYLE_SOURCE};`
      + " connect-src 'self'; img-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    'Permissions-Policy': createsPasskeys
      ? 'publickey-credentials-get=(self), publickey-credentials-create=(self)'
      : 'publickey-credentials-get=(self), publickey-credentials-create=()',
  };
}

const escapeAttribute = (value: string) => value.replace(/[&"<>]/gu, character => `&#${character.codePointAt(0)};`);

function page(heading: string, meta: string, body: string, script: string): string {
  return '<!doctype html>\n<html lang="en"><head><meta charset="utf-8">'
    + '<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow">'
    + `<meta name="referrer" content="no-referrer">${meta}<title>ARCANOS ${heading}</title><style>${style}</style></head>`
    + `<body><main><header><span class="brand">ARCANOS</span><span class="product">${heading}</span></header>${body}`
    + '<p id="message" role="status" aria-live="polite">Loading…</p>'
    + `</main><script>${script}</script></body></html>`;
}

/** The approval page. `apiPath` is where its JSON endpoints are, on the same origin. */
export function ownerApprovalPage(apiPath: string) {
  return {
    html: page('approval', `<meta name="arcanos-approval-api" content="${escapeAttribute(apiPath)}">`,
      '<section id="request" hidden><h1 id="title"></h1><dl id="details"><dt>Requested by</dt><dd id="frontend"></dd>'
      + '<dt>Expires</dt><dd id="expires"></dd></dl></section>'
      + '<section id="content" hidden><h2>Exact content <span id="length"></span></h2><ul id="notices"></ul><pre id="text"></pre></section>'
      + '<div class="actions"><button id="review" type="button" hidden>Review with passkey</button>'
      + '<button id="approve" type="button" hidden>Approve with passkey</button>'
      + '<button id="deny" type="button" class="secondary" hidden>Deny</button></div>'
      + '<footer>Only the owner\'s passkey can approve this request. An approval given in a chat, a form or a reply to '
      + 'an assistant does not count. Check that the address bar shows your ARCANOS server.</footer>', approvalScript),
    headers: pageHeaders(approvalScript, false),
  };
}

/** The setup page creates a passkey in the owner's browser and shows the line to configure. It stores nothing. */
export function passkeySetupPage(rpId: string, variableName: string) {
  return {
    html: page('passkey setup', `<meta name="arcanos-passkey-rp" content="${escapeAttribute(rpId)}">`,
      '<h1>Create an approval passkey</h1><p>ARCANOS stores nothing on this page. It shows a line for the operator '
      + `to add to <code>${escapeAttribute(variableName)}</code> on the web service.</p>`
      + '<div class="actions"><button id="create" type="button" hidden>Create passkey</button></div>'
      + '<section id="result" hidden><h2>Configuration line</h2><pre id="line"></pre><p>Add it to the variable, separated '
      + 'from any earlier lines by a comma, and redeploy the web service. Configure only a line that you created yourself '
      + 'on this page.</p></section>', setupScript),
    headers: pageHeaders(setupScript, true),
  };
}
