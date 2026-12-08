import 'reflect-metadata';
import { Body, Controller, Injectable, Module, Param, Post, SetMetadata, type CanActivate, type ExecutionContext, type INestApplication } from '@nestjs/common';
import { APP_GUARD, NestFactory, Reflector } from '@nestjs/core';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { z } from 'zod';
import {
  AgentTool, HumanGateModule, InjectGate, MemoryApprovalStore, MemoryAuditSink, MemoryRateLimiter, RequiresApproval,
  generateApiKey, type Actor, type AgentKey, type Gate, type ToolContext,
} from '../src/index.js';

const posts: string[] = [];

@Injectable()
class PostsService {
  @AgentTool({ name: 'posts_list', description: 'List posts', permission: 'posts.read' })
  list() { return posts; }

  @AgentTool({ name: 'post_publish', description: 'Publish a post', permission: 'posts.publish', input: z.object({ text: z.string().min(1) }) })
  @RequiresApproval()
  publish({ text }: { text: string }, ctx: ToolContext) {
    posts.push(`${text} (by ${ctx.actor.id}, approved by ${ctx.approval?.approvedBy.id})`);
    return { ok: true };
  }
}

/** Your own endpoint for people. In a real app it sits behind your user auth guard. */
@Controller('proposals')
@SetMetadata('isPublic', true)
class ProposalsController {
  constructor(@InjectGate() private gate: Gate) {}
  @Post(':id/approve') approve(@Param('id') id: string, @Body() b: { userId: string }) {
    const human: Actor = { type: 'human', id: b.userId, role: 'ADMIN', tenantId: 't1' };
    return this.gate.approve(id, human);
  }
}

/** A typical app-wide auth guard: everything is closed unless marked public. */
@Injectable()
class GlobalAuthGuard implements CanActivate {
  constructor(private reflector: Reflector) {}
  canActivate(ctx: ExecutionContext) { return this.reflector.get<boolean>('isPublic', ctx.getClass()) === true; }
}

@Controller('closed')
class ClosedController {
  @Post() nope() { return 'secret'; }
}

const admin = generateApiKey('acme_');
const viewer = generateApiKey('acme_');
const revoked = generateApiKey('acme_');
const keys: Record<string, AgentKey> = {
  [admin.hash]: { id: 'k-admin', role: 'ADMIN', tenantId: 't1', createdBy: 'u1' },
  [viewer.hash]: { id: 'k-viewer', role: 'VIEWER', tenantId: 't1', createdBy: 'u1' },
  [revoked.hash]: { id: 'k-old', role: 'ADMIN', tenantId: 't1', createdBy: 'u1', revokedAt: new Date() },
};
const audit = new MemoryAuditSink();

let app: INestApplication;
let base = '';
beforeAll(async () => {
  @Module({
    imports: [HumanGateModule.forRoot({
      keyStore: { findByHash: async (h) => keys[h] ?? null },
      can: (role, perm) => role === 'ADMIN' || perm === 'posts.read',
      approvals: new MemoryApprovalStore(),
      audit,
      prefix: 'acme_',
      rateLimiter: new MemoryRateLimiter({ limit: 5 }),
      server: { name: 'test', version: '0.0.0' },
      controllerDecorators: [SetMetadata('isPublic', true)],
    })],
    controllers: [ProposalsController, ClosedController],
    providers: [PostsService, { provide: APP_GUARD, useClass: GlobalAuthGuard }],
  })
  class AppModule {}
  app = await NestFactory.create(AppModule, { logger: false });
  await app.listen(0);
  base = await app.getUrl();
});
afterAll(() => app?.close());

const rpc = async (secret: string | null, method: string, params?: unknown) => {
  const r = await fetch(`${base}/mcp`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18',
      ...(secret && { authorization: `Bearer ${secret}` }),
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  return { status: r.status, headers: r.headers, json: (await r.json().catch(() => null)) as any };
};

it('rejects missing, unknown and revoked keys', async () => {
  expect((await rpc(null, 'tools/list')).status).toBe(401);
  expect((await rpc('acme_nope', 'tools/list')).status).toBe(401);
  expect((await rpc(revoked.secret, 'tools/list')).status).toBe(401);
});

it('discovers @AgentTool methods and filters them by role', async () => {
  expect((await rpc(viewer.secret, 'tools/list')).json.result.tools.map((t: any) => t.name)).toEqual(['posts_list']);
  expect((await rpc(admin.secret, 'tools/list')).json.result.tools.map((t: any) => t.name).sort()).toEqual(['post_publish', 'posts_list']);
});

it('end to end: agent proposes, person approves, then it runs as the agent', async () => {
  const r = await rpc(admin.secret, 'tools/call', { name: 'post_publish', arguments: { text: 'Hola mundo' } });
  const pending = JSON.parse(r.json.result.content[0].text);
  expect(pending.status).toBe('pending_approval');
  expect(posts).toEqual([]);

  const ok = await fetch(`${base}/proposals/${pending.proposal_id}/approve`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ userId: 'u9' }) });
  expect(ok.status).toBe(201);
  expect(await ok.json()).toMatchObject({ status: 'EXECUTED' });
  expect(posts).toEqual(['Hola mundo (by k-admin, approved by u9)']);
  expect(audit.events.map((e) => e.action)).toEqual(expect.arrayContaining(['proposal.created', 'proposal.approved', 'tool.executed']));
});

it('rate limits per key with Retry-After', async () => {
  let last = await rpc(viewer.secret, 'tools/list');
  for (let i = 0; i < 5 && last.status !== 429; i++) last = await rpc(viewer.secret, 'tools/list');
  expect(last.status).toBe(429);
  expect(Number(last.headers.get('retry-after'))).toBeGreaterThan(0);
});

it('controllerDecorators let /mcp through an app-wide guard that closes everything else', async () => {
  expect((await fetch(`${base}/closed`, { method: 'POST' })).status).toBe(403);
  expect((await rpc(admin.secret, 'tools/list')).status).toBe(200);
});
