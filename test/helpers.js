// Boots the real app against the fake Ollama, a fake 12 GB GPU, an in-memory DB and a temp workspace.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startFakeOllama } from './fake-ollama.js';

export async function boot({ gpuUsedMiB = 1500 } = {}) {
  const fake = await startFakeOllama();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'local-ai-test-'));
  process.env.LOCAL_AI_FAKE_GPU = `12282,${gpuUsedMiB}`;
  const { createApp } = await import('../src/app.js');
  const { createOllama } = await import('../src/ollama.js');
  const { openDb } = await import('../src/db.js');
  const { queryNvidiaSmi } = await import('../src/gpu.js');
  const gpuState = { totalMiB: 12282, usedMiB: gpuUsedMiB };
  const app = createApp({
    db: openDb(':memory:'), ollama: createOllama(fake.url), workspaceDir: path.join(tmp, 'ws'),
    gpuQuery: async () => ({ ok: true, name: 'Fake 4070', utilPct: 0, tempC: 40, ...gpuState }),
  });
  const port = await app.listen(0);
  const base = `http://127.0.0.1:${port}`;
  const api = async (method, p, body) => {
    const res = await fetch(base + p, { method, headers: body !== undefined ? { 'content-type': 'application/json' } : {}, body: body !== undefined ? JSON.stringify(body) : undefined });
    const json = await res.json();
    return { status: res.status, json };
  };
  return {
    app, fake, base, api, tmp, gpuState, queryNvidiaSmi,
    get: (p) => api('GET', p),
    post: (p, body = {}) => api('POST', p, body),
    async close() { await app.close(); app.db.close(); await fake.close(); fs.rmSync(tmp, { recursive: true, force: true }); },
  };
}

export async function until(fn, { timeoutMs = 4000, stepMs = 20 } = {}) {
  const t0 = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - t0 > timeoutMs) throw new Error('until() timed out');
    await new Promise((r) => setTimeout(r, stepMs));
  }
}

export async function makeAgent(t, model, extra = {}) {
  const { json } = await t.post('/api/agents', { name: `Test ${model}`, personality: 'Test agent.', model, num_ctx: 4096, ...extra });
  return json;
}

export async function finishedRun(t, runId) {
  return until(async () => {
    const { json } = await t.get(`/api/run?id=${runId}`);
    return ['done', 'failed', 'stopped', 'interrupted'].includes(json.run?.status) ? json : null;
  });
}
