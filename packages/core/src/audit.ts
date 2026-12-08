import type { Actor } from './types.js';

export type AuditAction =
  | 'tool.executed'
  | 'tool.failed'
  | 'tool.denied'
  | 'proposal.created'
  | 'proposal.approved'
  | 'proposal.rejected'
  | 'proposal.failed';

/** One JSON-serializable row per event. Store it in your Activities/Audit table as-is. */
export interface AuditEvent {
  at: string;
  action: AuditAction;
  actor: Pick<Actor, 'type' | 'id' | 'role' | 'tenantId'>;
  tool: string;
  proposalId?: string;
  /** For approvals: who originally proposed it. */
  proposedBy?: Pick<Actor, 'type' | 'id'>;
  /** On the execution events of an approved proposal (`tool.executed`, `proposal.failed`): the person who approved it. */
  approvedBy?: Pick<Actor, 'type' | 'id'>;
  args?: unknown;
  result?: unknown;
  error?: string;
  reason?: string;
}

export interface AuditSink {
  record(event: AuditEvent): void | Promise<void>;
}

/** Keeps events in memory. Handy for tests and demos. */
export class MemoryAuditSink implements AuditSink {
  readonly events: AuditEvent[] = [];
  record(e: AuditEvent) {
    this.events.push(e);
  }
}

export const noopAudit: AuditSink = { record() {} };
