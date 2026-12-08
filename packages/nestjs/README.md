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
      approvals: new MemoryApprovalStore(), // use a persistent ApprovalStore in production
    }),
  ],
  providers: [PostsService],
})
export class AppModule {}
```

Agents connect to `POST /mcp` with `Authorization: Bearer hg_...`. People approve through your own endpoints using `@InjectGate()`. Requires Node 20+, NestJS 10+, zod 4. ESM only.

Full docs: https://github.com/iikno/HumanGate#readme
