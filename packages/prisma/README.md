# @iikno/humangate-prisma

Prisma-backed `KeyStore` and `ApprovalStore` for [humangate](https://github.com/iikno/HumanGate#readme), tested on SQLite, with a schema portable to MySQL and PostgreSQL. Approve/reject is a compare-and-set `UPDATE`, so two people can never decide the same proposal.

```bash
pnpm add @iikno/humangate-prisma @iikno/humangate
```

Copy the `AgentKey` and `AgentProposal` models from `node_modules/@iikno/humangate-prisma/schema.prisma` into your own schema and migrate. Model names are free. On MySQL add `@db.Text` to the JSON columns (see the comments in that file).

```ts
import { PrismaApprovalStore, PrismaKeyStore } from '@iikno/humangate-prisma';

const approvals = new PrismaApprovalStore(prisma.agentProposal);
const keyStore = new PrismaKeyStore(prisma.agentKey);
```

Options for `PrismaApprovalStore` (second argument):

- `json: 'text' | 'native'`: `'text'` (default) stores JSON in `String` columns. `'native'` passes objects to `Json` columns (MySQL/PostgreSQL) without double-encoding; then change `args`, `proposedBy`, `decidedBy` and `result` to `Json`/`Json?` in your model.
- `id: () => string`: id generator, default `crypto.randomUUID()`; use a UUID v7 function for ordered ids.

`PrismaKeyStore` reads `metadata` from a `String` column (JSON text) or a `Json` column (object).

Pass them to `HumanGateModule.forRoot({ keyStore, approvals, can })` or `createGate({ approvals, ... })`. Needs no Prisma runtime of its own. Node 20+, ESM only.

Full docs: https://github.com/iikno/HumanGate#readme
