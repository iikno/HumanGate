import { execFileSync } from 'node:child_process';
import { expect, it } from 'vitest';

it('demo runs the full story and exits 0', () => {
  const out = execFileSync('node', ['dist/demo.js'], { encoding: 'utf8' });
  expect(out).toContain('status: pending_approval');
  expect(out).toContain('EXECUTED');
  expect(out).toMatch(/proposal\.created[\s\S]*proposal\.approved[\s\S]*tool\.executed/);
}, 30_000);
