import 'reflect-metadata';
import { Injectable, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { expect, it } from 'vitest';
import { AgentTool, HumanGateModule, InjectGate, MemoryApprovalStore, type Gate } from '../src/index.js';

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
