<p align="center">
  <img src="./assets/readme/hero.svg" width="100%" alt="humangate: let AI agents work in your app without handing them the keys to the house. An agent's tool call returns pending_approval; a person approves it and it runs as the agent.">
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@iikno/humangate"><img src="https://img.shields.io/npm/v/@iikno/humangate?label=%40iikno%2Fhumangate" alt="npm version of @iikno/humangate"></a>
  <a href="https://www.npmjs.com/package/@iikno/humangate-nestjs"><img src="https://img.shields.io/npm/v/@iikno/humangate-nestjs?label=%40iikno%2Fhumangate-nestjs" alt="npm version of @iikno/humangate-nestjs"></a>
  <a href="https://www.npmjs.com/package/@iikno/humangate-prisma"><img src="https://img.shields.io/npm/v/@iikno/humangate-prisma?label=%40iikno%2Fhumangate-prisma" alt="npm version of @iikno/humangate-prisma"></a>
  <a href="https://github.com/iikno/HumanGate/actions/workflows/ci.yml"><img src="https://github.com/iikno/HumanGate/actions/workflows/ci.yml/badge.svg" alt="CI status"></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT license"></a>
</p>

<p align="center">
  <a href="#quick-start-nestjs">Quick start</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="#packages">Packages</a> ·
  <a href="#en-español">En español</a>
</p>

