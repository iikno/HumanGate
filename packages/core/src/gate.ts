import type { z } from 'zod';
import type { ApprovalStore, Proposal } from './approvals.js';
import { noopAudit, type AuditEvent, type AuditSink } from './audit.js';
import { HumanGateError, type Actor, type CanFn } from './types.js';

export interface ToolContext {
  /** Who asked for it. When a proposal is approved, this is still the original agent. */
  actor: Actor;
  /** Set only when running because a person approved a proposal. */
  approval?: { proposalId: string; approvedBy: Pick<Actor, 'type' | 'id'> };
}

export interface ToolDefinition<S extends z.ZodObject = z.ZodObject> {
  name: string;
  description: string;
  /** Permission checked with your `can(role, permission)`. Omit for tools anyone with a valid key can use. */
  permission?: string;
  input?: S;
  /**
   * `true`: every call becomes a proposal a person must approve.
   * A function decides per call, e.g. `(_, { actor }) => !actor.metadata?.replyDirect`.
   */
  requiresApproval?: boolean | ((args: z.infer<S>, ctx: ToolContext) => boolean | Promise<boolean>);
  run(args: z.infer<S>, ctx: ToolContext): unknown | Promise<unknown>;
}

/** Identity helper so TypeScript infers `args` from `input`. */
export const defineTool = <S extends z.ZodObject>(t: ToolDefinition<S>): ToolDefinition<S> => t;

export type CallResult =
  | { status: 'executed'; result: unknown }
  | { status: 'pending_approval'; proposalId: string; message: string };

export interface GateOptions {
  tools: ToolDefinition<any>[];
  can: CanFn;
  approvals: ApprovalStore;
  audit?: AuditSink;
  /**
   * Wraps the whole agent-side flow in one context: permission check, `requiresApproval`, proposal creation,
   * tool execution and their audit events. After approval it wraps the tool run, its audit and the state
   * transition, with the proposing agent as `actor`. Human operations (the rest of approve/reject, pending,
   * proposal) run in the caller's own context, which is already the request's.
   * Use it to restore your request context, e.g. an AsyncLocalStorage with the tenant.
   */
  wrap?: <T>(actor: Actor, fn: () => Promise<T>) => Promise<T>;
  /** Permission a person needs to approve a tool's proposals. Default: the tool's own permission. */
  approvalPermission?: (tool: ToolDefinition<any>) => string | undefined;
  /** Pending proposals expire after this. Default 7 days. `null` = never. */
  proposalTtlMs?: number | null;
  /** Called when the audit sink throws; auditing never breaks a tool call. */
  onAuditError?: (err: unknown, event: AuditEvent) => void;
}

const actorRef = (a: Actor) => ({ type: a.type, id: a.id, role: a.role, ...(a.tenantId !== undefined && { tenantId: a.tenantId }) });
const errorMessage = (e: unknown) => (e instanceof Error ? e.message : String(e));

export class Gate {
  private readonly tools = new Map<string, ToolDefinition<any>>();
  private readonly audit: AuditSink;
  private readonly wrap: NonNullable<GateOptions['wrap']>;
  private readonly ttl: number | null;

  constructor(private readonly o: GateOptions) {
    for (const t of o.tools) this.add(t);
    this.audit = o.audit ?? noopAudit;
    this.wrap = o.wrap ?? ((_a, fn) => fn());
    this.ttl = o.proposalTtlMs === undefined ? 7 * 24 * 3600_000 : o.proposalTtlMs;
  }

