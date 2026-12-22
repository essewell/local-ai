#!/usr/bin/env node
// Start: `npm start` (or `node server.js`). Binds 127.0.0.1 only.
import { createApp } from './src/app.js';
import { config } from './src/config.js';

const app = createApp();
try {
  const port = await app.listen();
  console.log(`local-ai is on the ice: http://127.0.0.1:${port}  (Ollama: ${config.ollamaUrl})`);
  if (app.runs.orphanedAtStart) console.log(`Marked ${app.runs.orphanedAtStart} run(s) interrupted by the last shutdown.`);
} catch (e) {
  if (e.code === 'EADDRINUSE') console.error(`Port ${config.port} is busy. Set LOCAL_AI_PORT to another port and retry.`);
  else console.error(e);
  process.exit(1);
}

const shutdown = async () => { await app.close(); process.exit(0); };
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
