# Contributing

Thanks for helping. Issues and discussions in English or Spanish are both welcome. Code, comments and docs are in English.

## Setup

```bash
pnpm install
pnpm test        # builds core, then runs vitest in every package
pnpm type-check
pnpm build
```

Node 20+ and pnpm 12 (pinned in `packageManager`).

## Rules

- Every feature or fix ships with a test. Run `pnpm test && pnpm type-check` before opening a PR.
- TypeScript strict. Business errors are `HumanGateError(message, status, code)`, never bare strings.
- `@iikno/humangate` (core) has zero runtime dependencies. Do not add any.
- Public functions get a short JSDoc that says why, not what.
- Never commit secrets or app-specific code from private projects.
