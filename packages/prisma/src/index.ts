import { randomUUID } from 'node:crypto';
import type { AgentKey, ApprovalStore, KeyStore, ListProposalsQuery, Proposal, ProposalStatus } from '@iikno/humangate';

/**
 * The slice of a Prisma model delegate the stores use. Typing it structurally (instead of importing @prisma/client)
 * means any model name, any Prisma version and any generator output works, and this package needs no Prisma runtime.
 */
export interface Delegate {
  create(args: { data: any }): Promise<any>;
  findUnique(args: { where: any }): Promise<any>;
  findMany(args: any): Promise<any[]>;
  updateMany(args: { where: any; data: any }): Promise<{ count: number }>;
}

type Row = Record<string, any>;

// JSON lives in text columns so the same schema works on SQLite, MySQL and PostgreSQL.
const enc = (v: unknown) => (v === undefined ? null : JSON.stringify(v));
const dec = (s: string | null | undefined) => (s == null ? undefined : JSON.parse(s));
const opt = <T>(v: T | null | undefined) => v ?? undefined;

const toProposal = (r: Row): Proposal => {
  const p: Proposal = {
    id: r.id, tool: r.tool, args: dec(r.args), proposedBy: dec(r.proposedBy), status: r.status as ProposalStatus,
    createdAt: r.createdAt, expiresAt: r.expiresAt,
  };
  for (const [k, v] of [
    ['tenantId', opt(r.tenantId)], ['decidedBy', dec(r.decidedBy)], ['decidedAt', opt(r.decidedAt)],
    ['reason', opt(r.reason)], ['result', dec(r.result)], ['error', opt(r.error)],
  ] as const) if (v !== undefined) (p as any)[k] = v;
  return p;
};

/** Persists proposals through a Prisma model with the columns in `schema.prisma` (e.g. `new PrismaApprovalStore(prisma.agentProposal)`). */
export class PrismaApprovalStore implements ApprovalStore {
  constructor(private readonly model: Delegate) {}

  async create(p: Omit<Proposal, 'id' | 'status' | 'createdAt'>): Promise<Proposal> {
    const row = await this.model.create({
      data: {
        id: randomUUID(), tool: p.tool, args: enc(p.args), proposedBy: enc(p.proposedBy), tenantId: p.tenantId ?? null,
        status: 'PENDING', expiresAt: p.expiresAt ?? null,
      },
    });
    return toProposal(row);
  }

  async get(id: string) {
    const row = await this.model.findUnique({ where: { id } });
    return row ? toProposal(row) : null;
  }

  /** Compare-and-set in one UPDATE ... WHERE id AND status = from: if two people approve at once, exactly one gets count 1. */
  async transition(id: string, from: ProposalStatus, to: ProposalStatus, patch: Partial<Proposal> = {}) {
    const data: Row = { status: to };
    if ('decidedBy' in patch) data.decidedBy = enc(patch.decidedBy);
    if ('decidedAt' in patch) data.decidedAt = patch.decidedAt ?? null;
    if ('reason' in patch) data.reason = patch.reason ?? null;
    if ('result' in patch) data.result = enc(patch.result);
    if ('error' in patch) data.error = patch.error ?? null;
    const { count } = await this.model.updateMany({ where: { id, status: from }, data });
    return count === 0 ? null : this.get(id);
  }

  async list(q: ListProposalsQuery = {}) {
    const rows = await this.model.findMany({
      where: { ...(q.tenantId !== undefined && { tenantId: q.tenantId }), ...(q.status && { status: q.status }) },
      orderBy: { createdAt: 'desc' },
      take: q.limit ?? 100,
    });
    return rows.map(toProposal);
  }
}

/** Looks keys up by SHA-256 hash through a Prisma model with the columns in `schema.prisma` (e.g. `new PrismaKeyStore(prisma.agentKey)`). */
export class PrismaKeyStore implements KeyStore {
  constructor(private readonly model: Delegate) {}

  async findByHash(hash: string): Promise<AgentKey | null> {
    const r = await this.model.findUnique({ where: { hash } });
    if (!r) return null;
    const key: AgentKey = { id: r.id, role: r.role, createdBy: r.createdBy, expiresAt: r.expiresAt, revokedAt: r.revokedAt };
    if (r.tenantId != null) key.tenantId = r.tenantId;
    if (r.metadata != null) key.metadata = JSON.parse(r.metadata);
    return key;
  }

  /** updateMany (not update) so a key deleted meanwhile is a no-op instead of a throw. */
  async touch(id: string, at: Date) {
    await this.model.updateMany({ where: { id }, data: { lastUsedAt: at } });
  }
}
