# Changelog

## 0.1.3

### Fixed
- Add a `default` export condition (same file as `import`) to every package so CommonJS consumers on Node >= 22.12 can `require()` them instead of failing with `ERR_PACKAGE_PATH_NOT_EXPORTED`. Packages stay ESM.

## 0.1.2

### Fixed
- `@RequiresApproval(fn)` (and `AgentToolOptions.requiresApproval`) is now bound to the provider instance, so a regular `function` can use `this` to reach injected services. Arrow functions behave as before.

## 0.1.1

### Added
- `AuditEvent.approvedBy`: set on the execution events of an approved proposal (`tool.executed`, `proposal.failed`) so you do not have to re-audit who approved.

### Docs
- Declare tools with `@AgentTool` (not `tools:` in `forRootAsync`) when they depend on services that inject the Gate; a NestJS test reproduces that shape without a circular dependency.
- Key ceiling: `assertRoleCeiling()` lets you guarantee a key never outranks its creator; call it when you create keys.
- Prisma stores are tested on SQLite; the schema is portable to MySQL and PostgreSQL.
- README: npm status, accurate origin of the library, working `PrismaKeyStore` snippet, tenant-mismatch `404`, Prisma npm badge.

## 0.1.0

First release. Three packages, all ESM, MIT.

### `@iikno/humangate`
- Agent API keys (`generateApiKey`, `hashApiKey`, `authenticate`): SHA-256 hashed, role, tenant, expiry, revocation. `assertRoleCeiling()` lets you guarantee a key never outranks its creator (call it when you create keys).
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
- `PrismaKeyStore` and `PrismaApprovalStore` (compare-and-set transitions) (tested on SQLite; schema portable to MySQL and PostgreSQL).
- `PrismaApprovalStore` options `{ id, json: 'text' | 'native' }` (custom ids, native `Json` columns); `PrismaKeyStore` accepts `metadata` as text or object; `get` filters by tenant in the query.
- Reference `schema.prisma` with `AgentKey` and `AgentProposal` models.
