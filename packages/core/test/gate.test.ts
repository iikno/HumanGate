import { AsyncLocalStorage } from 'node:async_hooks';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import {
  MemoryApprovalStore, MemoryAuditSink, MemoryRateLimiter, RedisRateLimiter, agentActor, assertRoleCeiling, authenticate,
  createGate, defineTool, generateApiKey, hashApiKey, keyStatus, parseBearer, type Actor, type AgentKey,
} from '../src/index.js';

const PERMS: Record<string, string[]> = {
  ADMIN: ['posts.read', 'posts.publish', 'comments.reply'],
  EDITOR: ['posts.read', 'comments.reply'],
  VIEWER: ['posts.read'],
};
const can = (role: string, perm: string) => PERMS[role]?.includes(perm) ?? false;

const published: string[] = [];
const replies: string[] = [];
const tools = [
  defineTool({ name: 'posts_list', description: 'List posts', permission: 'posts.read', run: () => ['hello'] }),
  defineTool({
    name: 'post_publish', description: 'Publish a post', permission: 'posts.publish', requiresApproval: true,
    input: z.object({ text: z.string().min(1).max(280) }),
    run: ({ text }) => { published.push(text); return { published: text }; },
  }),
  defineTool({
    name: 'comment_reply', description: 'Reply to a comment', permission: 'comments.reply',
    input: z.object({ text: z.string().min(1) }),
    // Some keys may be allowed to skip the human.
    requiresApproval: (_args, { actor }) => !actor.metadata?.replyDirect,
    run: ({ text }) => { replies.push(text); return { sent: text }; },
  }),
];

const agent = (role: string, extra: Partial<Actor> = {}): Actor => ({ type: 'agent', id: `key-${role}`, role, tenantId: 't1', onBehalfOf: 'u1', ...extra });
const human = (role: string, extra: Partial<Actor> = {}): Actor => ({ type: 'human', id: `user-${role}`, role, tenantId: 't1', ...extra });

function setup() {
  published.length = 0;
  replies.length = 0;
  const audit = new MemoryAuditSink();
  const approvals = new MemoryApprovalStore();
  const gate = createGate({ tools, can, approvals, audit });
  return { gate, audit, approvals };
}

describe('keys', () => {
  it('generates a key that is only stored as a hash and parses back from the header', () => {
    const k = generateApiKey('acme_');
    expect(k.secret.startsWith('acme_')).toBe(true);
    expect(k.hash).toBe(hashApiKey(k.secret));
    expect(k.hash).not.toContain(k.secret);
    expect(parseBearer(`Bearer ${k.secret}`, 'acme_')).toBe(k.secret);
    expect(parseBearer('Bearer eyJhbGciOi.jwt', 'acme_')).toBeNull();
    expect(parseBearer(undefined)).toBeNull();
  });

  it('reports expired and revoked keys', () => {
    const now = new Date('2026-12-08T00:00:00Z');
    expect(keyStatus({ expiresAt: new Date('2026-12-07T00:00:00Z') }, now)).toBe('EXPIRED');
    expect(keyStatus({ revokedAt: now }, now)).toBe('REVOKED');
    expect(keyStatus({ expiresAt: null }, now)).toBe('ACTIVE');
  });

  it('authenticate() accepts active keys only', async () => {
    const k = generateApiKey();
    const row: AgentKey = { id: 'k1', role: 'EDITOR', tenantId: 't1', createdBy: 'u1' };
    const store = { findByHash: async (h: string) => (h === k.hash ? row : null), touch: vi.fn(async () => {}) };
    await expect(authenticate(store, `Bearer ${k.secret}`)).resolves.toEqual(row);
    expect(store.touch).toHaveBeenCalledOnce();
    await expect(authenticate(store, 'Bearer hg_wrong')).rejects.toMatchObject({ status: 401 });
    row.revokedAt = new Date();
    await expect(authenticate(store, `Bearer ${k.secret}`)).rejects.toMatchObject({ status: 401 });
  });

  it('a key cannot outrank its creator', () => {
    const roles = ['ADMIN', 'EDITOR', 'VIEWER'];
    expect(() => assertRoleCeiling({ rolesByPrivilege: roles, creatorRole: 'EDITOR', keyRole: 'VIEWER' })).not.toThrow();
    expect(() => assertRoleCeiling({ rolesByPrivilege: roles, creatorRole: 'EDITOR', keyRole: 'ADMIN' })).toThrow(/higher role/);
    expect(() => assertRoleCeiling({ rolesByPrivilege: roles, creatorRole: 'SUPER', keyRole: 'ADMIN', superRoles: ['SUPER'] })).not.toThrow();
  });

  it('agentActor() carries tenant, creator and metadata', () => {
    expect(agentActor({ id: 'k', role: 'EDITOR', tenantId: 't', createdBy: 'u', metadata: { replyDirect: true } }))
      .toEqual({ type: 'agent', id: 'k', role: 'EDITOR', tenantId: 't', onBehalfOf: 'u', metadata: { replyDirect: true } });
  });
});

