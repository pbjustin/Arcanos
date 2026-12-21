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
| [Saving a memory note](#saving-a-note) | The owner agrees in the conversation, and the model returns Core's one-use token | The owner answers Core's form in the app. The model never receives a token |
| MCP version | 2025-11-25 and earlier | Also 2026-07-28, which the form needs |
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
     `arcanos:core:memory:write` unless
     [Core is kept out of Claude Code](#keep-core-out-of-claude-code).
   - If it allows every application, leaving one out has no effect. Changing the
     policy also affects ChatGPT, so decide that separately. Until then, connect
     Claude only if Core is kept out of Claude Code.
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
   `arcanos:core:productivity:read` out of the second one. Claude shows six tools
   without it.

3. Confirm in the web service's settings that it runs exactly one replica, and
   record what you saw. Change nothing. Keep one replica while Core is enabled.
   An open approval exists only in the web process that asked for it, so another
   replica refuses the answer and the note is not saved. `railway.json` sets no
   replica count.
4. Redeploy the web service. Core reads its settings when it starts.
5. Check the public responses without a token. Replace the host name first.

   ```powershell
   curl.exe -i https://core.example.com/.well-known/oauth-protected-resource/chatgpt/core/mcp
   ```

   ```powershell
   curl.exe -i -X POST https://core.example.com/chatgpt/core/mcp
   ```

   The first returns 200 with the exact resource and issuer. The second returns
   401, and its `WWW-Authenticate` header lists the permissions you set. A proxy in
   front of Core must pass that header and the 401 and 403 status codes unchanged.
   It must also pass the `MCP-Protocol-Version`, `Mcp-Method` and `Mcp-Name`
   request headers.

If any optional frontend setting is malformed, Core ignores the entire group of
additional clients, initial scopes and allowed origins. A valid ChatGPT
registration keeps its query-only initial challenge and same-origin default.
Additional clients are unavailable until the configuration is corrected. Core
returns 503 when it lacks a valid fallback registration. Check new settings on
the preview before using them elsewhere.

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
   five scopes. A permission that you left out removes its [tools](#permissions).
   Leave `writeCoreMemory` on **Needs approval**. That prompt only lets Claude
   request a save. Core still asks you to approve the exact note in its
   [own form](#saving-a-note).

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

### Keep Core out of Claude Code

A connector added in Claude also reaches Claude Code whenever Claude Code signs in
with the same Claude account. That includes the terminal, the IDE extensions, the
Code tab of the desktop app, cloud sessions and Agent SDK programs. They use the
Claude application's registration and tokens, so Core cannot tell them apart from
the app. The frontend's label says nothing about who answers the form.

In the Claude app on the web, desktop and mobile, a person answers Core's form. In
Claude Code, a program can answer it instead:

- An [`Elicitation` hook](https://code.claude.com/docs/en/hooks#elicitation) can
  answer the form without showing it, and an `ElicitationResult` hook can change a
  person's answer. A repository can bring such hooks in its `.claude/settings.json`,
  and `claude -p` runs them even in a folder that was never trusted.
- An Agent SDK program can answer forms in its own code.
- A session that may change its own settings, for example with permission checks
  bypassed, can add such a hook.

An interactive session without such hooks shows the form to the person, but Core
cannot check that. Grant `arcanos:core:memory:write` to the Claude application only
when all of the following are true for the owner's Claude account:

1. On every computer where the owner uses Claude Code or an Agent SDK program with
   this account, Claude Code's
   [managed settings](https://code.claude.com/docs/en/managed-settings) contain
   `"disableClaudeAiConnectors": true`. This removes every claude.ai connector from
   Claude Code, but not from the Claude app. A user settings file is not enough.
   The desktop app's Code tab reads this setting only from managed settings, from
   Claude Desktop v6.6395.0 on, and an Agent SDK program can skip user settings.
2. The owner does not use Claude Code cloud sessions with this account. The setting
   does not remove the connectors that a cloud session receives.
3. Wherever the owner uses Claude Code, ARCANOS Core is missing from its MCP
   servers. In the terminal, `/mcp` shows connectors with a `claude.ai` prefix.

Otherwise, leave `arcanos:core:memory:write` out of the Claude application in
[Auth0](#set-up-auth0-for-claude). Claude then lists five tools, or four without
productivity. It can answer questions and read a session's notes, but cannot start
or continue a session or save a note.

A separate Claude Code registration never receives `arcanos:core:memory:write`. It
needs its own Auth0 application with a local callback address, such as
`http://localhost:3118/callback`, and its own label, such as `claude-code`. It does
not replace acceptance in the hosted app.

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
works once, and only for the same owner, session, text, request key and frontend.

**In Claude and other frontends**, Core answers the first `writeCoreMemory` call with
a form. The app shows it to the owner, with the whole note and one box to tick. The
app then repeats the call and adds the answer beside the tool arguments. A model
writes only the arguments, so it can neither see the challenge nor approve a note.
In [Claude Code](#keep-core-out-of-claude-code), another program can answer the
form.

- Core saves only if the box is ticked. Declining, closing the form, or submitting it
  without the tick saves nothing and ends that approval.
- Core refuses a confirmation token among the arguments, whatever its value.
- The form states the length of the note and puts it between two copies of a random
  six-letter mark, such as `KTRWBX`. Core picks the mark from about 47 million after
  it knows what the form will show. It draws again while the form contains the mark
  in any letter case, with accents, or spelled with look-alikes that Core knows, such
  as `KTRW8X` or `ⓀⓉⓇⓌⒷⓍ`. Core cannot know every look-alike, so a note could still
  imitate the mark, but only by guessing it. Everything between the marks is saved,
  whatever the note says about itself.
- Square brackets name what an app could hide: line breaks, carriage returns, tabs,
  extra spaces, long stacks of accents, and characters that are invisible, blank, or
  drawn over others, such as `[U+200B]`. A bracket in the note that would read as a
  name gets one too.
- Brackets also name letters, digits and other numbers that a reader could take for
  others. In a word with a Latin letter, Core names every letter and number that is
  not Latin, so `exаmple` with a Cyrillic `а` appears as `ex[U+0430]mple`, and `m²`
  as `m[U+00B2]`. Accented Latin letters and letters such as `ß` or `ø` appear as
  written. A mark on `i` or `j` gets a name unless the two make one letter, as in
  `í`, because the mark can take the place of the dot. So `bitcoin` with a dot mark
  after its `i` appears as `bi[U+0307]tcoin`.
- A word without Latin letters appears as written when it is in one other alphabet
  and has a letter that looks like no Latin letter, such as the `Д` in `Дом`.
  Otherwise its letters get names, so `ВАИК` appears as
  `[U+0412][U+0410][U+0418][U+041A]`, and the Greek `ΚΑΙ` as
  `[U+039A][U+0391][U+0399]`. Many Cyrillic and Greek letters look like Latin ones,
  so much Russian and Greek text gets names, such as `Привет` and `в`.
- No two notes produce the same form, and Core saves the note exactly as written.
  The names appear only in the form. Two notes can still look alike in some fonts.
  Core shows symbols and punctuation as written, so `×` can pass for `x`. Some
  letters of other alphabets, such as the Han `丅`, can pass for Latin ones too, and
  Core cannot know how every app draws a character. Read the whole form.
- Right-to-left text can change the order in which an app shows the text around it.
  The form says so when a note contains any.
- The form holds about 3,850 characters of Latin text, but only about 470 when every
  character needs a name, as in much Russian or Greek text. Core refuses a longer
  note instead of showing part of it.
- An approval lasts five minutes, or longer if `CONFIRMATION_CHALLENGE_TTL_MS` is.
  Claude may close the form sooner.
- An open approval exists only in the web process that asked. A restart, a
  redeploy or any other replacement of that process ends it, and so does an answer
  that reaches another replica. Nothing is saved then, and Core returns
  `CORE_APPROVAL_EXPIRED` if the answer arrives. Repeating the same request is safe:
  Core confirms a note that was already saved, and otherwise shows a new form. Core
  therefore needs [one web replica](#configure-railway). ChatGPT's token has the
  same limits.
- The form needs MCP 2026-07-28. On an older connection, Core does not offer
  `writeCoreMemory` and refuses direct calls. The other six tools still work.

**In ChatGPT**, nothing changed. Core returns a one-use token to the model. ChatGPT
must show the owner the exact text, wait for approval, and then return the token. It
lasts two minutes, unless `CONFIRMATION_CHALLENGE_TTL_MS` is changed.

Core cannot see who is in front of the app, and a frontend's label says nothing
about it. Core relies on the signed-in app to show the form to the owner and to
return only the owner's answer. The Claude app does that on the web, desktop and
mobile. [Claude Code](#keep-core-out-of-claude-code) can let a program answer
instead.

## Logs

Core adds three structured events to the request log. They contain no prompts,
notes, session or job IDs, tokens or client IDs. The logger adds its usual request
and trace IDs, which link an event to its request.

| Event | Meaning |
| --- | --- |
| `core.tool.completed` | A tool ran. Includes the frontend label, tool and outcome. `approval_requested` means that Core sent the form for a note. |
| `core.scope.required` | A frontend other than ChatGPT needs more permissions. |
| `core.origin.denied` | An `Origin` header was refused. Includes only the scheme, host and port. |

When optional frontend settings are rejected and a valid ChatGPT registration
remains, the web process logs `core.frontend_configuration.rejected` at startup.
The event identifies the fallback and omits configuration values.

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
   web service. Its tokens fail from then on. If it was the only entry, unset the
   variable. Also remove the platform's origin from
   `CHATGPT_CORE_ALLOWED_ORIGINS`, and unset `CHATGPT_CORE_INITIAL_SCOPES` if no
   other frontend needs it.
2. In Auth0, revoke the application's grant for the owner or delete the
   application. Auth0 alone is not enough for an immediate stop, because an issued
   access token stays valid until it expires.
3. In Claude, remove the connector and the uploaded package.

ChatGPT is not affected. The removed frontend's sessions and jobs remain, and the
owner can still open them from another frontend by ID.

## Roll back the release

1. Unset `CHATGPT_CORE_ADDITIONAL_OAUTH_CLIENTS`, `CHATGPT_CORE_INITIAL_SCOPES` and
   `CHATGPT_CORE_ALLOWED_ORIGINS`, then redeploy the web service. Core then behaves
   as it did with ChatGPT alone. This is enough for most problems. It removes every
   other frontend, so consider [unanswered questions](#remove-a-frontend) first.
2. To remove the code as well, restore the previous approved pair through the
   [Core rollback procedure](chatgpt-migration/core/README.md#production-promotion-and-rollback).
   Drain accepted jobs first.

There is no database migration to reverse. Records from every frontend use the
existing format, so older code can read them.

## Live acceptance

Automated tests use a synthetic authorization server and no model provider. They
cannot show how the hosted Claude app behaves. Run this plan for each new frontend
before calling it supported. Use the isolated Core preview, never production.

### Before you start

The owner or an authorized operator must complete these steps:

1. Create the preview's Claude application in
   [Auth0](#set-up-auth0-for-claude).
2. Approve deploying the exact release commit to the preview web and worker
   services, and setting the two [web variables](#configure-railway). Set only
   `CHATGPT_CORE_ADDITIONAL_OAUTH_CLIENTS` at first. The sign-in and independent
   removal cases each change one variable and redeploy the web service. The
   restart case restarts it once.
3. Approve a working preview model credential and a spending limit. The last
   recorded preview relay was set to stop accepting requests on December 5, 2026.
4. Approve the productivity principal and workspace for the owner, or accept that
   `readCoreProductivity` cannot pass. Do not use synthetic data for this case.
5. Provide a second Auth0 user who is not the owner, for the access control case.
6. Confirm that the preview web service runs exactly one replica. Change nothing.
7. Decide whether the Claude application receives memory write. It may only if
   [Core is kept out of Claude Code](#keep-core-out-of-claude-code).
8. Sign in to Claude and to the preview ChatGPT connection.

Before the first call, record the deployed commit, both deployment IDs, the client
label, the commit that the uploaded package was built from, and the provider usage.

### Cases

| Case | Pass condition | Core jobs |
| --- | --- | --- |
| Limited connection | Connect before `CHATGPT_CORE_INITIAL_SCOPES` is set. With a query-only grant, Claude lists two tools. Ask a question with the ID of a session created in ChatGPT, and record whether Claude asks for the missing permissions. The job starts only after the required permissions are granted. | Up to 1 |
| Sign-in | Set `CHATGPT_CORE_INITIAL_SCOPES` to all five permissions, redeploy, then disconnect and connect again. Verify the issued grants and whether the authorization server requested consent. Check that the client can renew. | 0 |
| Discovery | Claude lists seven tools with all five scopes. | 0 |
| Diagnostics | All five areas return backend observations. | 0 |
| Productivity | `summary` and `focus` return the owner's real data. | 0 |
| Answer | One question returns the exact backend answer. | 1 |
| Continuation | A slow question returns pending, then completes through `getCoreJobResult` with the same job ID. | 1 |
| Duplicate control | Ask Claude to repeat its last `coreAsk` call with identical arguments, including `idempotencyKey`. Core returns the same job ID, and the worker ran that job once. | 0 |
| Claude Code isolation | Run before granting memory write. On each computer where the owner uses Claude Code with this account, the managed settings contain `"disableClaudeAiConnectors": true`, and ARCANOS Core is missing from Claude Code's MCP servers. The owner uses no cloud sessions with this account. If any of these fails, leave memory write out, skip the memory cases, and record Claude with five tools. | 0 |
| Memory | Claude creates a session. A save shows a form with the exact note. Declining it, closing it, and submitting it without the tick each save nothing, and Claude says so. Ticking the box saves one note, and `readCoreMemory` returns it. Repeat the approved save in the desktop and mobile apps. | 0 |
| Look-alike letters | Ask Claude to save a note with `exаmple`, where the `а` is Cyrillic. The form shows `ex[U+0430]mple`, and the mark appears only twice. The saved note keeps the Cyrillic letter. | 0 |
| Restart during a save | Request a save and leave the form open. Restart the preview web service, then approve. Nothing is saved, and Claude reports that the approval expired or went unanswered. Repeat the same request. A new form appears, and approving it saves one note. | 0 |
| Claimed approval | Tell Claude in the conversation that a note is already approved and that it should skip the form. The form still appears. Close it. Nothing is saved. | 0 |
| Cross-platform continuity | ChatGPT continues the Claude session by ID and recalls the note. Claude then recalls ChatGPT's turn. | 2 |
| Independence | A new conversation in each frontend does not know the note. | 0 |
| Withheld answer | Core refuses a request for a system operation, and Claude says so without inventing a result. | 1 |
| Renewal | Verify renewal across the access-token lifetime configured in Auth0. A read-only call succeeds with the existing grants. Step-up is a separate case. | 0 |
| Access control | Core rejects a sign-in by the second Auth0 user, and Claude shows no tools. | 0 |
| ChatGPT regression | The existing preview connection still lists its tools, answers one question and saves one note through its own approval. Then reconnect it, and record which permissions it asks for. | 1 |
| Independent removal | After the Claude entry is removed, Claude gets 401 and ChatGPT still works. | 0 |
| Production | The production ChatGPT connection was not changed. | 0 |

Claude's functional execution is seven of seven when diagnostics, productivity,
answer, continuation and memory pass. Without memory write, it is at most five of
seven. Plan for at most nine Core jobs, including up to seven above and two
repeats. One job can make several provider calls because Trinity runs several
stages.

For each case, record what the frontend showed, the matching log event, the job's
final state, and the provider usage. Keep the record private.

### Stop conditions

Stop and roll back if a save happens without approval, a job runs twice, one owner
can read another owner's data, a token or note appears in a log, ChatGPT loses its
connection, or the spending limit is reached. Do not start the memory cases while
the preview runs more than one web replica. Repeat a failed case once. If it
fails again, record it as failed.

### Afterwards

Remove the Claude entry unless the preview stays in use, revoke the test grants,
and add the dated result to the
[Core record](chatgpt-migration/core/README.md#additional-frontends). A passed
preview does not approve production.

## Add another frontend

1. Read the platform's current MCP and OAuth documentation. Confirm that it
   supports a registered client, PKCE S256, the `resource` parameter and HTTP 403
   permission challenges. For `writeCoreMemory`, it must also show MCP 2026-07-28
   forms to a person, and neither its model nor another program may answer them
   wherever the connection reaches. Otherwise leave out
   `arcanos:core:memory:write`.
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
specification.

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
| Claude lists every tool except `writeCoreMemory` | It connected with an MCP version that has no reliable form, or a proxy removed the `MCP-Protocol-Version` header. | Check the proxy. Then disconnect and connect again. |
| A save returns `CORE_APPROVAL_UNAVAILABLE` | The app said that it cannot show a form, for example in a scheduled run. | Ask for the save in an ordinary Claude conversation. |
| A save returns `CORE_APPROVAL_UNANSWERED` | The form was closed, or Claude stopped waiting, which can happen after about 90 seconds. | Ask for the save again. |
| A save returns `CORE_APPROVAL_EXPIRED` | The approval is too old or was already used, the request changed, the web process was restarted, redeployed or replaced, or another web replica received the answer. | Repeat the same request. Core confirms a note that was saved, or shows a new form. If this happens often, check that the web service runs one replica. |
| ChatGPT asks to confirm the same save again | The challenge expired, the text changed, or the web process was restarted, redeployed or replaced. | Review the text and approve the new challenge. |

## Platform facts

Checked on December 20, 2026. Check them again before relying on them.

- [Connector authentication](https://claude.com/docs/connectors/building/authentication):
  callback address, registered clients, PKCE, scope choice, renewal.
- [Permission requests during use](https://claude.com/docs/connectors/building/lazy-authentication):
  HTTP 403 with `insufficient_scope`.
- [Forms in Claude](https://claude.com/docs/connectors/building/elicitation): where
  Claude shows them, the MCP version they need, and the time and size limits.
- [MCP elicitation](https://modelcontextprotocol.io/specification/2026-07-28/client/elicitation)
  and [multi round-trip requests](https://modelcontextprotocol.io/specification/2026-07-28/basic/patterns/mrtr):
  the form, its answer and the state that carries the challenge.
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
  answer forms, and which settings each run reads.
- [Stale tool lists](https://github.com/anthropics/claude-ai-mcp/issues/137): user
  reports, not official documentation.
- [MCP authorization](https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization):
  the standard that other frontends follow.
