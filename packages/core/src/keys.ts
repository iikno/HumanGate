import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { HumanGateError } from './types.js';

/**
 * Agent API keys. The secret is shown once; only its SHA-256 is stored.
 * A high-entropy random secret (32 bytes) does not need a slow hash like argon2: SHA-256 is enough and lets you look it up by unique index.
 */
export interface AgentKey {
  id: string;
  role: string;
  tenantId?: string;
  createdBy: string;
  expiresAt?: Date | null;
  revokedAt?: Date | null;
  /** Free-form per-key options, e.g. `{ autoApprove: ['reply_comment'] }`. */
  metadata?: Record<string, unknown>;
}

export type KeyStatus = 'ACTIVE' | 'EXPIRED' | 'REVOKED';

/** Implement against your database. `findByHash` must not be tenant-scoped: the tenant is unknown until the key is found. */
export interface KeyStore {
  findByHash(hash: string): Promise<AgentKey | null>;
  /** Optional: record last use. Called fire-and-forget; throttle it on your side (e.g. once per minute). */
  touch?(id: string, at: Date): Promise<void>;
}

export const DEFAULT_PREFIX = 'hg_';

export const hashApiKey = (secret: string) => createHash('sha256').update(secret).digest('hex');

export interface GeneratedKey {
  /** Show this to the user once. Never store it. */
  secret: string;
  /** Store this (unique index). */
  hash: string;
  /** First chars after the prefix, safe to display so people can tell keys apart. */
  displayPrefix: string;
}

export function generateApiKey(prefix = DEFAULT_PREFIX): GeneratedKey {
  if (!/^[a-z][a-z0-9]{1,15}_$/.test(prefix)) throw new HumanGateError('Prefix must look like "abc_"', 400, 'invalid_prefix');
  const body = randomBytes(32).toString('base64url');
  const secret = `${prefix}${body}`;
  return { secret, hash: hashApiKey(secret), displayPrefix: body.slice(0, 8) };
}

/** Extracts the secret from `Authorization: Bearer <prefix>...`. Returns null for anything else (e.g. a user JWT). */
export function parseBearer(header: string | undefined | null, prefix = DEFAULT_PREFIX): string | null {
  if (!header) return null;
  const m = /^Bearer (\S+)$/.exec(header);
  const token = m?.[1];
  return token && token.startsWith(prefix) && token.length > prefix.length ? token : null;
}

export function keyStatus(key: Pick<AgentKey, 'expiresAt' | 'revokedAt'>, now = new Date()): KeyStatus {
  if (key.revokedAt) return 'REVOKED';
  if (key.expiresAt && key.expiresAt <= now) return 'EXPIRED';
  return 'ACTIVE';
}

/** Constant-time comparison of two hex hashes (for stores that compare in memory). */
export function hashesEqual(a: string, b: string) {
  const x = Buffer.from(a, 'hex');
  const y = Buffer.from(b, 'hex');
  return x.length === y.length && timingSafeEqual(x, y);
}

/**
 * A key can never have more privilege than the person creating it.
 * `rolesByPrivilege` goes from most to least privileged, e.g. ['ADMIN', 'EDITOR', 'VIEWER'].
 * `superRoles` (e.g. ['SUPER_ADMIN']) bypass the check.
 */
export function assertRoleCeiling(opts: { rolesByPrivilege: readonly string[]; creatorRole: string; keyRole: string; superRoles?: readonly string[] }) {
  const { rolesByPrivilege, creatorRole, keyRole, superRoles = [] } = opts;
  if (superRoles.includes(creatorRole)) return;
  const rank = (r: string) => rolesByPrivilege.indexOf(r);
  if (rank(keyRole) < 0) throw new HumanGateError(`Unknown role ${keyRole}`, 400, 'unknown_role');
  if (rank(creatorRole) < 0 || rank(keyRole) < rank(creatorRole)) throw new HumanGateError('A key cannot have a higher role than its creator', 403, 'role_ceiling');
}

/**
 * Resolves a bearer header into an active key, or throws 401-style errors.
 * Use it from any framework; the Nest adapter wraps it in a guard.
 */
export async function authenticate(store: KeyStore, header: string | undefined | null, opts: { prefix?: string; now?: Date } = {}): Promise<AgentKey> {
  const secret = parseBearer(header, opts.prefix);
  if (!secret) throw new HumanGateError('Missing or malformed agent key', 401, 'unauthorized');
  const key = await store.findByHash(hashApiKey(secret));
  if (!key || keyStatus(key, opts.now) !== 'ACTIVE') throw new HumanGateError('Invalid, expired or revoked agent key', 401, 'unauthorized');
  void store.touch?.(key.id, opts.now ?? new Date())?.catch(() => {});
  return key;
}