describe('rate limit', () => {
  it('fixed window in memory', async () => {
    const rl = new MemoryRateLimiter({ limit: 2, windowSeconds: 60 });
    const t = 1_000_000_020_000;
    expect((await rl.consume('k', t)).ok).toBe(true);
    expect((await rl.consume('k', t)).ok).toBe(true);
    const third = await rl.consume('k', t);
    expect(third.ok).toBe(false);
    expect(third.retryAfter).toBeGreaterThan(0);
    expect((await rl.consume('k', t + 60_000)).ok).toBe(true);
  });

  it('falls back to memory when Redis fails', async () => {
    const onFallback = vi.fn();
    const redis = { incr: vi.fn(async () => { throw new Error('down'); }), expire: vi.fn(async () => 1) };
    const rl = new RedisRateLimiter(redis, { limit: 1, onFallback });
    expect((await rl.consume('k')).ok).toBe(true);
    expect((await rl.consume('k')).ok).toBe(false);
    expect(onFallback).toHaveBeenCalledOnce(); // cooldown: does not hammer Redis
    expect(redis.incr).toHaveBeenCalledOnce();
  });

  it('uses Redis INCR + EXPIRE on the first hit', async () => {
    let n = 0;
    const redis = { incr: vi.fn(async () => ++n), expire: vi.fn(async () => 1) };
    const rl = new RedisRateLimiter(redis, { limit: 5 });
    await rl.consume('k');
    await rl.consume('k');
    expect(redis.expire).toHaveBeenCalledOnce();
  });
});

