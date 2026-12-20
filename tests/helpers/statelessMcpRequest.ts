const version = '2026-07-28';

/** One self-contained MCP 2026-07-28 request, with the headers that its client has to mirror. */
export function statelessMcpRequest(
  method: string, params: Record<string, unknown> = {}, capabilities: unknown = { elicitation: { form: {} } },
) {
  return {
    headers: {
      'MCP-Protocol-Version': version, 'Mcp-Method': method, ...(typeof params.name === 'string' ? { 'Mcp-Name': params.name } : {}),
    },
    body: { jsonrpc: '2.0', id: 4, method, params: { ...params, _meta: {
      'io.modelcontextprotocol/protocolVersion': version,
      'io.modelcontextprotocol/clientInfo': { name: 'core-fixture', version: '1.0.0' },
      'io.modelcontextprotocol/clientCapabilities': capabilities,
    } } },
  };
}
