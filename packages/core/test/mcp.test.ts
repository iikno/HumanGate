import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { z } from 'zod';
import { MemoryApprovalStore, MemoryAuditSink, createGate, defineTool, type Actor } from '../src/index.js';
import { handleMcpRequest } from '../src/mcp.js';

const sent: string[] = [];
const audit = new MemoryAuditSink();
const gate = createGate({
  audit,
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

const post = (role: string, body: unknown) =>
  fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'x-role': role, 'mcp-protocol-version': '2025-06-18' },
    body: JSON.stringify(body),
  });
const rpc = async (role: string, method: string, params?: unknown) => (await (await post(role, { jsonrpc: '2.0', id: 1, method, params })).json()) as any;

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

it('a denied tool answers 403 with the library error payload and is audited', async () => {
  audit.events.length = 0;
  const r = await post('VIEWER', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'send', arguments: { text: 'x' } } });
  expect(r.status).toBe(403);
  expect(await r.json()).toEqual({ status: 403, error: 'Role VIEWER cannot use send' });
  expect(audit.events).toMatchObject([{ action: 'tool.denied', tool: 'send', actor: { id: 'k1' } }]);
  expect(sent).toEqual([]);
});

it('a batch containing a denied call is refused whole and every denial is audited', async () => {
  audit.events.length = 0;
  const call = (id: number, name: string) => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: { text: 'x' } } });
  const r = await post('VIEWER', [call(1, 'ping'), call(2, 'send'), call(3, 'send')]);
  expect(r.status).toBe(403);
  expect(audit.events.map((e) => e.action)).toEqual(['tool.denied', 'tool.denied']);
  expect(audit.events.some((e) => e.action === 'tool.executed')).toBe(false);
});

it('a tool that does not exist keeps the plain JSON-RPC error and is not audited', async () => {
  audit.events.length = 0;
  const r = await post('VIEWER', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'nope', arguments: {} } });
  expect(r.status).toBe(200);
  expect(audit.events).toEqual([]);
});