  /** Register more tools after construction (the Nest adapter uses it for discovered tools). */
  add(tool: ToolDefinition<any>) {
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(tool.name)) throw new Error(`Invalid tool name "${tool.name}"`);
    if (this.tools.has(tool.name)) throw new Error(`Duplicate tool "${tool.name}"`);
    this.tools.set(tool.name, tool);
  }

  /** Only the tools this actor's role can use. Agents never even see the rest. */
  visibleTools(actor: Actor): ToolDefinition<any>[] {
    return [...this.tools.values()].filter((t) => this.allowed(actor, t.permission));
  }

  /** True when the tool exists but this actor's role cannot use it (MCP uses it to route the call through the denial path). */
  isDenied(actor: Actor, name: string) {
    const t = this.tools.get(name);
    return !!t && !this.allowed(actor, t.permission);
  }

  private allowed(actor: Actor, permission: string | undefined) {
    return !permission || this.o.can(actor.role, permission);
  }

  private async log(e: Omit<AuditEvent, 'at'>) {
    const event = { at: new Date().toISOString(), ...e } as AuditEvent;
    try {
      await this.audit.record(event);
    } catch (err) {
      this.o.onAuditError?.(err, event);
    }
  }

  private tool(name: string) {
    const t = this.tools.get(name);
    if (!t) throw new HumanGateError(`Unknown tool ${name}`, 404, 'unknown_tool');
    return t;
  }

  private parse(t: ToolDefinition<any>, args: unknown) {
    if (!t.input) return args ?? {};
    const r = t.input.safeParse(args ?? {});
    if (!r.success) throw new HumanGateError(r.error.issues.map((i: { path: PropertyKey[]; message: string }) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; '), 400, 'invalid_input');
    return r.data;
  }

  /** The agent's entry point: runs the tool now, or turns it into a proposal. */
  call(actor: Actor, name: string, rawArgs: unknown): Promise<CallResult> {
    return this.wrap(actor, async () => {
      const t = this.tool(name);
      if (!this.allowed(actor, t.permission)) {
        await this.log({ action: 'tool.denied', actor: actorRef(actor), tool: name });
        throw new HumanGateError(`Role ${actor.role} cannot use ${name}`, 403, 'forbidden');
      }
      const args = this.parse(t, rawArgs);
      const ctx: ToolContext = { actor };
      const needs = typeof t.requiresApproval === 'function' ? await t.requiresApproval(args, ctx) : !!t.requiresApproval;

      if (needs) {
        const p = await this.o.approvals.create({
          tool: name, args, proposedBy: actor, tenantId: actor.tenantId,
          expiresAt: this.ttl === null ? null : new Date(Date.now() + this.ttl),
        });
        await this.log({ action: 'proposal.created', actor: actorRef(actor), tool: name, proposalId: p.id, args });
        return { status: 'pending_approval', proposalId: p.id, message: 'Waiting for a person to approve it. Do not retry.' } as const;
      }

      try {
        const result = await t.run(args, ctx);
        await this.log({ action: 'tool.executed', actor: actorRef(actor), tool: name, args, result });
        return { status: 'executed', result } as const;
      } catch (e) {
        await this.log({ action: 'tool.failed', actor: actorRef(actor), tool: name, args, error: errorMessage(e) });
        throw e;
      }
    });
  }

  /** Loads a proposal and checks the person may decide on it. */
  private async decidable(id: string, approver: Actor) {
    if (approver.type === 'agent') throw new HumanGateError('Agents cannot approve or reject proposals', 403, 'agent_cannot_decide');
    const p = await this.o.approvals.get(id, approver.tenantId);
    if (!p || (p.tenantId !== undefined && p.tenantId !== approver.tenantId)) throw new HumanGateError('Proposal not found', 404, 'not_found');
    const t = this.tool(p.tool);
    const perm = this.o.approvalPermission ? this.o.approvalPermission(t) : t.permission;
    if (!this.allowed(approver, perm)) throw new HumanGateError(`Role ${approver.role} cannot decide on ${p.tool}`, 403, 'forbidden');
    if (p.status === 'PENDING' && p.expiresAt && new Date(p.expiresAt) <= new Date()) {
      await this.o.approvals.transition(id, 'PENDING', 'EXPIRED');
      throw new HumanGateError('Proposal expired', 409, 'expired');
    }
    if (p.status !== 'PENDING') throw new HumanGateError(`Proposal is ${p.status}`, 409, 'not_pending');
    return { p, t };
  }

  /** A person approves: the tool runs now, as the agent that proposed it, and the result is stored. */
  async approve(id: string, approver: Actor, reason?: string): Promise<Proposal> {
    const { t } = await this.decidable(id, approver);
    const who = { type: approver.type, id: approver.id };
    const p = await this.o.approvals.transition(id, 'PENDING', 'APPROVED', { decidedBy: who, decidedAt: new Date(), ...(reason && { reason }) });
    if (!p) throw new HumanGateError('Proposal was already decided', 409, 'not_pending');
    await this.log({ action: 'proposal.approved', actor: actorRef(approver), tool: p.tool, proposalId: id, proposedBy: { type: p.proposedBy.type, id: p.proposedBy.id }, ...(reason && { reason }) });

    const ctx: ToolContext = { actor: p.proposedBy, approval: { proposalId: id, approvedBy: who } };
    return this.wrap(p.proposedBy, async () => {
      try {
        const args = this.parse(t, p.args);
        const result = await t.run(args, ctx);
        await this.log({ action: 'tool.executed', actor: actorRef(p.proposedBy), tool: p.tool, proposalId: id, approvedBy: who, args, result });
        return (await this.o.approvals.transition(id, 'APPROVED', 'EXECUTED', { result })) ?? { ...p, status: 'EXECUTED' as const, result };
      } catch (e) {
        const error = errorMessage(e);
        await this.log({ action: 'proposal.failed', actor: actorRef(p.proposedBy), tool: p.tool, proposalId: id, approvedBy: who, error });
        return (await this.o.approvals.transition(id, 'APPROVED', 'FAILED', { error })) ?? { ...p, status: 'FAILED' as const, error };
      }
    });
  }

  /** A person rejects: nothing runs. */
  async reject(id: string, approver: Actor, reason?: string): Promise<Proposal> {
    await this.decidable(id, approver);
    const p = await this.o.approvals.transition(id, 'PENDING', 'REJECTED', { decidedBy: { type: approver.type, id: approver.id }, decidedAt: new Date(), ...(reason && { reason }) });
    if (!p) throw new HumanGateError('Proposal was already decided', 409, 'not_pending');
    await this.log({ action: 'proposal.rejected', actor: actorRef(approver), tool: p.tool, proposalId: id, proposedBy: { type: p.proposedBy.type, id: p.proposedBy.id }, ...(reason && { reason }) });
    return p;
  }

  /** Pending proposals in the person's tenant, for your review screen. */
  pending(viewer: Actor, limit = 100) {
    return this.o.approvals.list({ tenantId: viewer.tenantId, status: 'PENDING', limit });
  }

  /** Read one proposal (tenant-checked). Agents can use it to check on what they proposed. */
  async proposal(id: string, viewer: Actor) {
    const p = await this.o.approvals.get(id, viewer.tenantId);
    if (!p || (p.tenantId !== undefined && p.tenantId !== viewer.tenantId)) throw new HumanGateError('Proposal not found', 404, 'not_found');
    return p;
  }
}

export const createGate = (o: GateOptions) => new Gate(o);
