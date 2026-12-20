import { readFileSync, readdirSync, statSync } from 'node:fs';
import { describe, expect, it } from '@jest/globals';
import {
  CORE_MCP_PATH, CORE_METADATA_PATH, CORE_QUERY_SCOPE, CORE_SCOPES, coreMcpTools,
} from '@shared/chatgpt/coreMcpContract.js';

const root = new URL('../integrations/arcanos-core/', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8').replaceAll('\r\n', '\n');
const files = readdirSync(root, { recursive: true, encoding: 'utf8' }).map(path => path.replaceAll('\\', '/'))
  .filter(path => statSync(new URL(path, root)).isFile()).sort();
const skill = read('skills/arcanos-core/SKILL.md');
const toolNames = coreMcpTools.map(tool => tool.name);

describe('portable Core package', () => {
  it('keeps one instruction source beside both platform manifests', () => {
    expect(files).toEqual([
      '.claude-plugin/plugin.json', 'README.md', 'connection.requirements.json', 'plugin.json', 'skills/arcanos-core/SKILL.md',
    ]);
    const [chatGpt, claude] = [JSON.parse(read('plugin.json')), JSON.parse(read('.claude-plugin/plugin.json'))];
    expect(claude).toMatchObject({ name: chatGpt.name, version: chatGpt.version, repository: chatGpt.repository });
    expect(claude.name).toBe('arcanos-core');
  });

  it('meets the published skill format of both platforms', () => {
    const [, header, body] = /^---\n([\s\S]*?)\n---\n([\s\S]+)$/.exec(skill) ?? [];
    const fields = Object.fromEntries(header.split('\n').map(line => [line.slice(0, line.indexOf(':')), line.slice(line.indexOf(':') + 2)]));
    expect(Object.keys(fields)).toEqual(['name', 'description']);
    expect(fields.name).toBe('arcanos-core');
    expect(fields.name).toMatch(/^[a-z0-9-]{1,64}$/);
    expect(fields.name).not.toMatch(/claude|anthropic/);
    expect(fields.description.length).toBeLessThanOrEqual(1_024);
    expect(fields.description).not.toMatch(/[<>$]|: /);
    expect(body.split('\n').length).toBeLessThan(500);
  });

  it('routes exactly the registered tools and stays neutral about the host', () => {
    const referenced = new Set([...skill.matchAll(/`((?:core|get|start|read|write|inspect)[A-Z]\w+)`/g)].map(([, name]) => name));
    expect([...referenced].sort()).toEqual([...toolNames].sort());
    expect(skill).not.toMatch(/ChatGPT|OpenAI|Claude|Anthropic/);
  });

  it('keeps the rules that protect the owner when the backend cannot', () => {
    for (const rule of [
      'report one only when a Core tool returned it',
      'Do not fill the gap with your own answer',
      'show the user the proposed save and wait for their approval',
      'Only the user can approve a note',
      'Do not ask for approval in the conversation as well, answer for the user, or say that they approved',
      'Keep conversations separate by default, including between frontends',
      'A result read never requires another generation request',
    ]) expect(skill).toContain(rule);
  });

  it('describes the connection that the server implements', () => {
    const record = JSON.parse(read('connection.requirements.json'));
    expect(record).toMatchObject({
      accountModel: 'single_owner',
      resource: { path: CORE_MCP_PATH, protectedResourceMetadataPath: CORE_METADATA_PATH, transport: 'streamable_http' },
      oauth: {
        flow: 'authorization_code', codeChallengeMethod: 'S256', accessTokenType: 'at+jwt', baseScope: CORE_QUERY_SCOPE,
        capabilityScopes: CORE_SCOPES, renewalScope: 'offline_access', renewalScopeGrantsCapability: false,
      },
      toolNames,
      frontends: {
        chatgpt: { authorizationChallenge: 'tool_result_metadata', memorySaveApproval: 'confirmation_token' },
        claude: {
          authorizationChallenge: 'http_403_insufficient_scope', clientRegistration: 'pre_registered_public_client',
          memorySaveApproval: 'elicitation_form', memorySaveProtocolVersion: '2026-07-28',
          connector: { redirectUris: ['https://claude.ai/api/mcp/auth_callback'], keepApprovalFor: ['writeCoreMemory'] },
        },
      },
    });
    const documented = readFileSync(new URL('../docs/CONFIGURATION.md', import.meta.url), 'utf8');
    const example = readFileSync(new URL('../.env.example', import.meta.url), 'utf8');
    for (const { clientSetting } of Object.values(record.frontends) as { clientSetting: string }[]) {
      expect(documented).toContain(`\`${clientSetting}\``);
      expect(example).toContain(`${clientSetting}=`);
    }
  });

  it('contains no deployment value', () => {
    for (const file of files) {
      const origins = [...read(file).matchAll(/https?:\/\/[^/\s"')]+/g)].map(([origin]) => origin);
      expect([file, origins.filter(origin => !['https://github.com', 'https://claude.ai', 'https://agent-plugins.org'].includes(origin))])
        .toEqual([file, []]);
      expect(read(file)).not.toMatch(/auth0|railway\.app|\b(?=[A-Za-z]*\d)(?=\d*[A-Za-z])[A-Za-z0-9]{32}\b|eyJ[\w-]+\./i);
    }
  });
});
