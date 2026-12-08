import type { ApprovalStore, AuditSink, CanFn, Gate, GateOptions, KeyStore, RateLimiter, ToolDefinition } from '@iikno/humangate';

export const HUMANGATE_OPTIONS = Symbol('HUMANGATE_OPTIONS');
export const HUMANGATE_GATE = Symbol('HUMANGATE_GATE');
export const AGENT_TOOL = 'humangate:agent-tool';
export const REQUIRES_APPROVAL = 'humangate:requires-approval';

export interface HumanGateOptions {
  /** Looks up agent keys by SHA-256 hash (your DB). */
  keyStore: KeyStore;
  /** Your existing RBAC: can this role use this permission? */
  can: CanFn;
  /** Where proposals live until a person decides. */
  approvals: ApprovalStore;
  audit?: AuditSink;
  /** Default: 60 requests per minute per key, in memory. Use RedisRateLimiter with several instances. */
  rateLimiter?: RateLimiter;
  /** Key prefix, e.g. 'acme_'. Default 'hg_'. */
  prefix?: string;
  /** Route of the MCP endpoint. Default 'mcp'. Set `false` to mount it yourself. */
  path?: string | false;
  /**
   * Decorators applied to the generated MCP controller class, e.g. `[Public()]` or `[SetMetadata('isPublic', true)]`
   * so a global auth guard lets agent traffic through to AgentKeyGuard. Must be known before the module is built,
   * so with `forRootAsync` pass it next to `path`, not from the factory.
   */
  controllerDecorators?: ClassDecorator[];
  /** Name and version the MCP server reports. */
  server?: { name: string; version: string };
  /** Tools defined as plain objects (in addition to @AgentTool methods). */
  tools?: ToolDefinition<any>[];
  wrap?: GateOptions['wrap'];
  approvalPermission?: GateOptions['approvalPermission'];
  proposalTtlMs?: GateOptions['proposalTtlMs'];
}

export type { Gate };
