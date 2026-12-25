// `npm run dev:fake`: the real app on port 4871 against a fake Ollama and a fake 12 GB GPU. No models load, the GPU
// stays free, and every state (spill, OOM, tools, tic-tac-toe) can be produced on demand for UI work and screenshots.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startFakeOllama, DEMO_MODELS } from '../test/fake-ollama.js';

const port = Number(process.env.SPUDDECK_PORT ?? 4871);
const dir = process.env.SPUDDECK_DATA_DIR ?? path.join(os.tmpdir(), 'spuddeck-demo');
fs.mkdirSync(dir, { recursive: true });
// FAKE_BLANK=1 shows a computer with no models yet, for working on the first-run setup.
const catalog = process.env.FAKE_BLANK ? {} : { ...DEMO_MODELS, 'fake:oom': { size: 4 * 1024 ** 3, behavior: 'oom' } };
const fake = await startFakeOllama({ models: { ...catalog }, tokenMs: Number(process.env.FAKE_TOKEN_MS ?? 45) });
fake.knobs.pullStepMs = 1500;

process.env.SPUDDECK_DATA_DIR = dir;
process.env.SPUDDECK_WORKSPACE = path.join(dir, 'workspace');
const { createApp } = await import('../src/app.js');
const { createOllama } = await import('../src/ollama.js');

let used = 1536; // desktop share; Ollama's share is added from the fake /api/ps
const app = createApp({
  ollama: createOllama(fake.url),
  workspaceDir: path.join(dir, 'workspace'),
  gpuQuery: async () => {
    const ps = await fetch(fake.url + '/api/ps').then((r) => r.json());
    const ollama = ps.models.reduce((s, m) => s + m.size_vram, 0) / 1024 ** 2;
    return { ok: true, name: 'NVIDIA GeForce RTX 4070 SUPER (fake)', totalMiB: 12282, usedMiB: Math.round(used + ollama), utilPct: ps.models.length ? 87 : 3, tempC: ps.models.length ? 61 : 41 };
  },
});
const p = await app.listen(port);
console.log(`SpudDeck DEMO (fake Ollama ${fake.url}, data ${dir}) on http://127.0.0.1:${p}`);
