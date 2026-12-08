import { agentKey, startApp } from './app.js';

const { url } = await startApp(3000);
console.log(`nest-basic listening on ${url}  (MCP at ${url}/mcp)`);
console.log(`Agent key (shown once): ${agentKey.secret}`);
console.log(`Run the agent:  HG_KEY=${agentKey.secret} pnpm agent`);
