import { beforeAll, expect, it } from 'vitest';
import { api, env } from '../../src';

const endpoint = process.env.ESCALATED_CONFORMANCE_MCP_PATH ?? '/mcp';
const token = process.env.ESCALATED_CONFORMANCE_MCP_TOKEN;
const initialization = {
  protocolVersion: '2025-06-18',
  clientInfo: { name: 'conformance', version: '1' },
  capabilities: {},
};

beforeAll(() => {
  if (!token || token === env().agentToken) throw new Error('Provide a separate MCP-only agent token.');
  if (!/^\/[a-zA-Z0-9_/-]+$/.test(endpoint)) throw new Error('Use a path relative to the staff API.');
});

async function rpc(method: string, params: object = {}) {
  const response = await api('POST', endpoint, {
    token, body: { jsonrpc: '2.0', id: 9, method, params },
  });
  expect(response.status).toBe(200);
  expect(response.json).toMatchObject({ id: 9, jsonrpc: '2.0' });
  expect(response.json).not.toHaveProperty('error');
  return response.json.result;
}

it('requires a bearer token and keeps a connection out of staff REST', async () => {
  const anon = await api('POST', endpoint, {
    token: null, body: { jsonrpc: '2.0', id: 8, method: 'initialize', params: initialization },
  });
  expect(anon.status).toBe(401);
  expect([401, 403]).toContain((await api('GET', '/tickets', { token })).status);
  expect((await api('GET', '/tickets')).status).toBe(200);
});

it('negotiates a supported protocol with tools', async () => {
  const result = await rpc('initialize', initialization);
  expect(result.protocolVersion).toBe(initialization.protocolVersion);
  expect(result.capabilities.tools).toBeDefined();
  expect(result.serverInfo.name).toBeTruthy();
});

it('offers staff tools with object schemas and keeps customer replies off', async () => {
  const { tools } = await rpc('tools/list');
  const names = tools.map((tool: { name: string }) => tool.name);
  expect(names).toEqual(expect.arrayContaining([
    'list_tickets', 'get_ticket', 'search_knowledge_base', 'list_canned_responses',
    'add_internal_note', 'update_ticket',
  ]));
  expect(names).not.toContain('reply_to_customer');
  for (const tool of tools) expect(tool.inputSchema.type).toBe('object');
});

it('returns a ticket visible in staff REST and includes its opening message', async () => {
  const listed = await rpc('tools/call', { name: 'list_tickets', arguments: {} });
  expect(listed.isError).toBe(false);
  const { reference, subject } = listed.structuredContent.tickets[0];
  expect(reference).toBeTruthy();
  const rest = await api('GET', '/tickets/' + encodeURIComponent(reference));
  expect(rest.status).toBe(200);
  expect(rest.json.data).toMatchObject({ reference, subject });
  const detail = await rpc('tools/call', { name: 'get_ticket', arguments: { reference } });
  expect(detail.isError).toBe(false);
  expect(detail.structuredContent).toMatchObject({ reference, subject });
  const first = detail.structuredContent.messages[0];
  expect(first.type).toBe('message');
  expect(first.body).toBeTruthy();
});

it('refuses a disabled reply even for a direct tool call', async () => {
  const result = await rpc('tools/call', {
    name: 'reply_to_customer', arguments: { reference: 'MISSING-000', body: 'Disabled' },
  });
  expect(result.isError).toBe(true);
  expect(result.content[0].text).toMatch(/disabled|not enabled|turned off|not allowed|not available/i);
});
