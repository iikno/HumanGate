import { PrismaLibSql } from '@prisma/adapter-libsql';
import { beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { authenticate, createGate, defineTool, generateApiKey, type Actor } from '@iikno/humangate';
import { PrismaApprovalStore, PrismaKeyStore } from '../src/index.js';
import { PrismaClient } from './generated/client.js';

const prisma = new PrismaClient({ adapter: new PrismaLibSql({ url: new URL('./.tmp/dev.db', import.meta.url).href }) });
const store = new PrismaApprovalStore(prisma.agentProposal);
const keys = new PrismaKeyStore(prisma.agentKey);

const agent: Actor = { type: 'agent', id: 'k1', role: 'EDITOR', tenantId: 't1', onBehalfOf: 'u1' };
const proposal = (extra = {}) => ({ tool: 'post_publish', args: { text: 'hi' }, proposedBy: agent, tenantId: 't1', ...extra });

beforeEach(async () => {
  await prisma.agentProposal.deleteMany();
  await prisma.agentKey.deleteMany();
});

describe('PrismaApprovalStore', () => {
  it('creates, gets and lists newest first, scoped by tenant and status', async () => {
    const a = await store.create(proposal());
    expect(a).toMatchObject({ status: 'PENDING', args: { text: 'hi' }, proposedBy: agent, tenantId: 't1' });
    await new Promise((r) => setTimeout(r, 5));
    const b = await store.create(proposal({ tenantId: 't2' }));
    const c = await store.create(proposal());
    expect(await store.get(a.id)).toEqual(a);
    expect(await store.get('nope')).toBeNull();
    expect((await store.list({ tenantId: 't1' })).map((p) => p.id)).toEqual([c.id, a.id]);
    expect((await store.list({ tenantId: 't2' })).map((p) => p.id)).toEqual([b.id]);
    expect(await store.list({ status: 'APPROVED' })).toEqual([]);
    expect(await store.list({ limit: 1 })).toHaveLength(1);
  });

  it('transitions with a patch and persists it', async () => {
    const p = await store.create(proposal());
    const decidedAt = new Date();
    const out = await store.transition(p.id, 'PENDING', 'APPROVED', { decidedBy: { type: 'human', id: 'u2' }, decidedAt, reason: 'ok' });
    expect(out).toMatchObject({ status: 'APPROVED', decidedBy: { type: 'human', id: 'u2' }, reason: 'ok' });
    expect(out?.decidedAt?.getTime()).toBe(decidedAt.getTime());
    const done = await store.transition(p.id, 'APPROVED', 'EXECUTED', { result: { sent: true } });
    expect(done).toMatchObject({ status: 'EXECUTED', result: { sent: true }, reason: 'ok' });
  });

  it('refuses a transition from the wrong status and leaves the row alone', async () => {
    const p = await store.create(proposal());
    expect(await store.transition(p.id, 'APPROVED', 'EXECUTED')).toBeNull();
    expect(await store.transition('nope', 'PENDING', 'APPROVED')).toBeNull();
    expect((await store.get(p.id))?.status).toBe('PENDING');
  });

  it('lets exactly one of two concurrent approvals win', async () => {
    const p = await store.create(proposal());
    const results = await Promise.all([
      store.transition(p.id, 'PENDING', 'APPROVED', { decidedBy: { type: 'human', id: 'a' } }),
      store.transition(p.id, 'PENDING', 'APPROVED', { decidedBy: { type: 'human', id: 'b' } }),
    ]);
    expect(results.filter(Boolean)).toHaveLength(1);
  });
});

describe('PrismaKeyStore', () => {
  it('finds a key by hash, maps nullable columns and touches lastUsedAt', async () => {
    const k = generateApiKey();
    const row = await prisma.agentKey.create({
      data: { hash: k.hash, displayPrefix: k.displayPrefix, role: 'EDITOR', tenantId: 't1', createdBy: 'u1', metadata: '{"replyDirect":true}' },
    });
    expect(await keys.findByHash(k.hash)).toMatchObject({ id: row.id, role: 'EDITOR', tenantId: 't1', createdBy: 'u1', metadata: { replyDirect: true } });
    expect(await keys.findByHash('missing')).toBeNull();
    const at = new Date();
    await keys.touch(row.id, at);
    expect((await prisma.agentKey.findUnique({ where: { id: row.id } }))?.lastUsedAt?.getTime()).toBe(at.getTime());
  });
});

describe('gate end to end', () => {
  it('authenticates, parks the call as PENDING, executes once on approve, and rejects a second approve', async () => {
    const k = generateApiKey();
    await prisma.agentKey.create({ data: { hash: k.hash, displayPrefix: k.displayPrefix, role: 'ADMIN', tenantId: 't1', createdBy: 'u1' } });
    const published: string[] = [];
    const gate = createGate({
      can: () => true,
      approvals: store,
      tools: [defineTool({
        name: 'post_publish', description: 'Publish', permission: 'posts.publish', requiresApproval: true,
        input: z.object({ text: z.string() }), run: ({ text }) => { published.push(text); return { published: text }; },
      })],
    });
    const key = await authenticate(keys, `Bearer ${k.secret}`);
    const actor: Actor = { type: 'agent', id: key.id, role: key.role, ...(key.tenantId && { tenantId: key.tenantId }), onBehalfOf: key.createdBy };
    const human: Actor = { type: 'human', id: 'u2', role: 'ADMIN', tenantId: 't1' };

    const pending = await gate.call(actor, 'post_publish', { text: 'hello' });
    expect(pending).toMatchObject({ status: 'pending_approval' });
    expect(published).toEqual([]);
    const id = (pending as { proposalId: string }).proposalId;

    await gate.approve(id, human);
    expect(published).toEqual(['hello']);
    expect(await store.get(id)).toMatchObject({ status: 'EXECUTED', result: { published: 'hello' } });

    await expect(gate.approve(id, human)).rejects.toMatchObject({ status: 409 });
    expect(published).toEqual(['hello']);
  });
});
