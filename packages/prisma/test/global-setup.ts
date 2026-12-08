import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// Builds a throwaway SQLite DB and the Prisma client so `pnpm test` works from a clean checkout.
export default function setup() {
  const root = fileURLToPath(new URL('..', import.meta.url));
  rmSync(`${root}test/.tmp`, { recursive: true, force: true });
  mkdirSync(`${root}test/.tmp`, { recursive: true });
  const prisma = (...args: string[]) => execFileSync('pnpm', ['exec', 'prisma', ...args], { cwd: root, stdio: 'inherit', shell: process.platform === "win32" });
  prisma('generate');
  prisma('db', 'push');
}
