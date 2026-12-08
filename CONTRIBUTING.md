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

## Releasing

Releases use npm Trusted Publishing (OIDC). There is no `NPM_TOKEN`; each package is linked on npmjs.com to this repo and `release.yml`.

1. Bump `version` in every `packages/*/package.json`.
2. Update `CHANGELOG.md`.
3. Commit, then tag and push: `git tag vX.Y.Z && git push origin vX.Y.Z`.

The workflow tests, builds and publishes core, nestjs and prisma in that order. A package whose version is already on npm is skipped, so a failed run can be re-run.
