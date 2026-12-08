import { agentKey, startApp } from './app.js';
import { runAgent } from './agent.js';

// Starts the server, plays the agent against it, exits non-zero if the story breaks.
const { app, url } = await startApp();
try {
  const { pending, decided, events } = await runAgent(url, agentKey.secret);
  const actions = events.map((e) => e.action);
  if (pending.status !== 'pending_approval' || decided.status !== 'EXECUTED' || !actions.includes('tool.executed')) throw new Error('demo story broke');
  console.log('\nDone.');
} catch (e) {
  console.error(e);
  process.exitCode = 1;
} finally {
  await app.close();
}