humangate is a guardrail layer for AI agents that call your backend over [MCP](https://modelcontextprotocol.io). Agents can read and *propose*. Anything risky waits for a person to approve it, and every step is audited.

It sits on top of the official [`@modelcontextprotocol/sdk`](https://github.com/modelcontextprotocol/typescript-sdk) and does not replace an MCP server framework, so it can live next to `@rekog/mcp-nest` and similar packages.

## What the agent sees

A tool marked `requiresApproval` does not run. The agent gets this over MCP and nothing else happens until a person decides:

```json
{
  "status": "pending_approval",
  "proposal_id": "9b1e0c52-…",
  "message": "Waiting for a person to approve it. Do not retry."
}
```

Each step leaves a JSON audit event you can drop into your own activity table (values here are illustrative, the shape is the `AuditEvent` type):

```json
{ "at": "2026-12-08T15:02:11.482Z", "action": "proposal.created", "actor": { "type": "agent", "id": "key_42", "role": "editor", "tenantId": "acme" }, "tool": "post_publish", "proposalId": "9b1e0c52-…", "args": { "id": "3f2a…" } }
{ "at": "2026-12-08T15:09:40.107Z", "action": "proposal.approved", "actor": { "type": "human", "id": "user_7", "role": "admin", "tenantId": "acme" }, "tool": "post_publish", "proposalId": "9b1e0c52-…", "proposedBy": { "type": "agent", "id": "key_42" } }
{ "at": "2026-12-08T15:09:40.131Z", "action": "tool.executed", "actor": { "type": "agent", "id": "key_42", "role": "editor", "tenantId": "acme" }, "tool": "post_publish", "proposalId": "9b1e0c52-…", "approvedBy": { "type": "human", "id": "user_7" }, "result": { "ok": true } }
```

Once a person approves, the tool runs **as the agent** that proposed it, with `ctx.approval.approvedBy` set to the person.

<p align="center">
  <img src="./assets/readme/demo.gif" width="100%" alt="Terminal recording of the example: an agent lists its tools and reads orders, asks to refund an order and gets pending_approval, a person approves it over HTTP, the refund runs as the agent, and the audit log shows proposal.created, proposal.approved and tool.executed.">
</p>

That is the real output of [`examples/nest-basic`](./examples/nest-basic): run `pnpm --filter nest-basic demo` after cloning.

## How it works

<p align="center">
  <img src="./assets/readme/how-it-works.svg" width="100%" alt="Pipeline: agent, key check, rate limit, role filter, approval gate. A tool that needs approval becomes a PENDING proposal; a person approves it (APPROVED, then EXECUTED as the agent) or rejects it (nothing runs). Every step writes an audit event.">
</p>

| Piece | What it does |
|---|---|
| **Agent keys** | `Bearer hg_…` keys stored only as SHA-256, with role, tenant, expiry and revocation. The secret is shown once. `assertRoleCeiling()` lets you guarantee a key never outranks its creator; call it when you create keys (humangate does not create them for you). |
| **Rate limit** | Per key, fixed window, `Retry-After` on 429. Redis with automatic in-memory fallback. |
| **Role-filtered tools** | Agents only *see* the tools their role allows. Reuse your RBAC with one `can(role, permission)` function. Input is validated with zod. |
| **Approval gate** | `requiresApproval` is a boolean or a per-call function. A person approves (it runs, as the agent) or rejects (nothing runs). The decision is atomic, so nobody approves twice. |
| **Audit trail** | One JSON event per call, proposal and decision, with `actor.type` of `agent`, `human` or `system`. A failing sink never breaks a tool call. |

Hard rules the code enforces: agents can never approve or reject (`403 agent_cannot_decide`), and an approver must be in the same tenant and hold the tool's permission (a tenant mismatch answers `404`, so it looks like "not found").

## Quick start (NestJS)

```bash
pnpm add @iikno/humangate-nestjs zod @modelcontextprotocol/sdk reflect-metadata
```

Peer dependencies: Node 20+, NestJS 10+, zod 4, `@modelcontextprotocol/sdk` 1.20+. Packages are ESM only.

**1. Declare a tool and wire the module.**

```ts
import { Injectable, Module } from '@nestjs/common';
import { z } from 'zod';
import { AgentTool, HumanGateModule, MemoryApprovalStore, RequiresApproval, type ToolContext } from '@iikno/humangate-nestjs';
import { PrismaKeyStore } from '@iikno/humangate-prisma';

@Injectable()
export class PostsService {
  @AgentTool({
    name: 'post_publish',
    description: 'Publish a post',
    permission: 'posts.publish',
    input: z.object({ id: z.uuid() }),
  })
  @RequiresApproval()
  publish({ id }: { id: string }, { actor, approval }: ToolContext) {
    // Runs only after a person approved.
    // actor = the agent key, approval.approvedBy = the person.
    return { id, published: true };
  }
}

const rolePermissions: Record<string, string[]> = { editor: ['posts.publish'], admin: ['posts.publish'] };

@Module({
  imports: [
    HumanGateModule.forRoot({
      keyStore: new PrismaKeyStore(prisma.agentKey), // or your own { findByHash(hash) => AgentKey | null }
      can: (role, permission) => rolePermissions[role]?.includes(permission) ?? false,
      approvals: new MemoryApprovalStore(), // demo only: use PrismaApprovalStore (see below) in production
    }),
  ],
  providers: [PostsService],
})
export class AppModule {}
```

Agents connect to `POST /mcp` with `Authorization: Bearer hg_…`. Create a key with `generateApiKey()` from `@iikno/humangate`, store only `hash`, and show `secret` to the person once.

> If your tools need services that also inject the Gate, declare them with `@AgentTool` instead of `tools:` in `forRootAsync`. The Gate then does not depend on those services, so there is no circular dependency.
>
> To use a provider's injected services in the approval rule, write a regular function: `@RequiresApproval(function (this: PostsService, args) { return this.policy.needsReview(args) })`.

**2. Let your people decide.** humangate does not authenticate people. You mount the endpoint behind your own auth and hand the gate an `Actor`:

```ts
import { Controller, Param, Post } from '@nestjs/common';
import { Gate, InjectGate } from '@iikno/humangate-nestjs';
// CurrentUser and User are your app's own auth decorator and user type, not part of humangate.

@Controller('proposals')
export class ProposalsController {
  constructor(@InjectGate() private readonly gate: Gate) {}

  @Post(':id/approve')
  approve(@Param('id') id: string, @CurrentUser() user: User) { // your own auth decorator
    return this.gate.approve(id, { type: 'human', id: user.id, role: user.role, tenantId: user.tenantId });
  }

  @Post(':id/reject')
  reject(@Param('id') id: string, @CurrentUser() user: User) {
    return this.gate.reject(id, { type: 'human', id: user.id, role: user.role, tenantId: user.tenantId }, 'not now');
  }
}
```

`gate.pending(viewer)` lists open proposals for a review screen.

## Core without a framework

```ts
import { z } from 'zod';
import { agentActor, authenticate, createGate, defineTool, MemoryApprovalStore } from '@iikno/humangate';
import { handleMcpRequest } from '@iikno/humangate/mcp';

const gate = createGate({
  can,
  approvals: new MemoryApprovalStore(),
  tools: [
    defineTool({
      name: 'send_email',
      description: 'Send an email',
      permission: 'email.send',
      requiresApproval: true,
      input: z.object({ to: z.email(), body: z.string() }),
      run: ({ to, body }) => sendEmail(to, body),
    }),
  ],
});

// In your HTTP handler (Express, Fastify's req.raw / reply.raw, or node:http):
const actor = agentActor(await authenticate(keyStore, req.headers.authorization));
await handleMcpRequest(gate, actor, req, res, body);
```

## Persistence with Prisma

Tested on SQLite; the schema is portable to MySQL and PostgreSQL (use `json: 'native'` with `Json` columns, or `@db.Text` on text columns, as documented in the schema).

Copy the `AgentKey` and `AgentProposal` models from [`packages/prisma/schema.prisma`](packages/prisma/schema.prisma) into your schema, migrate, then pass the model delegates (any model names work):

```ts
import { PrismaApprovalStore, PrismaKeyStore } from '@iikno/humangate-prisma';

const approvals = new PrismaApprovalStore(prisma.agentProposal); // approve/reject is a compare-and-set UPDATE
const keyStore = new PrismaKeyStore(prisma.agentKey);
```

On MySQL/PostgreSQL with native `Json` columns and your own ids: `new PrismaApprovalStore(prisma.agentProposal, { json: 'native', id: uuidv7 })`. `PrismaKeyStore` accepts `metadata` as text or as an object.

## Packages

| Package | For |
|---|---|
| [`@iikno/humangate`](packages/core) | Framework-agnostic: keys, rate limits, approvals, audit, `Gate`, and `@iikno/humangate/mcp` for the stateless Streamable HTTP handler. Zero runtime dependencies. |
| [`@iikno/humangate-nestjs`](packages/nestjs) | NestJS module with `@AgentTool()`, `@RequiresApproval()`, `@InjectGate()`, `@CurrentAgent()` and the key guard. Re-exports core. |
| [`@iikno/humangate-prisma`](packages/prisma) | `PrismaApprovalStore` and `PrismaKeyStore` (tested on SQLite, schema portable to MySQL and PostgreSQL), plus reference `schema.prisma` models. |

<details>
<summary>All module options</summary>

`keyStore`, `can`, `approvals` are required. Optional: `audit`, `rateLimiter` (default 60 requests per minute per key, in memory), `prefix` (default `hg_`), `path` (default `mcp`, `false` to mount it yourself), `server`, `tools`, `controllerDecorators` (decorators for the generated `/mcp` controller, e.g. `[SetMetadata('isPublic', true)]`; with `forRootAsync` pass it next to `path`), `wrap`, `approvalPermission`, `proposalTtlMs` (default 7 days). Use `HumanGateModule.forRootAsync` when your stores need other providers.

</details>

## Production notes

- Implement `ApprovalStore.transition` as compare-and-set (`UPDATE … WHERE id = ? AND status = ?`) and check the affected row count.
- Use `RedisRateLimiter` when you run more than one instance.
- Use `wrap` to restore your request context (tenant, correlation id). It encloses the whole agent-side call (`requiresApproval`, proposal creation, execution, audit) and, after approval, the tool run, its audit and the state change, as the proposing agent. The person's own approve/reject steps run in the caller's context.
- If your app has a global auth guard for people, mark the MCP route public for it with `controllerDecorators` (e.g. `[SetMetadata('isPublic', true)]` or your `@Public()`). `AgentKeyGuard` replaces it there.
- Over MCP, calling a tool the agent's role cannot use answers `403` (audited as `tool.denied`); a batch containing such a call is refused whole. Tools that do not exist keep the normal JSON-RPC "unknown tool" error.
- A custom `ApprovalStore.get(id, tenantId?)` should filter by `tenantId` in the query when it is given.

## Status

Published on npm (`0.1.2`). Extracted from a private multi-tenant NestJS app (social media management) and integrated back into it. The API may change before 1.0. 47 tests pass (30 core, 7 NestJS, 10 Prisma).

## License

[MIT](./LICENSE)

---

### En español

humangate deja que agentes de IA trabajen en tu aplicación sin darles las llaves de la casa. Incluye claves para agentes con rol y caducidad, límite de peticiones, herramientas filtradas por rol, una compuerta de aprobación humana y bitácora en JSON. Si una herramienta requiere aprobación, el agente recibe `pending_approval` y no se ejecuta nada hasta que una persona la apruebe; entonces corre con la identidad del agente. Hay un ejemplo ejecutable en [`examples/nest-basic`](./examples/nest-basic). Contribuciones e issues en español son bienvenidos.
