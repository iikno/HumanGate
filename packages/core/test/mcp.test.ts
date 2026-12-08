import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { z } from 'zod';
import { MemoryApprovalStore, createGate, defineTool, type Actor } from '../src/index.js';
import { handleMcpRequest } from '../src/mcp.js';

const sent: string[] = [];
const gate = createGate({
  can: (role, perm) => role === 'ADMIN' || perm === 'read',
  approvals: new MemoryApprovalStore(),
  tools: [
    defineTool({ name: 'ping', description: 'Ping', permission: 'read', run: () => 'pong' }),
    defineTool({ name: 'send', description: 'Send', permission: 'write', requiresApproval: true, input: z.object({ text: z.string() }), run: ({ text }) => sent.push(text) }),
  ],
});

let server: Server;
let url = '';
beforeAll(async () => {
  server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const role = String(req.headers['x-role'] ?? 'VIEWER');
    const actor: Actor = { type: 'agent', id: 'k1', role, tenantId: 't1' };
    await handleMcpRequest(gate, actor, req, res, JSON.parse(Buffer.concat(chunks).toString() || 'null'));
  });
  await new Promise<void>((r) => server.listen(0, r));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

const rpc = async (role: string, method: string, params?: unknown) => {
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'x-role': role, 'mcp-protocol-version': '2025-06-18' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  return (await r.json()) as any;
};

it('lists only the tools the role can use', async () => {
  expect((await rpc('VIEWER', 'tools/list')).result.tools.map((t: any) => t.name)).toEqual(['ping']);
  expect((await rpc('ADMIN', 'tools/list')).result.tools.map((t: any) => t.name)).toEqual(['ping', 'send']);
});

it('gated tools answer "pending_approval" and do not run', async () => {
  const r = await rpc('ADMIN', 'tools/call', { name: 'send', arguments: { text: 'hola' } });
  const body = JSON.parse(r.result.content[0].text);
  expect(body).toMatchObject({ status: 'pending_approval' });
  expect(body.proposal_id).toBeTypeOf('string');
  expect(sent).toEqual([]);
});

it('plain tools run', async () => {
  const r = await rpc('VIEWER', 'tools/call', { name: 'ping', arguments: {} });
  expect(JSON.parse(r.result.content[0].text)).toBe('pong');
});
