# @iikno/humangate-nestjs

NestJS adapter for [humangate](https://github.com/iikno/HumanGate#readme): expose your app to AI agents over MCP with scoped keys, rate limits, role-filtered tools and human approval. Re-exports `@iikno/humangate`.

```bash
pnpm add @iikno/humangate-nestjs zod @modelcontextprotocol/sdk reflect-metadata
```

```ts
import { Injectable, Module } from '@nestjs/common';
import { z } from 'zod';
import { AgentTool, HumanGateModule, MemoryApprovalStore, RequiresApproval } from '@iikno/humangate-nestjs';

@Injectable()
export class PostsService {
  @AgentTool({ name: 'post_publish', description: 'Publish a post', permission: 'posts.publish', input: z.object({ id: z.uuid() }) })
  @RequiresApproval() // runs only after a person approves, as the agent
  publish({ id }: { id: string }) {
    return { id, published: true };
  }
}

@Module({
  imports: [
    HumanGateModule.forRoot({
      keyStore, // findByHash(hash) => AgentKey | null
      can: (role, permission) => rolePermissions[role]?.includes(permission) ?? false,
      approvals: new MemoryApprovalStore(), // demo only: use PrismaApprovalStore from @iikno/humangate-prisma in production
    }),
  ],
  providers: [PostsService],
})
export class AppModule {}
```

Agents connect to `POST /mcp` with `Authorization: Bearer hg_...`. People approve through your own endpoints using `@InjectGate()`. Requires Node 20+, NestJS 10+, zod 4. ESM only.

If your tools need services that also inject the Gate, declare them with `@AgentTool` instead of `tools:` in `forRootAsync`; otherwise the Gate, the tool service and the Gate-injecting service form a circular dependency.

To use a provider's injected services in the approval rule, write a regular function: `@RequiresApproval(function (this: PostsService, args) { return this.policy.needsReview(args) })`.

Full docs: https://github.com/iikno/HumanGate#readme
