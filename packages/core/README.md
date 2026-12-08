# @iikno/humangate

Framework-agnostic guardrails for AI agents that call your backend over MCP: scoped API keys, rate limits, role-filtered tools, a human approval gate and a JSON audit trail. Zero runtime dependencies.

```bash
pnpm add @iikno/humangate zod @modelcontextprotocol/sdk
```

```ts
import { z } from 'zod';
import { agentActor, authenticate, createGate, defineTool, MemoryApprovalStore } from '@iikno/humangate';
import { handleMcpRequest } from '@iikno/humangate/mcp';

const gate = createGate({
  can, // (role, permission) => boolean
  approvals: new MemoryApprovalStore(),
  tools: [
    defineTool({
      name: 'send_email',
      description: 'Send an email',
      permission: 'email.send',
      requiresApproval: true, // the agent gets pending_approval until a person approves
      input: z.object({ to: z.email(), body: z.string() }),
      run: ({ to, body }) => sendEmail(to, body),
    }),
  ],
});

// In your HTTP handler:
const actor = agentActor(await authenticate(keyStore, req.headers.authorization));
await handleMcpRequest(gate, actor, req, res, body);
```

Node 20+, ESM only. Full docs: https://github.com/iikno/HumanGate#readme
