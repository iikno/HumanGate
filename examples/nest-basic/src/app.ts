import 'reflect-metadata';
import { Controller, Get, Headers, Injectable, Module, Param, Post } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { z } from 'zod';
import {
  AgentTool, HumanGateError, HumanGateModule, InjectGate, MemoryApprovalStore, MemoryAuditSink, RequiresApproval,
  generateApiKey, type Actor, type AgentKey, type Gate, type ToolContext,
} from '@iikno/humangate-nestjs';

// --- Your domain: a tiny in-memory orders service -------------------------------------------------------------
const orders = [
  { id: 'ord_1001', customer: 'Ada', total: 42, refunded: false },
  { id: 'ord_1002', customer: 'Linus', total: 180, refunded: false },
];

@Injectable()
class OrdersService {
  // Safe, read-only: runs immediately.
  @AgentTool({ name: 'orders_list', description: 'List recent orders', permission: 'orders.read' })
  list() {
    return orders;
  }

  // Risky: never runs on the agent's call. It becomes a PENDING proposal until a person approves it.
  @AgentTool({
    name: 'refund_issue',
    description: 'Refund an order',
    permission: 'refunds.issue',
    input: z.object({ orderId: z.string() }),
  })
  @RequiresApproval()
  refund({ orderId }: { orderId: string }, ctx: ToolContext) {
    const order = orders.find((o) => o.id === orderId);
    if (!order) throw new HumanGateError('Order not found', 404, 'order_not_found');
    order.refunded = true;
    return { refunded: order.id, amount: order.total, by: ctx.actor.id, approvedBy: ctx.approval?.approvedBy.id };
  }
}

// --- Roles: one function that humangate calls everywhere -------------------------------------------------------
const rolePermissions: Record<string, string[]> = {
  'support-bot': ['orders.read', 'refunds.issue'], // the agent may *propose* refunds
  admin: ['orders.read', 'refunds.issue'], // a person with this permission may approve them
};

// --- Agent key: seeded at boot. The secret is shown once; only its hash is stored. ----------------------------
export const agentKey = generateApiKey();
const keys: Record<string, AgentKey> = {
  [agentKey.hash]: { id: 'support-bot-1', role: 'support-bot', tenantId: 'acme', createdBy: 'alice' },
};

export const audit = new MemoryAuditSink();

// --- Your endpoints for people ---------------------------------------------------------------------------------
// humangate does not authenticate people. This `x-user` header is a FAKE stand-in: replace it with your real auth.
const human = (user?: string): Actor => {
  if (!user) throw new HumanGateError('Send an x-user header (fake auth, replace with yours)', 401, 'unauthenticated');
  return { type: 'human', id: user, role: 'admin', tenantId: 'acme' };
};

@Controller()
class ReviewController {
  constructor(@InjectGate() private readonly gate: Gate) {}

  @Get('proposals') pending(@Headers('x-user') user?: string) { return this.gate.pending(human(user)); }
  @Post('proposals/:id/approve') approve(@Param('id') id: string, @Headers('x-user') user?: string) { return this.gate.approve(id, human(user)); }
  @Post('proposals/:id/reject') reject(@Param('id') id: string, @Headers('x-user') user?: string) { return this.gate.reject(id, human(user), 'rejected from the example'); }
  @Get('audit') events() { return audit.events; }
}

@Module({
  imports: [
    HumanGateModule.forRoot({
      keyStore: { findByHash: async (hash) => keys[hash] ?? null },
      can: (role, permission) => rolePermissions[role]?.includes(permission) ?? false,
      approvals: new MemoryApprovalStore(), // demo only: use a persistent store in production
      audit,
      server: { name: 'nest-basic', version: '0.0.0' },
    }),
  ],
  controllers: [ReviewController],
  providers: [OrdersService],
})
class AppModule {}

/** Starts the app on `port` (0 = any free port) and returns it with its base URL. */
export async function startApp(port = 0) {
  const app = await NestFactory.create(AppModule, { logger: false });
  await app.listen(port);
  return { app, url: (await app.getUrl()).replace('[::1]', 'localhost') };
}
