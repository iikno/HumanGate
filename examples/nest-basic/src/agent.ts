import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const step = (n: number, text: string) => console.log(`\n[${n}] ${text}`);
const json = (r: unknown) => JSON.parse((r as { content: { text: string }[] }).content[0]!.text);

/** Plays an AI agent (MCP client) and, at step 4, the person who reviews its proposal. */
export async function runAgent(baseUrl: string, secret: string) {
  const client = new Client({ name: 'demo-agent', version: '0.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), { requestInit: { headers: { authorization: `Bearer ${secret}` } } }));

  step(1, `AGENT   tools/list  (key ${secret.slice(0, 7)}…)`);
  console.log('        sees:', (await client.listTools()).tools.map((t) => t.name).join(', '));

  step(2, 'AGENT   orders_list  (safe, runs now)');
  const orders = json(await client.callTool({ name: 'orders_list', arguments: {} })) as { id: string; customer: string; total: number }[];
  console.log('        ->', orders.map((o) => `${o.id} ${o.customer} $${o.total}`).join(', '));

  step(3, 'AGENT   refund_issue { orderId: "ord_1002" }  (risky)');
  const pending = json(await client.callTool({ name: 'refund_issue', arguments: { orderId: 'ord_1002' } }));
  console.log(`        -> status: ${pending.status}   proposal_id: ${pending.proposal_id}`);

  step(4, 'HUMAN   alice approves  POST /proposals/:id/approve');
  const res = await fetch(`${baseUrl}/proposals/${pending.proposal_id}/approve`, { method: 'POST', headers: { 'x-user': 'alice' } });
  const decided = (await res.json()) as { status: string; result?: { refunded: string; amount: number; by: string; approvedBy: string } };
  const r = decided.result;
  console.log(`        -> ${res.status} ${decided.status}  refunded ${r?.refunded}, ran as ${r?.by}, approved by ${r?.approvedBy}`);

  step(5, 'AUDIT   GET /audit');
  const events = (await (await fetch(`${baseUrl}/audit`)).json()) as { action: string; actor: { type: string; id: string }; tool: string }[];
  for (const e of events) console.log(`        ${e.action.padEnd(17)} ${e.actor.type.padEnd(5)} ${e.actor.id.padEnd(14)} ${e.tool}`);

  await client.close();
  return { pending, decided, events };
}

// Standalone: `pnpm start` in one terminal, then `HG_KEY=<secret it printed> pnpm agent` in another.
if (process.argv[1]?.endsWith('agent.js')) {
  const key = process.env.HG_KEY;
  if (!key) throw new Error('Set HG_KEY to the secret printed by `pnpm start`.');
  await runAgent(process.env.HG_URL ?? 'http://localhost:3000', key);
}
