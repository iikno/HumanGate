# Changelog

## 0.1.0

First release. Three packages, all ESM, MIT.

### `@iikno/humangate`
- Agent API keys (`generateApiKey`, `hashApiKey`, `authenticate`): SHA-256 hashed, role, tenant, expiry, revocation; a key cannot outrank its creator.
- Rate limiting: `MemoryRateLimiter` and `RedisRateLimiter` (falls back to memory with a cooldown).
- `Gate`: role-filtered tools, zod input validation, approval gate (`requiresApproval` as boolean or per-call function), atomic approve/reject, execution as the proposing agent.
- Approvals: `ApprovalStore` interface and `MemoryApprovalStore`.
- `wrap` encloses the whole agent-side call (permission check, `requiresApproval`, proposal creation, execution, audit) and the approved execution (run, audit, state change) as the proposing agent.
- Over MCP, a tool that exists but is denied to the role answers HTTP 403 with the standard error payload and is audited as `tool.denied` (batches with a denied call are refused whole); unknown tools keep the JSON-RPC error.
- `ApprovalStore.get(id, tenantId?)`: the Gate passes the caller's tenant so stores can filter in the query. `Gate.isDenied(actor, name)`.
- Audit: `AuditSink` interface and `MemoryAuditSink`; a failing sink never fails a tool call.
- `@iikno/humangate/mcp`: stateless Streamable HTTP MCP handler (`createMcpServer`, `handleMcpRequest`).

### `@iikno/humangate-nestjs`
- `HumanGateModule.forRoot` / `forRootAsync` mounting `/mcp` behind `AgentKeyGuard`.
- Decorators: `@AgentTool`, `@RequiresApproval`, `@InjectGate`, `@CurrentAgent`.
- `controllerDecorators` option (forRoot and forRootAsync) to decorate the generated controller, e.g. mark it public for a global auth guard.
- Automatic discovery of `@AgentTool` methods. Re-exports core.

### `@iikno/humangate-prisma`
- `PrismaKeyStore` and `PrismaApprovalStore` (compare-and-set transitions) for SQLite, MySQL and PostgreSQL.
- `PrismaApprovalStore` options `{ id, json: 'text' | 'native' }` (custom ids, native `Json` columns); `PrismaKeyStore` accepts `metadata` as text or object; `get` filters by tenant in the query.
- Reference `schema.prisma` with `AgentKey` and `AgentProposal` models.
