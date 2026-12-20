# ARCANOS Core frontend package

One set of instructions serves every frontend. Each platform adds only its own
manifest and its own OAuth registration.

| File | Purpose |
| --- | --- |
| [`skills/arcanos-core/SKILL.md`](skills/arcanos-core/SKILL.md) | The only source of ARCANOS Core instructions. Edit behavior here. |
| [`plugin.json`](plugin.json) | Portable manifest for the private ChatGPT plugin. |
| [`.claude-plugin/plugin.json`](.claude-plugin/plugin.json) | Claude manifest for the same folder. |
| [`connection.requirements.json`](connection.requirements.json) | Connector settings without deployment values. A test fails when its paths, scopes, tools, sign-in rules or save approval change. |

Keep the deployment origin, OAuth client IDs, owner subject and tokens out of
this folder.

## Build the Claude upload

Run from the repository root on the approved commit. `git archive` includes only
committed files, and the first option keeps line endings identical on every
platform.

```powershell
git -c core.autocrlf=false archive --format=zip --output=arcanos-core-plugin.zip HEAD:integrations/arcanos-core .claude-plugin skills
```

If the account offers only a skill upload, build the skill by itself:

```powershell
git -c core.autocrlf=false archive --format=zip --output=arcanos-core-skill.zip HEAD:integrations/arcanos-core/skills arcanos-core
```

Neither file contains the connector. The deployment address and OAuth client ID are
private, so the owner enters them in Claude. Add the connector and upload the
package by following
[Core frontends](../../docs/CORE_FRONTENDS.md#install-claude).

## Change the instructions

1. Edit `SKILL.md`.
2. Run the package test from the repository root:

   ```powershell
   node scripts/run-jest.mjs --runTestsByPath tests/core-frontend-package.test.ts --coverage=false --runInBand
   ```

3. Publish the new package to each installed frontend. Installed copies do not
   update themselves.
