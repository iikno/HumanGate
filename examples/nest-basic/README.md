# nest-basic

The smallest app that tells the humangate story. An AI agent connects over MCP to a NestJS orders service:

- `orders_list` is read-only and runs immediately.
- `refund_issue` is marked `@RequiresApproval()`. The agent gets `pending_approval`, a person approves it, and it runs **as the agent**.
- Every step lands in the audit log.

Everything is in memory. People are "authenticated" with a fake `x-user` header: replace it with your own auth.

## Run it

From the repo root (needs Node 20+ and pnpm):

```bash
pnpm install
pnpm --filter nest-basic demo   # starts the server, plays the agent, prints each step, exits
```

Or run the two halves yourself:

```bash
pnpm --filter nest-basic start                     # prints the agent key once
HG_KEY=hg_... pnpm --filter nest-basic agent       # the AI agent (MCP client)
```

Files: `src/app.ts` (tools, roles, key, approval endpoints), `src/agent.ts` (the agent), `src/demo.ts` (glue).
`scripts/render-demo-gif.py` turns the demo's real output into `assets/readme/demo.gif`.
