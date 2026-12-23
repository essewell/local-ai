// Packaged app left idle: does it keep answering? Pings once a minute, then casts. `node soak.mjs [minutes]`
import assert from 'node:assert';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startFakeOllama } from '../../test/fake-ollama.js';

const here = fileURLToPath(new URL('.', import.meta.url));
const dir = fs.mkdtempSync(join(os.tmpdir(), 'spud-soak-'));
const fake = await startFakeOllama({ models: { 'fake:slow': { size: 4 * 1024 ** 3 } } });
const port = Number(process.argv[3] ?? 4896);
const url = `http://127.0.0.1:${port}`;
const app = spawn(join(here, 'dist/win-unpacked/SpudDeckTrial.exe'), [`--user-data-dir=${join(dir, 'profile')}`], { stdio: 'ignore',
  env: { ...process.env, LOCAL_AI_PORT: String(port), LOCAL_AI_OLLAMA_URL: fake.url, LOCAL_AI_FAKE_GPU: '12282,1536', LOCAL_AI_DATA_DIR: join(dir, 'data'), LOCAL_AI_WORKSPACE: join(dir, 'ws') } });
let exit = null; app.on('exit', (code) => { exit = code; });
try {
  await new Promise((r) => setTimeout(r, 5000));
  const minutes = Number(process.argv[2] ?? 20);
  for (let m = 0; m <= minutes; m++) {
    assert.equal(exit, null, `app exited with ${exit} at minute ${m}`);
    assert.ok((await fetch(url + '/api/status')).ok, `not answering at minute ${m}`);
    if (m < minutes) await new Promise((r) => setTimeout(r, 60000));
  }
  const [agent] = await (await fetch(url + '/api/agents')).json();
  const run = await fetch(url + '/api/runs', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ agentId: agent.id, prompt: 'hello' }) });
  assert.ok(run.ok, 'cast failed after idle');
  console.log(`OK: answered every minute for ${minutes} minutes, then took a cast`);
} catch (e) {
  console.log(`FAILED: ${e.message}`); process.exitCode = 1;
} finally {
  try { console.log(fs.readFileSync(join(dir, 'profile/spuddeck-trial.log'), 'utf8')); } catch {}
  app.kill(); await fake.close(); await new Promise((r) => setTimeout(r, 2000));
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
}