describe('gate', () => {
  it('agents only see the tools their role allows', () => {
    const { gate } = setup();
    expect(gate.visibleTools(agent('VIEWER')).map((t) => t.name)).toEqual(['posts_list']);
    expect(gate.visibleTools(agent('ADMIN')).map((t) => t.name)).toEqual(['posts_list', 'post_publish', 'comment_reply']);
  });

  it('runs tools without approval right away and audits them', async () => {
    const { gate, audit } = setup();
    await expect(gate.call(agent('VIEWER'), 'posts_list', {})).resolves.toEqual({ status: 'executed', result: ['hello'] });
    expect(audit.events.at(-1)).toMatchObject({ action: 'tool.executed', actor: { type: 'agent', id: 'key-VIEWER' }, tool: 'posts_list' });
  });

  it('denies and audits tools outside the role', async () => {
    const { gate, audit } = setup();
    await expect(gate.call(agent('VIEWER'), 'post_publish', { text: 'x' })).rejects.toMatchObject({ status: 403 });
    expect(audit.events.at(-1)?.action).toBe('tool.denied');
    expect(published).toEqual([]);
  });

  it('validates input before creating anything', async () => {
    const { gate, approvals } = setup();
    await expect(gate.call(agent('ADMIN'), 'post_publish', { text: '' })).rejects.toMatchObject({ status: 400 });
    expect(await approvals.list()).toEqual([]);
  });

  it('a gated tool becomes a proposal and nothing runs until a person approves', async () => {
    const { gate, audit } = setup();
    const r = await gate.call(agent('ADMIN'), 'post_publish', { text: 'Hola' });
    expect(r.status).toBe('pending_approval');
    expect(published).toEqual([]);
    const id = (r as { proposalId: string }).proposalId;

    expect((await gate.pending(human('ADMIN'))).map((p) => p.id)).toEqual([id]);
    const done = await gate.approve(id, human('ADMIN'), 'ok');
    expect(done).toMatchObject({ status: 'EXECUTED', result: { published: 'Hola' }, decidedBy: { type: 'human', id: 'user-ADMIN' } });
    expect(published).toEqual(['Hola']);
    expect(audit.events.map((e) => e.action)).toEqual(['proposal.created', 'proposal.approved', 'tool.executed']);
    // The execution is attributed to the agent that proposed it, approved by the person.
    expect(audit.events[2]).toMatchObject({ actor: { type: 'agent', id: 'key-ADMIN' }, proposalId: id, approvedBy: { type: 'human', id: 'user-ADMIN' } });
  });

  it('cannot approve twice (atomic transition)', async () => {
    const { gate } = setup();
    const r = (await gate.call(agent('ADMIN'), 'post_publish', { text: 'Once' })) as { proposalId: string };
    const results = await Promise.allSettled([gate.approve(r.proposalId, human('ADMIN')), gate.approve(r.proposalId, human('ADMIN'))]);
    expect(results.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    expect(published).toEqual(['Once']);
  });

  it('agents cannot approve, other tenants cannot see, and roles without permission cannot decide', async () => {
    const { gate } = setup();
    const r = (await gate.call(agent('ADMIN'), 'post_publish', { text: 'x' })) as { proposalId: string };
    await expect(gate.approve(r.proposalId, agent('ADMIN'))).rejects.toMatchObject({ status: 403, code: 'agent_cannot_decide' });
    await expect(gate.approve(r.proposalId, human('ADMIN', { tenantId: 't2' }))).rejects.toMatchObject({ status: 404 });
    await expect(gate.approve(r.proposalId, human('EDITOR'))).rejects.toMatchObject({ status: 403 });
    expect(published).toEqual([]);
  });

  it('reject: nothing runs, and it cannot be approved later', async () => {
    const { gate } = setup();
    const r = (await gate.call(agent('ADMIN'), 'post_publish', { text: 'no' })) as { proposalId: string };
    await expect(gate.reject(r.proposalId, human('ADMIN'), 'off-brand')).resolves.toMatchObject({ status: 'REJECTED', reason: 'off-brand' });
    await expect(gate.approve(r.proposalId, human('ADMIN'))).rejects.toMatchObject({ status: 409 });
    expect(published).toEqual([]);
  });

  it('per-key decision: replyDirect keys skip approval', async () => {
    const { gate } = setup();
    await expect(gate.call(agent('EDITOR'), 'comment_reply', { text: 'a' })).resolves.toMatchObject({ status: 'pending_approval' });
    await expect(gate.call(agent('EDITOR', { metadata: { replyDirect: true } }), 'comment_reply', { text: 'b' })).resolves.toMatchObject({ status: 'executed' });
    expect(replies).toEqual(['b']);
  });

  it('expired proposals cannot be approved', async () => {
    const approvals = new MemoryApprovalStore();
    const gate = createGate({ tools, can, approvals, proposalTtlMs: -1 });
    const r = (await gate.call(agent('ADMIN'), 'post_publish', { text: 'late' })) as { proposalId: string };
    await expect(gate.approve(r.proposalId, human('ADMIN'))).rejects.toMatchObject({ status: 409, code: 'expired' });
    expect((await approvals.get(r.proposalId))?.status).toBe('EXPIRED');
  });

  it('a failing tool marks the proposal FAILED instead of losing it', async () => {
    const approvals = new MemoryApprovalStore();
    const audit = new MemoryAuditSink();
    const gate = createGate({ can, approvals, audit, tools: [defineTool({ name: 'boom', description: 'fails', requiresApproval: true, run: () => { throw new Error('network'); } })] });
    const r = (await gate.call(agent('ADMIN'), 'boom', {})) as { proposalId: string };
    await expect(gate.approve(r.proposalId, human('ADMIN'))).resolves.toMatchObject({ status: 'FAILED', error: 'network' });
    expect(audit.events.at(-1)).toMatchObject({ action: 'proposal.failed', approvedBy: { type: 'human', id: 'user-ADMIN' } });
  });

  it('wrap() runs around the agent call and again around the approved execution', async () => {
    const seen: string[] = [];
    const gate = createGate({ tools, can, approvals: new MemoryApprovalStore(), wrap: async (actor, fn) => { seen.push(`${actor.type}:${actor.tenantId}`); return fn(); } });
    const r = (await gate.call(agent('ADMIN'), 'post_publish', { text: 'w' })) as { proposalId: string };
    await gate.approve(r.proposalId, human('ADMIN'));
    expect(seen).toEqual(['agent:t1', 'agent:t1']);
  });

  it('a broken audit sink never breaks the tool', async () => {
    const onAuditError = vi.fn();
    const gate = createGate({ tools, can, approvals: new MemoryApprovalStore(), audit: { record: () => { throw new Error('db down'); } }, onAuditError });
    await expect(gate.call(agent('VIEWER'), 'posts_list', {})).resolves.toMatchObject({ status: 'executed' });
    expect(onAuditError).toHaveBeenCalledOnce();
  });
});

describe('wrap scope', () => {
  const als = new AsyncLocalStorage<string>();
  const seen: Record<string, (string | undefined)[]> = {};
  const mark = (where: string) => (seen[where] ??= []).push(als.getStore());

  function wrapped() {
    for (const k of Object.keys(seen)) delete seen[k];
    const inner = new MemoryApprovalStore();
    const approvals = {
      create: (p: Parameters<typeof inner.create>[0]) => (mark('create'), inner.create(p)),
      get: inner.get.bind(inner), list: inner.list.bind(inner),
      transition: (...a: Parameters<typeof inner.transition>) => (mark(`transition:${a[2]}`), inner.transition(...a)),
    };
    const audit = { record: async () => void mark('audit') };
    const gate = createGate({
      can, approvals, audit,
      wrap: (a, fn) => als.run(`ctx-${a.id}`, fn),
      tools: [defineTool({
        name: 'maybe', description: 'x', permission: 'comments.reply', input: z.object({ text: z.string() }),
        requiresApproval: (a) => (mark('requiresApproval'), a.text === 'gate'),
        run: () => (mark('run'), 'ok'),
      })],
    });
    return gate;
  }

  it('encloses requiresApproval, the store and the audit for an agent call', async () => {
    const gate = wrapped();
    await gate.call(agent('ADMIN'), 'maybe', { text: 'gate' });
    await gate.call(agent('ADMIN'), 'maybe', { text: 'go' });
    expect(Object.keys(seen).sort()).toEqual(['audit', 'create', 'requiresApproval', 'run']);
    for (const v of Object.values(seen)) expect(new Set(v)).toEqual(new Set(['ctx-key-ADMIN']));
  });

  it('encloses denial audit and the approved execution (run, audit, transition) with the agent, not the approver', async () => {
    const gate = wrapped();
    await expect(gate.call(agent('VIEWER'), 'maybe', { text: 'x' })).rejects.toMatchObject({ status: 403 });
    expect(seen.audit).toEqual(['ctx-key-VIEWER']);
    const r = await gate.call(agent('ADMIN'), 'maybe', { text: 'gate' });
    for (const k of Object.keys(seen)) delete seen[k];
    await gate.approve((r as { proposalId: string }).proposalId, human('ADMIN'));
    expect(seen.run).toEqual(['ctx-key-ADMIN']);
    expect(seen['transition:EXECUTED']).toEqual(['ctx-key-ADMIN']);
    expect(seen['transition:APPROVED']).toEqual([undefined]); // the person's own context
    expect(seen.audit).toEqual([undefined, 'ctx-key-ADMIN']); // proposal.approved (person), tool.executed (agent)
  });
});

describe('tenant-scoped get', () => {
  it('MemoryApprovalStore hides other tenants and passes the approver tenant from the gate', async () => {
    const { gate, approvals } = setup();
    const r = (await gate.call(agent('ADMIN'), 'post_publish', { text: 'hi' })) as { proposalId: string };
    expect(await approvals.get(r.proposalId, 't2')).toBeNull();
    expect((await approvals.get(r.proposalId, 't1'))?.id).toBe(r.proposalId);
    expect((await approvals.get(r.proposalId))?.id).toBe(r.proposalId);
    const spy = vi.spyOn(approvals, 'get');
    await expect(gate.approve(r.proposalId, human('ADMIN', { tenantId: 't2' }))).rejects.toMatchObject({ status: 404 });
    await expect(gate.proposal(r.proposalId, human('ADMIN', { tenantId: 't2' }))).rejects.toMatchObject({ status: 404 });
    expect(spy.mock.calls).toEqual([[r.proposalId, 't2'], [r.proposalId, 't2']]);
  });
});
