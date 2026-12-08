import { randomUUID } from 'node:crypto';
import type { Actor } from './types.js';

export type ProposalStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'EXECUTED' | 'FAILED' | 'EXPIRED';

/** What an agent asked to do, frozen until a person decides. */
export interface Proposal {
  id: string;
  tool: string;
  args: unknown;
  proposedBy: Actor;
  tenantId?: string;
  status: ProposalStatus;
  createdAt: Date;
  expiresAt?: Date | null;
  decidedBy?: Pick<Actor, 'type' | 'id'>;
  decidedAt?: Date;
  reason?: string;
  result?: unknown;
  error?: string;
}

export interface ListProposalsQuery {
  tenantId?: string;
  status?: ProposalStatus;
  limit?: number;
}

/**
 * Persist proposals wherever you like (SQL table, Redis...).
 * `transition` must be atomic compare-and-set: only move from `from` to `to`, and return null if the status was not `from`.
 * In SQL that's `UPDATE ... WHERE id = ? AND status = ?` and checking the affected row count. It prevents two people approving twice.
 */
export interface ApprovalStore {
  create(p: Omit<Proposal, 'id' | 'status' | 'createdAt'>): Promise<Proposal>;
  /**
   * Optional `tenantId` scopes the lookup: return null when the proposal belongs to a different tenant
   * (a proposal without tenant stays visible). Optional, not required, so internal/admin code can still read unscoped;
   * the Gate always passes the caller's tenant so SQL stores can filter in the query instead of after the fetch.
   */
  get(id: string, tenantId?: string): Promise<Proposal | null>;
  transition(id: string, from: ProposalStatus, to: ProposalStatus, patch?: Partial<Proposal>): Promise<Proposal | null>;
  list(q?: ListProposalsQuery): Promise<Proposal[]>;
}

export class MemoryApprovalStore implements ApprovalStore {
  private items = new Map<string, Proposal>();

  async create(p: Omit<Proposal, 'id' | 'status' | 'createdAt'>): Promise<Proposal> {
    const full: Proposal = { ...p, id: randomUUID(), status: 'PENDING', createdAt: new Date() };
    this.items.set(full.id, full);
    return structuredClone(full);
  }

  async get(id: string, tenantId?: string) {
    const p = this.items.get(id);
    if (p && tenantId !== undefined && p.tenantId !== undefined && p.tenantId !== tenantId) return null;
    return p ? structuredClone(p) : null;
  }

  async transition(id: string, from: ProposalStatus, to: ProposalStatus, patch: Partial<Proposal> = {}) {
    const p = this.items.get(id);
    if (!p || p.status !== from) return null;
    Object.assign(p, patch, { status: to });
    return structuredClone(p);
  }

  async list(q: ListProposalsQuery = {}) {
    return [...this.items.values()]
      .filter((p) => (q.tenantId === undefined || p.tenantId === q.tenantId) && (!q.status || p.status === q.status))
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .slice(0, q.limit ?? 100)
      .map((p) => structuredClone(p));
  }
}
