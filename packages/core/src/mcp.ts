import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Gate } from './gate.js';
import type { Actor } from './types.js';

/** Turns any error into `{ status, error }`. Understands HumanGateError, Nest's HttpException and objects with `status`. */
export function toErrorPayload(e: unknown): { status: number; error: unknown } {
  const any = e as { status?: unknown; getStatus?: () => number; getResponse?: () => unknown; message?: string };
  const status = typeof any?.getStatus === 'function' ? any.getStatus() : typeof any?.status === 'number' ? any.status : 500;
  if (status >= 500) return { status, error: 'Internal error' };
  return { status, error: typeof any?.getResponse === 'function' ? any.getResponse() : (any?.message ?? 'Error') };
}

export interface McpServerInfo {
  name: string;
  version: string;
}

/**
 * An MCP server with only the tools this actor can use.
 * Business errors come back as tool results with `isError`, so the agent can read and fix them.
 */
export function createMcpServer(gate: Gate, actor: Actor, info: McpServerInfo, onInternalError?: (tool: string, err: unknown) => void): McpServer {
  const server = new McpServer(info);
  for (const t of gate.visibleTools(actor)) {
    const handler = async (args: unknown) => {
      try {
        const r = await gate.call(actor, t.name, args);
        const payload = r.status === 'executed' ? r.result : { status: r.status, proposal_id: r.proposalId, message: r.message };
        return { content: [{ type: 'text' as const, text: JSON.stringify(payload ?? null) }] };
      } catch (e) {
        const p = toErrorPayload(e);
        if (p.status >= 500) onInternalError?.(t.name, e);
        return { isError: true, content: [{ type: 'text' as const, text: JSON.stringify(p) }] };
      }
    };
    server.registerTool(t.name, { description: t.description, ...(t.input && { inputSchema: t.input }) }, handler as any);
  }
  return server;
}

/**
 * Stateless Streamable HTTP: one server and one transport per request.
 * Works with Express, Fastify (`req.raw`, `reply.raw`) or plain node:http.
 */
export async function handleMcpRequest(
  gate: Gate,
  actor: Actor,
  req: IncomingMessage,
  res: ServerResponse,
  body: unknown,
  info: McpServerInfo = { name: 'humangate', version: '0.1.0' },
  onInternalError?: (tool: string, err: unknown) => void,
) {
  const server = createMcpServer(gate, actor, info, onInternalError);
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.on('close', () => {
    void transport.close();
    void server.close();
  });
  await server.connect(transport);
  await transport.handleRequest(req, res, body);
}
