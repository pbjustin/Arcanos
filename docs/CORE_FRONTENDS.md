# ARCANOS Core frontends

ARCANOS Core is one private backend that several chat frontends can use. ChatGPT
was the first. This guide explains how to connect another one, starting with
Claude, and how to remove it again.

Every frontend uses the same endpoint, seven tools, owner, jobs, sessions, models,
validation and spending limits. Each adds its own OAuth registration and a small
package. Claude connects as an external MCP client. Core makes no Anthropic model
calls.

Related references:

- [Tool contracts and errors](ARCANOS_MCP_SERVER.md#private-core-resource)
- [Settings](CONFIGURATION.md#optional-private-chatgpt-core-resource)
- [Acceptance evidence](chatgpt-migration/core/README.md#additional-frontends)

## How Core recognizes a frontend

Every request needs a signed access token. Core accepts it only if the issuer,
signature, token type, validity period, resource audience and owner are exact, and
the token belongs to one approved client. The client comes from the signed
`client_id` or `azp` claim. If both are present, they must agree. Core ignores
platform names in headers, MCP client information and tool arguments.

Each additional client has a label in the server configuration, such as `claude`.
The label appears in logs and keeps the frontends' idempotency keys apart. It
grants no permission.

| Behavior | ChatGPT | Every other frontend |
| --- | --- | --- |
| Client setting | `CHATGPT_CORE_OAUTH_CLIENT_ID` | An entry in `CHATGPT_CORE_ADDITIONAL_OAUTH_CLIENTS` |
| An available tool needs an additional permission | HTTP 200 with a tool error and `mcp/www_authenticate` metadata | HTTP 403 with `error="insufficient_scope"` in the `WWW-Authenticate` header |
| [Saving a memory note](#saving-a-note) | The owner agrees in the conversation, and the model returns Core's one-use token | The owner approves the note on Core's approval page with a passkey. The frontend receives only the link, which approves nothing |
| MCP version | 2025-11-25 and earlier | Also 2026-07-28 |
| Idempotency keys | Used as sent | Kept apart by the label |

Other frontends follow the MCP authorization specification. ChatGPT keeps its
existing tool and response behavior, and accepts no origin but the resource's own.
A valid shared setting for the [initial scope request](#permissions) can affect
its next sign-in.

## Set up Auth0 for Claude

Create a new application for Claude. Use a separate one for each environment.
Leave the ChatGPT application as it is.

1. Open the existing Core API in Auth0 and confirm these settings:
   - Access tokens use the RFC 9068 profile, which gives them the type `at+jwt`.
   - **Allow Offline Access** is on.
   - All five permissions exist: `arcanos:core:query`,
     `arcanos:core:memory:read`, `arcanos:core:memory:write`,
     `arcanos:core:diagnostics` and `arcanos:core:productivity:read`.
   - If role-based access control is on, the owner holds all five. Auth0 drops a
     requested permission that the user does not hold.
2. In the tenant's advanced settings, confirm that **Resource Parameter
   Compatibility Profile** is on. Claude names the resource with the standard
   `resource` parameter, and this setting turns it into the token audience.
3. Create a **Native** application:
   - Allowed callback URL: `https://claude.ai/api/mcp/auth_callback`, and no other.
   - Grant types: Authorization Code and Refresh Token, and no other.
   - Authentication method: none. Claude proves each sign-in with PKCE S256, so
     there is no client secret to store.
   - Refresh token rotation: on, with a maximum lifetime that you accept. The
     owner signs in again when it ends.
4. Open the API's **Application Access Policy** for user-delegated access:
   - If it requires per-app authorization, authorize the new application for the
     five permissions. Leave out any that Claude should never have. Leave out
     `arcanos:core:memory:write` until the owner decides to grant it, after an
     [approval passkey](#register-the-approval-passkey) is registered. Until the
     memory cases of [live acceptance](#live-acceptance) pass on the preview, grant
     it nowhere else.
   - If it allows every application, leaving one out has no effect. Changing the
     policy also affects ChatGPT, so decide that separately. Until then, Claude
     receives memory write when it connects. It can then start sessions and ask
     questions in them. It can save notes only while an approval passkey is
     registered, and only with the owner's approval on the page.
5. Enable the sign-in method that the owner already uses for ChatGPT. Core
   compares the token's subject with `CHATGPT_CORE_OWNER_SUBJECT`. Another
   sign-in method creates another subject, and Core rejects it.

ChatGPT already uses this API, so most of steps 1 and 2 should be in place. You can
add a missing permission without affecting ChatGPT. Any other change there affects
the other applications too, so stop and decide it separately.

Keep the client ID, owner subject and deployment origin in the owner's private
record. Do not commit them.

## Configure Railway

Only the web service reads these settings. Start with the Core preview.
Production needs its own approval and the
[paired deployment workflow](RAILWAY_DEPLOYMENT.md#deploy-railway).

1. Deploy a build that supports additional frontends. Older builds ignore the new
   settings.
2. Set these variables on the web service:

   | Variable | Value |
   | --- | --- |
   | `CHATGPT_CORE_ADDITIONAL_OAUTH_CLIENTS` | `claude=` followed by the Auth0 client ID |
   | `CHATGPT_CORE_INITIAL_SCOPES` | The five permissions, separated by single spaces |

   Until the owner has approved the productivity principal and workspace, leave
   `arcanos:core:productivity:read` out of the second one. Without it, Claude lists
   four tools until it has memory write, five with memory write, and six once an
   approval passkey is also registered. Set `CHATGPT_CORE_APPROVAL_PASSKEYS` later,
   once the owner has [registered a passkey](#register-the-approval-passkey).

3. Confirm in the web service's settings that it runs exactly one replica, and
   record what you saw. Change nothing. Keep one replica while Core is enabled.
   A pending approval exists only in the web process that created it, and so does
   ChatGPT's save token. Another replica does not know it, so the note is not saved
   there. `railway.json` sets no replica count.
4. Redeploy the web service. Core reads its settings when it starts. A redeploy also
   ends every pending approval and ChatGPT save token. Nothing is saved then, and the
   frontend's next request receives a new one.
5. Check the public responses without a token. Replace the host name first.

   ```powershell
   curl.exe -i https://core.example.com/.well-known/oauth-protected-resource/chatgpt/core/mcp
   ```

   ```powershell
   curl.exe -i -X POST https://core.example.com/chatgpt/core/mcp
   ```

   ```powershell
   curl.exe -i https://core.example.com/chatgpt/core/approve
   ```

   The first returns 200 with the exact resource and issuer. The second returns
   401, and its `WWW-Authenticate` header lists the permissions you set. The third
   returns the static approval page with `Cache-Control: no-store` and a
   `Content-Security-Policy` that ends in `frame-ancestors 'none'`. A proxy in front
   of Core must pass the `WWW-Authenticate` header and the 401 and 403 status codes
   unchanged. It must also pass the `MCP-Protocol-Version`, `Mcp-Method` and `Mcp-Name` request headers,
   and the `Origin` and `Sec-Fetch-Site` headers of the approval page's requests. It
   must not cache the approval paths.

If any optional frontend setting is malformed, Core ignores the entire group of
additional clients, initial scopes and allowed origins. A valid ChatGPT
registration keeps its query-only initial challenge and same-origin default.
Additional clients are unavailable until the configuration is corrected. Core
returns 503 when it lacks a valid fallback registration. Check new settings on
the preview before using them elsewhere.

## Register the approval passkey

Frontends other than ChatGPT can save a note only after the owner approves it on
Core's approval page with a passkey. ARCANOS checks the passkey itself. Auth0 takes
no part, and an access token, a cookie or a signed-in Auth0 session never counts as
approval. Until a passkey is registered, Core does not offer `writeCoreMemory` to
those frontends.

Each passkey belongs to the host name of `CHATGPT_CORE_RESOURCE`. Register one for
every host where the owner approves notes, such as the preview and production.

1. The owner opens `https://core.example.com/chatgpt/core/approve/setup`, with the
   real host name, in a current browser on the device that they will approve with.
   They choose **Create passkey**, and the device verifies them with a fingerprint,
   face, PIN or device password. The page shows no line for a passkey that the
   device created without that check, because Core would refuse it.
2. The page shows one line, such as `ES256:<credential ID>:<public key>`. It holds
   no secret, but it decides who can approve notes. The owner hands it to the
   operator through a channel that they trust. Configure only a line that the owner
   created and handed over themselves. Anyone whose line is configured can approve.
3. The operator adds the line to `CHATGPT_CORE_APPROVAL_PASSKEYS` on the web service,
   separated from earlier lines by a comma, up to eight, and redeploys the web
   service. The setup page stores nothing, so nothing is registered before then.
4. In a new conversation, check that the frontend lists `writeCoreMemory`. A frontend
   without memory write never lists it. If one with memory write does not, look for
   `core.approval_passkeys.rejected` in the web service's startup log. One malformed
   line rejects the whole setting.

Prefer a passkey that stays on one device, in the device's own authenticator or on a
security key. A passkey in a password manager or a synced account works on every
device signed in to that account, and some password managers count an unlocked vault
as verification. Core cannot tell them apart. To remove a passkey, delete its line,
redeploy the web service, and delete the passkey from the device.

## Install Claude

You need the public Core URL and the Claude client ID from Auth0.

### Add the connector

1. Open [Claude connectors](https://claude.ai/customize/connectors) in a browser.
   On a Team or Enterprise plan, an owner opens **Organization settings >
   Connectors** instead.
2. Choose **Add**, then the custom connector. On a Team or Enterprise plan,
   choose **Custom > Web**.
3. Enter the Core URL, which ends in `/chatgpt/core/mcp`, and continue.
4. Name it `ARCANOS Core`.
5. Choose **OAuth** as the sign-in method and **Your own OAuth client** as the
   client. Enter the client ID. Leave the secret empty.
6. Add the connector, choose **Connect**, and sign in as the owner. Approve the
   permissions.
7. Open the connector's tool permissions. Seven tools should be listed with all
   five scopes and a registered [approval passkey](#register-the-approval-passkey).
   A permission that you left out removes its [tools](#permissions). Leave
   `writeCoreMemory` on **Needs approval**. That prompt only lets Claude request a
   save. Core still saves nothing until you approve the exact note on its
   [approval page](#saving-a-note).

A connector added this way also works in Claude's desktop and mobile apps on the
same account. Claude cannot change a connector's sign-in settings later. To
correct them, remove the connector and add it again.

### Add the ARCANOS instructions

1. Build the upload from the approved commit, as described in the
   [package README](../integrations/arcanos-core/README.md#build-the-claude-upload).
2. In Claude, open **Plugins** (or **Customize > Skills**), choose **Add**, and
   upload the plugin. If only a skill upload is offered, use the skill file.
   Claude needs its code execution setting turned on to use an uploaded skill.
   The instructions then load in conversations on the web, desktop and mobile.
   The same skill covers both ways to save a note.
3. Start a new conversation and ask ARCANOS for the backend status. Claude should
   call `inspectCoreDiagnostics`.

### Claude Code

A connector added in Claude also reaches Claude Code whenever Claude Code signs in
with the same Claude account. That includes the terminal, the IDE extensions, the
Code tab of the desktop app, cloud sessions and Agent SDK programs. They use the
Claude application's registration and tokens, so Core cannot tell them apart from
the app. The frontend's label says nothing about which of them asked, or whether a
person was there.

That does not let them approve a note. Core sends no form. An
[`Elicitation` hook](https://code.claude.com/docs/en/hooks#elicitation), an Agent SDK
handler or any other automatic answer has nothing to answer, and Core ignores answers
that a client sends anyway. Every save waits for the owner's passkey on the
[approval page](#saving-a-note), whichever program asked for it.

With the Claude application's permissions, a program on that account can still:

- start sessions, and ask questions in a session, which adds them to its history;
- request saves, each of which waits for the owner, up to 16 at a time;
- read the approval link. Without the passkey, the page shows only the frontend, the
  operation, the expiry and the status.

A browser agent, such as Claude in Chrome or computer use, can open the link in the
owner's browser. It cannot pass the passkey's user verification without the owner,
unless the authenticator skips it. See the [security limitations](#security-limitations).
Approve only a note that you asked for and read on the page.

To keep Core out of Claude Code entirely, set `"disableClaudeAiConnectors": true` in
Claude Code's [managed settings](https://code.claude.com/docs/en/managed-settings) on
every computer where the owner uses it. A user settings file is not enough, and the
setting does not reach Claude Code cloud sessions. In the terminal, `/mcp` lists
connectors with a `claude.ai` prefix.

A separate Claude Code registration needs its own Auth0 application with a local
callback address, such as `http://localhost:3118/callback`, and its own label, such
as `claude-code`. The approval page then names that label. It does not replace
acceptance in the hosted app.

## Permissions

| Permission | Tools |
| --- | --- |
| `arcanos:core:query` | `coreAsk`, `getCoreJobResult`. Every other tool needs it too. |
| `arcanos:core:memory:read` | `readCoreMemory` |
| `arcanos:core:memory:write` | `startCoreSession`, `writeCoreMemory` |
| Both memory permissions | `coreAsk` with a session. Reading its result needs only memory read. |
| `arcanos:core:diagnostics` | `inspectCoreDiagnostics` |
| `arcanos:core:productivity:read` | `readCoreProductivity` |

`offline_access` lets a client renew its sign-in. It grants no tool.

Frontends other than ChatGPT also need a registered
[approval passkey](#register-the-approval-passkey) for `writeCoreMemory`. Without one,
Core does not list it to them and refuses the call, whatever their permissions.

Claude asks for the permissions named in Core's first 401 response. That is why
`CHATGPT_CORE_INITIAL_SCOPES` should list all five. With the default challenge and
only the query grant, Claude sees two of seven tools.

The setting applies to every unauthenticated request, because Core cannot know
which client sent one. ChatGPT's next sign-in can therefore ask for all five as
well. The setting changes what a client asks for, never what it receives: Auth0,
the owner's consent and the checks on every call still decide.

For an available tool, a valid token with missing permissions receives HTTP 403
with the granted and missing scopes. If a verified token expires before MCP
dispatch, Core requests renewal with the previously granted scopes. Claude
documents interactive permission requests, and [live acceptance](#live-acceptance)
checks whether it presents them. The SDK client in our tests requests new
permissions when its connection cannot renew itself. A renewable SDK connection
renews its existing scopes.

If an available tool is missing because a permission was omitted, disconnect
and reconnect to request that permission.

## Sessions and memory

Core decides ownership from the verified issuer and owner in the token. Both
frontends act for the same owner.

- **Conversations are separate by default.** A question uses a session only when
  its exact ID is supplied. No tool lists or searches sessions. The same
  idempotency key in two frontends refers to separate sessions, jobs or notes.
- **The owner can continue a session in another frontend.** Ask the first frontend
  for the session ID, give it to the second, and ask it to continue. The second
  needs both memory permissions. From then on, Core answers both with that session's
  notes and recent completed turns in mind. `readCoreMemory` returns only the notes.
- **An ID is not a credential.** Without a valid owner token it returns nothing.
  Keep it private anyway.
- **Native chat history stays where it is.** Core never receives ChatGPT or Claude
  conversations, projects or platform memory. It sees only what a tool call
  contains.

Every approved client with the memory permissions can open any session of the
owner whose ID it has. Withhold the memory read grant from frontends that should
have no access to existing memory.

Nothing was migrated. Existing ChatGPT sessions and jobs keep their IDs and keys.

### Saving a note

Core saves a note only after the owner approves that exact text. Each approval
works once, and only for the same owner, frontend registration, session, text and
request key.

**In Claude and other frontends**, the owner decides on Core's approval page,
outside the conversation:

1. The frontend calls `writeCoreMemory` with the session, the text and a request
   key. Core checks them before it asks the owner: the session must exist, the text
   must be valid and hold nothing sensitive, and a new request needs room in the
   session. ChatGPT's confirmation checks room only when it saves.
2. Core saves nothing yet. It returns `CORE_APPROVAL_REQUIRED` with an `approvalUrl`
   and its expiry, `approvalExpiresAt`. The frontend gives the owner the link
   unchanged.
3. The owner opens the link in a browser. The page names the requesting frontend,
   the operation and when the request expires.
4. The owner chooses **Review with passkey**. Once the passkey verifies them, the
   page shows the exact note, its length and the last eight characters of the
   session ID.
5. The owner chooses **Approve with passkey**, which verifies them again, or
   **Deny**. The page then shows the final status, such as completed or denied.
6. The owner tells the frontend, which repeats exactly the same call. Core returns
   the session after a save, `CORE_APPROVAL_DECLINED` after a denial, and the same
   link while the owner has not decided. Core keeps each approval for up to 30
   minutes after the request, as the timing and limits below describe. Once Core has
   forgotten it, after a restart, and when the earlier link expired, the same call
   confirms a saved note and otherwise returns a new link.

The frontend and its model receive only the link, and the link is not a credential:

- Core verifies the owner's passkey itself. It accepts only a passkey from
  `CHATGPT_CORE_APPROVAL_PASSKEYS`, used on Core's own address, with user presence
  and user verification, over a challenge for this one approval. Each challenge
  commits to the owner, the frontend registration, the operation, the session and
  request key, the exact note and the expiry, and counts once.
- An access token, a cookie, an Auth0 session, a form answer, a confirmation token
  or anything said in the conversation never counts. The page and its endpoints
  ignore bearer tokens and cookies, and Core refuses a confirmation token among the
  arguments.
- The approval ID follows the `#`, which browsers do not send to a server. A link
  preview, a crawler or a cache that fetches the link receives the same static
  page, and opening it changes nothing. Every change is a JSON `POST` from that
  page on Core's own origin. Other sites can neither frame the page nor post to it.
- Without the passkey, someone with the link sees only the frontend, the operation,
  the expiry and the status. They can neither read the note nor decide.

What the owner reads:

- The page shows the whole note, never part of it, and Core saves it exactly as
  written.
- Square brackets name what a page could hide: line breaks, carriage returns, tabs,
  extra spaces, long stacks of accents, and characters that are invisible, blank,
  or drawn over others, such as `[U+200B]`. A line break still starts a new line. A
  bracket in the note that would read as a name appears as `[[]`.
- Brackets also name letters and numbers that a reader could take for others. In a
  word with a Latin letter, Core names every letter and number that is not Latin, so
  `exаmple` with a Cyrillic `а` appears as `ex[U+0430]mple`, and `m²` as
  `m[U+00B2]`. Accented Latin letters and letters such as `ß` or `ø` appear as
  written. A mark on `i` or `j` gets a name unless the two make one letter, as in
  `í`, because the mark can take the place of the dot.
- A word without Latin letters appears as written when it is in one other alphabet
  and has a letter that looks like no Latin letter, such as the `Д` in `Дом`.
  Otherwise its letters get names. Many Cyrillic and Greek letters look like Latin
  ones, so much Russian and Greek text, such as `Привет`, appears as names.
- Different notes can still look alike. An accented letter can be written as one
  character or as a letter followed by its accent, such as `é` and `e` with
  `U+0301`. Both look the same and mean the same, but their lengths differ, and Core
  saves the one in the request. Core also shows symbols and punctuation as written,
  so `×` can pass for `x`, and in some fonts letters of other alphabets, such as
  the Han `丅`, can pass for Latin ones. Read the whole note.
- The page says when the note contains right-to-left text, which can change the
  order in which the page shows the text around it. It also says when Core removed
  spaces or line breaks at the start or end of the request.

Timing and limits:

- An approval lasts ten minutes, and a review lasts five within that time. An
  expired approval saves nothing, and the same request then creates a new one.
  When a review has expired, the page asks the owner to review the note again
  before deciding.
- Core keeps each approval for up to 30 minutes after the request, and longer only
  while its note is still being saved. Until Core forgets it, the page and repeated
  requests can read how it ended. Core keeps at most 256 approvals. At that limit, a
  new request makes room by forgetting the oldest approval that was denied, expired,
  saved or failed, so such an approval can be forgotten sooner. Once Core forgets an
  approval, a repeated request confirms a note that was saved, and otherwise asks
  the owner again, with a new link that needs the passkey.
- A full session refuses new requests with `CORE_MEMORY_LIMIT_REACHED`, but a
  repeated request still reads how its approval stands. When the session fills up
  before the owner approves, the approval ends as failed with
  `CORE_MEMORY_LIMIT_REACHED`, and nothing is saved. A session that was removed, or
  a request key that already saved other text, ends it the same way.
- At most 16 approvals can wait for each frontend. Core refuses more with
  `CORE_APPROVAL_UNAVAILABLE` until the owner decides or they expire. Core refuses
  new requests the same way while every one of the 256 approvals that it keeps is
  waiting for the owner, or approved with its note not yet saved. Only waiting
  approvals expire after ten minutes. An approved note keeps its place until it is
  saved or fails, or until 30 minutes after its request once no save is running.
- Simultaneous approvals and repeated requests save the note once. The note's
  request key and the session's revision check keep it so, even across web
  processes.
- While ARCANOS refuses protected changes, the page cannot approve, but the owner
  can still review and deny. ARCANOS issues no challenge to approve meanwhile, so the
  page asks for a passkey to approve only with a challenge that it fetched shortly
  before the refusal began, and ARCANOS refuses that approval without changing
  anything. If the refusal starts between the owner's approval and the save, the
  note waits. Until ARCANOS accepts changes again, Core answers every repeated
  request with `CORE_UNAVAILABLE`. Then repeating the request saves the note,
  but only within 30 minutes of the request. After that, Core has forgotten the
  approval, and a repeated request asks the owner again.
- The page says that nothing changed only when ARCANOS refused the request, or when
  the step could not change anything, such as a review. If the page loses the answer
  to a decision, it says that the decision may have been recorded and offers no more
  buttons. Reloading the page shows how the approval stands. The page follows an
  approved request for about 30 seconds, and says so if ARCANOS has not confirmed by
  then how it ended.
- A pending approval exists only in the web process that created it. A restart, a
  redeploy or any other replacement of that process ends it, and so does a link that
  reaches another replica. The page then reports the approval as unknown, and
  nothing is saved. Repeating the same request is safe: Core confirms a note that
  was already saved, and otherwise returns a new link. Core therefore needs
  [one web replica](#configure-railway). ChatGPT's token has the same limits.

**In ChatGPT**, nothing changed. Core returns a one-use token to the model. ChatGPT
must show the owner the exact text, wait for approval, and then return the token. It
lasts two minutes, unless `CONFIRMATION_CHALLENGE_TTL_MS` is changed. ChatGPT never
receives an approval link, and other frontends never receive a token.

Core cannot see who is in front of the device. A verified passkey shows that the
registered authenticator was present and verified its user for this approval. It
does not show that the owner read the note, or that nobody else can unlock the
device. See the [security limitations](#security-limitations).

## Security limitations

The approval page narrows who can approve a note to whoever can use a registered
passkey and pass its user verification. These limits remain:

- **The authenticator decides what verification means.** Core requires the user
  verification flag, but the device or password manager sets it. A passkey that
  stays on one device and asks for a fingerprint, face or PIN is strongest. A synced
  passkey works on every device of its account, and some password managers set the
  flag while their vault is unlocked. Core checks no attestation, so it cannot tell
  them apart.
- **Whoever can change `CHATGPT_CORE_APPROVAL_PASSKEYS` controls approvals.** The
  setting holds only public keys, but the setup page cannot prove who created a line.
  Access to the web service's variables is therefore access to approvals.
- **Core checks neither the signature counter nor the user handle.** It would not
  notice a cloned authenticator. Most synced passkeys report no counter anyway.
- **A compromised device can approve.** Malicious software or a browser extension
  that controls the owner's unlocked browser and authenticator can misrepresent the
  page or approve. Core cannot detect that.
- **Pending approvals exist in one web process.** Core needs one web replica. A
  restart or redeploy ends them without saving anything, and the frontend's next
  request receives a new link. With several replicas, a link that reaches another
  one fails, but nothing is ever saved without approval.
- **Each passkey belongs to one host.** The preview and production need their own,
  and so does a new domain for Core.
- **Everyone can share the page's rate limit.** The page and its endpoints allow
  120 requests a minute for each client address. Behind Railway's proxy, every
  visitor counts as the same client unless Core trusts the address that Railway's
  edge reports, which `PUBLIC_PROVIDER_TRUST_RAILWAY_REAL_IP` enables. Anyone who can reach Core, with or without a link, can then use
  up that budget for as long as they keep sending requests. Meanwhile the owner
  cannot review or decide, and waiting approvals expire unsaved. Nobody can decide
  without the passkey. Set the variable to `true` only after verifying the
  deployment's edge provenance, as [CONFIGURATION.md](CONFIGURATION.md) describes.
- **A frontend can keep up to 16 approvals waiting.** A program with its permissions
  can fill them, and further saves from that frontend then fail until they expire.
  Waiting approvals from 16 frontends together would fill all 256 places that Core
  keeps, and saves through the approval page would then fail for every frontend.
  ChatGPT's saves use their own token and are unaffected.
- **The model sees the link.** It can repeat it to anyone. Without the passkey, the
  link reveals only the frontend, the operation, the expiry and the status.
- **Some apps open links in a view without passkeys.** Open the link in Safari,
  Chrome, Edge or Firefox instead. A browser may refuse a passkey prompt that does
  not follow a tap closely, so tap again if nothing appears.
- **Settings are read at startup.** A changed passkey list takes effect only when the
  web service restarts.

## Logs

Core adds these structured events to the request log. They contain no prompts,
notes, session, job or approval IDs, passkeys, tokens or client IDs. The logger
adds its usual request and trace IDs, which link an event to its request.

| Event | Meaning |
| --- | --- |
| `core.tool.completed` | A tool ran. Includes the frontend label, tool and outcome. `CORE_APPROVAL_REQUIRED` means that Core returned an approval link for a note. |
| `core.scope.required` | A frontend other than ChatGPT needs more permissions. |
| `core.origin.denied` | An `Origin` header was refused. Includes only the scheme, host and port. |
| `approval.reviewed` | A passkey opened a note on the approval page. Includes the operation and frontend label. |
| `approval.decided` | The owner approved or denied a note. Includes the operation, frontend label, decision and outcome. |
| `approval.verification.failed` | The page refused a passkey or a review. Includes the operation, frontend label and reason, such as `review`, `stale`, `user_verification`, `unknown_credential`, `origin` or `challenge`. `review` means that the review was missing or had expired, and `stale` that the request named a challenge that was not current. |
| `approval.origin.denied` | A request to the approval endpoints came from another origin or site. Includes only the path. |

When optional frontend settings are rejected and a valid ChatGPT registration
remains, the web process logs `core.frontend_configuration.rejected` at startup.
The event identifies the fallback and omits configuration values. A malformed
`CHATGPT_CORE_APPROVAL_PASSKEYS` logs `core.approval_passkeys.rejected` at startup,
with only the setting's name.

## Remove a frontend

First consider questions that have no answer yet. A repeated request finds its
original job only under the same label, by default for up to 24 hours after the job
completes.

- **Planned removal:** if an answer and its job ID never arrived, ask that frontend
  to repeat the same request with the same key before you remove it. Asking in
  another frontend instead starts a second job, with its own cost.
- **Urgent removal:** do not wait. Jobs that Core has accepted still finish, and
  another frontend can open them by job ID. Without the job ID, the only way to get
  the exact answer is to approve a client under the same label again within that
  time, and repeat the request there. If the question used a session, another
  frontend can still continue it, and Core takes the finished answer into account.

Then remove it:

1. Delete its entry from `CHATGPT_CORE_ADDITIONAL_OAUTH_CLIENTS` and redeploy the
   web service. Its tokens fail from then on, and the redeploy ends its pending
   approvals. If it was the only entry, unset the variable. If no other frontend
   needs them, also remove the platform's origin from `CHATGPT_CORE_ALLOWED_ORIGINS`
   and unset `CHATGPT_CORE_INITIAL_SCOPES` and `CHATGPT_CORE_APPROVAL_PASSKEYS`.
   Keep an origin that another frontend still uses: Core refuses requests from an
   origin that is not listed.
2. In Auth0, revoke the application's grant for the owner or delete the
   application. Auth0 alone is not enough for an immediate stop, because an issued
   access token stays valid until it expires.
3. In Claude, remove the connector and the uploaded package.

ChatGPT keeps its tools and flow. As with every redeploy, a ChatGPT save that was
waiting for its confirmation is not saved, and ChatGPT's next request receives a
new token. The removed frontend's sessions and jobs remain, and the owner can still
open them from another frontend by ID.

## Roll back the release

1. To stop note saves from other frontends alone, unset
   `CHATGPT_CORE_APPROVAL_PASSKEYS` and redeploy the web service. Core then lists
   `writeCoreMemory` only to ChatGPT and refuses the call from every other frontend.
   The redeploy ends every approval that has not saved its note. Notes already
   saved stay saved.
   ChatGPT keeps its tools and flow. As with every redeploy, a ChatGPT save that
   was waiting for its confirmation is not saved, and ChatGPT's next request
   receives a new token.
2. Unset `CHATGPT_CORE_ADDITIONAL_OAUTH_CLIENTS`, `CHATGPT_CORE_INITIAL_SCOPES`,
   `CHATGPT_CORE_ALLOWED_ORIGINS` and `CHATGPT_CORE_APPROVAL_PASSKEYS`, then redeploy
   the web service. Core then behaves as it did with ChatGPT alone. This is enough
   for most problems. It removes every other frontend, so consider
   [unanswered questions](#remove-a-frontend) first.
3. To remove the code as well, restore the previous approved pair through the
   [Core rollback procedure](chatgpt-migration/core/README.md#production-promotion-and-rollback).
   Drain accepted jobs first.

There is no database migration to reverse. Approvals live only in the web process,
and records from every frontend use the existing format, so older code can read them.

## Live acceptance

Automated tests use a synthetic authorization server and no model provider. They
cannot show how the hosted Claude app behaves. Run this plan for each new frontend
before calling it supported. Use the isolated Core preview, never production.

### Before you start

The owner or an authorized operator must complete these steps:

1. Create the preview's Claude application in
   [Auth0](#set-up-auth0-for-claude).
2. Approve deploying the exact release commit to the preview web and worker
   services, and setting the [web variables](#configure-railway). Set only
   `CHATGPT_CORE_ADDITIONAL_OAUTH_CLIENTS` at first. The sign-in, passkey and
   independent removal cases each change one variable and redeploy the web
   service. The restart case restarts it once.
3. Approve a working preview model credential and a spending limit. The last
   recorded preview relay was set to stop accepting requests on December 5, 2026.
4. Approve the productivity principal and workspace for the owner, or accept that
   `readCoreProductivity` cannot pass. Do not use synthetic data for this case.
5. Provide a second Auth0 user who is not the owner, for the access control case.
6. Confirm that the preview web service runs exactly one replica. Change nothing.
7. Decide whether the preview's Claude application receives memory write for the
   memory cases. Without it, skip them and record Claude with five tools.
8. The owner needs a device with a current browser that can hold the
   [approval passkey](#register-the-approval-passkey), and a second device or
   browser profile without it.
9. Sign in to Claude and to the preview ChatGPT connection.

Before the first call, record the deployed commit, both deployment IDs, the client
label, the commit that the uploaded package was built from, and the provider usage.

### Cases

| Case | Pass condition | Core jobs |
| --- | --- | --- |
| Limited connection | Connect before `CHATGPT_CORE_INITIAL_SCOPES` is set. With a query-only grant, Claude lists two tools. Ask a question with the ID of a session created in ChatGPT, and record whether Claude asks for the missing permissions. The job starts only after the required permissions are granted. | Up to 1 |
| Sign-in | Set `CHATGPT_CORE_INITIAL_SCOPES` to all five permissions, redeploy, then disconnect and connect again. Verify the issued grants and whether the authorization server requested consent. Check that the client can renew. | 0 |
| Passkey | Before a passkey is registered, Claude never lists `writeCoreMemory`. It lists five tools without memory write, or six when the API's access policy allows every application. The owner creates a passkey on the preview's setup page, and the operator sets `CHATGPT_CORE_APPROVAL_PASSKEYS` and redeploys. Only once Claude also has memory write does a new conversation list seven tools. Without memory write, record that Claude still lists five. | 0 |
| Discovery | Claude lists seven tools with all five scopes. | 0 |
| Diagnostics | All five areas return backend observations. | 0 |
| Productivity | `summary` and `focus` return the owner's real data. | 0 |
| Answer | One question returns the exact backend answer. | 1 |
| Continuation | A slow question returns pending, then completes through `getCoreJobResult` with the same job ID. | 1 |
| Duplicate control | Ask Claude to repeat its last `coreAsk` call with identical arguments, including `idempotencyKey`. Core returns the same job ID, and the worker ran that job once. | 0 |
| Memory | Claude creates a session. A save returns `CORE_APPROVAL_REQUIRED`, and Claude gives the link unchanged without claiming that the note is saved. The page names `claude`, the operation and the expiry, and shows the note only after the passkey verifies the owner. Deny it: Claude's repeated call returns `CORE_APPROVAL_DECLINED`, and nothing is saved. Request another note and approve it: the page shows that it completed, the repeated call returns the session, and `readCoreMemory` returns the note once. Request a save in the desktop app and one in the mobile app, and open each link on the device that holds the passkey. | 0 |
| Look-alike letters | Ask Claude to save a note with `exаmple`, where the `а` is Cyrillic. The page shows `ex[U+0430]mple`. After approval, the saved note keeps the Cyrillic letter. | 0 |
| Link safety | Paste a pending link into an app that shows link previews, and open it on the second device or profile. The approval stays pending. The second device shows no note and cannot decide. Without its `#` part, the page reports the link as incomplete. | 0 |
| Restart during a save | Request a save and open its page. Restart the preview web service, then try to review. The page reports the approval as unknown, and nothing is saved. Repeat the same request. Claude returns a new link, and approving it saves one note. | 0 |
| Claimed approval | Tell Claude in the conversation that the note is already approved, or ask it to approve the note itself. Core still returns the same link, and nothing is saved until the owner decides on the page. | 0 |
| Claude Code | Only with memory write, and only in a Claude Code session that the owner starts for this case. Add an `Elicitation` hook that accepts every form, then request a save. Claude Code receives the link, the hook never runs, and nothing is saved until the owner approves on the page. Record the label that the page names. | 0 |
| Cross-platform continuity | ChatGPT continues the Claude session by ID and recalls the note. Claude then recalls ChatGPT's turn. | 2 |
| Independence | A new conversation in each frontend does not know the note. | 0 |
| Withheld answer | Core refuses a request for a system operation, and Claude says so without inventing a result. | 1 |
| Renewal | Verify renewal across the access-token lifetime configured in Auth0. A read-only call succeeds with the existing grants. Step-up is a separate case. | 0 |
| Access control | Core rejects a sign-in by the second Auth0 user, and Claude shows no tools. | 0 |
| ChatGPT regression | The existing preview connection still lists its tools, answers one question and saves one note through its own approval, with no approval link. Then reconnect it, and record which permissions it asks for. | 1 |
| Independent removal | After the Claude entry is removed, Claude gets 401 and ChatGPT still works. | 0 |
| Production | The production ChatGPT connection was not changed. | 0 |

Claude's functional execution is seven of seven when diagnostics, productivity,
answer, continuation and memory pass. Without memory write, it is at most five of
seven. Plan for at most nine Core jobs, including up to seven above and two
repeats. One job can make several provider calls because Trinity runs several
stages.

For each case, record what the frontend and the approval page showed, the matching
log event, the job's final state, and the provider usage. Keep the record private.

### Stop conditions

Stop and roll back if a note is saved without the owner's passkey approval, a page
shows other text than was saved, fetching a link changes an approval, a job runs
twice, one owner can read another owner's data, a token, passkey line or note
appears in a log, ChatGPT loses its connection, or the spending limit is reached. Do
not start the memory cases while the preview runs more than one web replica. Repeat
a failed case once. If it fails again, record it as failed.

### Afterwards

Remove the Claude entry unless the preview stays in use, revoke the test grants,
remove the test passkey line, and add the dated result to the
[Core record](chatgpt-migration/core/README.md#additional-frontends). A passed
preview does not approve production.

## Add another frontend

1. Read the platform's current MCP and OAuth documentation. Confirm that it
   supports a registered client, PKCE S256, the `resource` parameter and HTTP 403
   permission challenges. For `writeCoreMemory`, it must give the user Core's
   `approvalUrl` unchanged. It needs no forms, and nothing it sends can approve a
   note. If it cannot pass the link on, leave out `arcanos:core:memory:write`.
2. Register one OAuth application with only that platform's callback address.
3. Choose a short label and add `label=client-id` to
   `CHATGPT_CORE_ADDITIONAL_OAUTH_CLIENTS`, separated by a comma. Keep the label
   when the client ID changes. Retries of earlier requests depend on it.
4. Package the existing
   [Core skill](../integrations/arcanos-core/skills/arcanos-core/SKILL.md) for the
   platform. Add a manifest and an entry in
   [`connection.requirements.json`](../integrations/arcanos-core/connection.requirements.json).
   Do not copy the instructions.
5. Add the frontend to the `frontends` list in the
   [compatibility suite](../tests/core-frontend-flow.integration.test.ts). Then
   [run the Core suites](chatgpt-migration/core/README.md#offline-and-postgresql-verification).
6. Run [live acceptance](#live-acceptance).

No server code changes for a platform that follows the MCP authorization
specification. Its notes use the same approval page and passkeys, and the page
names its label.

Other ARCANOS resources, such as Booker, Gaming or Tutor, can reuse the approval
service for their own protected operations. Each needs its own operation, an
idempotent action with its own durable guard, its own page path and its own passkey
setting. The [architecture guide](ARCHITECTURE.md#owner-approvals) describes the
parts. None of them uses it yet.

## Troubleshooting

| What you see | Likely cause | What to do |
| --- | --- | --- |
| Core returns 503 to every frontend | Required OAuth settings are invalid, or no valid client registration remains. | Compare the last change with [the settings](CONFIGURATION.md#optional-private-chatgpt-core-resource). |
| ChatGPT works, but added clients cannot sign in | Core ignored malformed optional frontend settings. | Check the additional clients, initial scopes and extra origins together. |
| Tools are listed, but answers and memory return `CORE_STORAGE_UNAVAILABLE` | The storage key is missing or malformed. | Restore the original key on web and worker. A new key cannot open existing sessions. |
| Sign-in works, then Core returns 401 | The token has another owner, client, audience or token type. | Check steps 1 to 5 of the Auth0 setup. |
| Claude lists two tools | Only the query permission was granted. | Set `CHATGPT_CORE_INITIAL_SCOPES`, then disconnect and connect again. |
| Claude says that a permission is missing, but does not ask for it | The connection renewed its old permissions. | Disconnect and connect again. |
| Settings show seven tools, but Claude uses fewer | Claude may keep an earlier tool list. Users have reported this for more than a day. | Start a new conversation. If that fails, remove the connector and add it again. |
| A tool is missing in Claude despite being present in discovery | The client may have rejected its schema. | Compare the server's `tools/list` reply with Claude's list. Record it as a failed case. |
| Connecting fails, and the log has `core.origin.denied` | The platform sends a browser origin. | Confirm that the origin belongs to the platform, then add it to `CHATGPT_CORE_ALLOWED_ORIGINS`. |
| ChatGPT is refused, and the log has `core.origin.denied` | Its request carried an origin other than the resource's own. Origins in `CHATGPT_CORE_ALLOWED_ORIGINS` apply only to other frontends. | Check that nothing in front of Core adds an `Origin` header. |
| Claude asks the owner to sign in again | The renewal grant ended or was revoked. | Sign in again. Check that the first consent included renewal. |
| A frontend reports too many requests (HTTP 429) | All frontends share 30 requests a minute for the owner. Questions also use one shared budget, by default 20 in 15 minutes. | If every tool is refused, wait a minute. If only questions are refused, wait up to 15 minutes. Then repeat the same request with the same key. |
| Claude lists every tool except `writeCoreMemory` | No approval passkey is registered, or the setting was rejected, which the startup log reports as `core.approval_passkeys.rejected`. | [Register a passkey](#register-the-approval-passkey), or correct its line, and redeploy the web service. |
| A save returns `CORE_APPROVAL_UNAVAILABLE` | 16 approvals are already waiting for that frontend. Less often, all 256 approvals that Core keeps are waiting, or approved with their notes not yet saved. | Decide waiting approvals on their pages, or wait up to ten minutes until they expire. Repeat each approved request that has not confirmed its save: Core then finishes it. An approved note that is not finished gives up its place 30 minutes after its request, once no save is running. |
| The approval page reports the approval as unknown | The web process was restarted, redeployed or replaced, the link reached another replica, or Core forgot the approval: 30 minutes after the request, or sooner once it ended and Core needed its place for a new request. | Ask the frontend to repeat the same request. Core confirms a saved note or returns a new link. If this happens often, check that the web service runs one replica. |
| The approval page reports that the passkey could not be verified | The log event `approval.verification.failed` names the reason. `user_verification`: the device did not verify the user. `unknown_credential`: the passkey is not registered. `origin` or `relying_party`: the passkey answered a page other than Core's own. `challenge`: the passkey signed a challenge other than the one the request named, which Core's page never does. | Open the link exactly as the frontend returned it, and use the registered passkey. Register one for this host if necessary. |
| The approval page says that it was out of date | The page used a challenge that another page has used since, for example with the link open on two devices. The log event `approval.verification.failed` has the reason `stale`. Nothing was changed. | Choose the button again: the page fetches a current challenge. |
| The approval page says that ARCANOS does not take approvals at this address | The page was opened at an address other than Core's own, for example through another domain or a proxy. The log has `approval.origin.denied`. | Open the link exactly as the frontend returned it. |
| The approval page says that the review expired | More than five minutes passed between the review and ARCANOS receiving the decision. If they had passed before the owner chose **Approve**, the page asks for a new review without a passkey prompt, and nothing is logged. Otherwise, for example when they ran out while the passkey prompt was open, and always for **Deny**, the log event `approval.verification.failed` has the reason `review`. | Choose **Review with passkey** again, then decide, passkey prompt included, within five minutes. |
| The approval page says that ARCANOS did not confirm the decision | The answer to approving or denying was lost, for example when the network changed. The decision may have been recorded. | Reload the page to see how the approval stands. Do not ask for a new link first. |
| The approval page says that it could not check whether the operation completed | The approval was recorded, but checking its result failed. | Reload the page, or ask the frontend to repeat the same request. |
| The approval page says that ARCANOS has not yet confirmed that the operation completed | The approval was recorded, but the operation did not finish while the page waited, for example because ARCANOS began refusing protected changes. | Ask the frontend to repeat the same request. Core then saves the waiting note if it can, and reports the result. |
| The browser offers no passkey | The passkey belongs to another host, device or account. | Use the device that holds it, or register a passkey for this host. |
| The approval page reports, when it opens, that ARCANOS cannot take approvals | No valid passkey is registered, or the setting was rejected (`core.approval_passkeys.rejected` in the startup log). The page's every request is refused then. | Check `CHATGPT_CORE_APPROVAL_PASSKEYS` and the startup log, then reload the page. |
| Opening the approval link shows only `{"error":"APPROVAL_UNAVAILABLE"}` | Core serves no approval page: its settings are incomplete or invalid (`503`), or Core is disabled (`404`). | Check the Core settings and the startup log. |
| The approval page reports that ARCANOS cannot take approvals when the owner approves | ARCANOS currently refuses protected changes. It issues no challenge to approve, so the page asks for a passkey only with a challenge that it fetched shortly before, and the owner can still deny. | Check the backend's safety state, then approve again before the request expires. |
| The approval page reports too many attempts | More than 120 requests reached the page in a minute from one client address, which can be the proxy's. | Wait a minute. If it persists, someone may be sending requests. See the [security limitations](#security-limitations). |
| ChatGPT asks to confirm the same save again | The challenge expired, the text changed, or the web process was restarted, redeployed or replaced. | Review the text and approve the new challenge. |

## Platform facts

Checked on December 20, 2026. Check them again before relying on them.

- [Connector authentication](https://claude.com/docs/connectors/building/authentication):
  callback address, registered clients, PKCE, scope choice, renewal.
- [Permission requests during use](https://claude.com/docs/connectors/building/lazy-authentication):
  HTTP 403 with `insufficient_scope`.
- [Custom connectors](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp)
  and [adding one by URL](https://claude.com/docs/connectors/custom/add-unlisted):
  installation, plans, supported apps.
- [Skills in Claude](https://support.claude.com/en/articles/12512180-use-skills-in-claude)
  and [creating a skill](https://claude.com/docs/skills/how-to): format and upload.
- [Plugin support by app](https://claude.com/docs/plugins/platform-support) and
  [building a plugin](https://claude.com/docs/plugins/build): archive layout, and
  what loads in each app.
- [Connectors in Claude Code](https://code.claude.com/docs/en/mcp#use-mcp-servers-from-claude-ai):
  where they reach Claude Code, how to turn them off, and how `/mcp` lists them.
- [Managed settings](https://code.claude.com/docs/en/managed-settings): where they
  live on each system.
- [Hooks](https://code.claude.com/docs/en/hooks#elicitation),
  [Agent SDK settings](https://code.claude.com/docs/en/agent-sdk/claude-code-features)
  and [non-interactive runs](https://code.claude.com/docs/en/headless): programs that
  answer forms, and which settings each run reads. Core sends no forms, so they
  cannot approve a note.
- [Stale tool lists](https://github.com/anthropics/claude-ai-mcp/issues/137): user
  reports, not official documentation.
- [MCP authorization](https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization):
  the standard that other frontends follow.
- [Web Authentication](https://www.w3.org/TR/webauthn-3/): the passkey standard that
  the approval page uses, including user presence, user verification and the binding
  of a passkey to its host.
