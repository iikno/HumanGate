import 'reflect-metadata';
import { Injectable, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { expect, it } from 'vitest';
import { z } from 'zod';
import { AgentTool, HumanGateModule, InjectGate, MemoryApprovalStore, RequiresApproval, type Gate } from '../src/index.js';

// Shape of the cycle: the tool lives in service A, A needs B, B injects the Gate.
// Passing A's tools into forRootAsync would make the Gate wait for A, A for B, B for the Gate.
// Declaring them with @AgentTool breaks it: the Gate no longer depends on A.
@Injectable()
class Notifier {
  constructor(@InjectGate() readonly gate: Gate) {}
}

@Injectable()
class PostsService {
  constructor(readonly notifier: Notifier) {}
  @AgentTool({ name: 'posts_list', description: 'List posts' })
  list() { return ['hello']; }
}

it('@AgentTool on a service that depends on a Gate-injecting service does not create a cycle', async () => {
  @Module({
    imports: [HumanGateModule.forRootAsync({ useFactory: () => ({ can: () => true, approvals: new MemoryApprovalStore(), keyStore: { findByHash: async () => null }, server: { name: 't', version: '0' } }) })],
    providers: [Notifier, PostsService],
  })
  class AppModule {}
  const app = await NestFactory.createApplicationContext(AppModule, { logger: false });
  const gate = app.get(Notifier).gate;
  expect(gate.visibleTools({ type: 'agent', id: 'k', role: 'ADMIN' }).map((t) => t.name)).toEqual(['posts_list']);
  await app.close();
});

// `this` in a regular-function approval rule is the provider, so it can use injected services.
@Injectable()
class Policy {
  needsReview(args: { big: boolean }) { return args.big; }
}

@Injectable()
class ReviewedService {
  constructor(readonly policy: Policy, readonly notifier: Notifier) {}
  @AgentTool({ name: 'do_it', description: 'Do it', input: z.object({ big: z.boolean() }) })
  @RequiresApproval(function (this: ReviewedService, args: { big: boolean }) { return this.policy.needsReview(args); })
  doIt() { return 'done'; }
}

it('@RequiresApproval(function) is bound to the provider instance', async () => {
  @Module({
    imports: [HumanGateModule.forRootAsync({ useFactory: () => ({ can: () => true, approvals: new MemoryApprovalStore(), keyStore: { findByHash: async () => null }, server: { name: 't', version: '0' } }) })],
    providers: [Notifier, Policy, ReviewedService],
  })
  class AppModule {}
  const app = await NestFactory.createApplicationContext(AppModule, { logger: false });
  const gate = app.get(Notifier).gate;
  const actor = { type: 'agent', id: 'k', role: 'ADMIN' } as const;
  expect(await gate.call(actor, 'do_it', { big: true })).toMatchObject({ status: 'pending_approval' });
  expect(await gate.call(actor, 'do_it', { big: false })).toMatchObject({ status: 'executed', result: 'done' });
  await app.close();
});
