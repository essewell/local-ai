// End to end: unzip the laptop zip, run Measure-memory.cmd, press its message boxes. Then again, killing the app mid-test.
// Fake Ollama, fake GPU: no model is loaded. `node verify-measure.mjs` after `npm run dist`.
import assert from 'node:assert';
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startFakeOllama } from '../../test/fake-ollama.js';

const here = fileURLToPath(new URL('.', import.meta.url));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ps = (script, env = {}) => execFileSync('powershell', ['-NoProfile', '-EncodedCommand', Buffer.from("$ProgressPreference='SilentlyContinue';" + script, 'utf16le').toString('base64')], { env: { ...process.env, ...env }, encoding: 'utf8' }).trim();
// prints the box's text and presses its button, or prints nothing if there is no box
const press = () => ps(`Add-Type -Namespace W -Name U -MemberDefinition '
[DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr FindWindow(string c, string t);
[DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr FindWindowEx(IntPtr p, IntPtr a, string c, string t);
[DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, System.Text.StringBuilder s, int n);
[DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr h, uint m, IntPtr w, IntPtr l);'
  $h = [W.U]::FindWindow('#32770', 'SpudDeck memory test'); if ($h -eq [IntPtr]::Zero) { return }
  $label = [W.U]::FindWindowEx($h, [IntPtr]::Zero, 'Static', [NullString]::Value); $sb = New-Object System.Text.StringBuilder 1000
  [void][W.U]::GetWindowText($label, $sb, 1000); "$sb"
  [void][W.U]::SendMessage([W.U]::FindWindowEx($h, [IntPtr]::Zero, 'Button', [NullString]::Value), 0xF5, [IntPtr]::Zero, [IntPtr]::Zero)`);
async function box(pattern) {
  for (let i = 0; i < 90; i++) { const text = press(); if (text) { console.log('box:', text.split('\n')[0]); assert.match(text, pattern); return; } await sleep(1000); }
  throw new Error(`no box matching ${pattern}`);
}

assert.equal(ps("@(Get-Process SpudDeckTrial -ErrorAction SilentlyContinue).Count"), '0', 'close SpudDeckTrial first');
const dir = fs.mkdtempSync(join(os.tmpdir(), 'spud-zip-'));
ps('Expand-Archive -LiteralPath $env:Z -DestinationPath $env:D', { Z: join(here, 'dist/SpudDeckTrial-0.0.1-win.zip'), D: join(dir, 'app') });
for (const f of ['SpudDeckTrial.exe', 'Get-model.cmd', 'Measure-memory.cmd', 'measure.ps1']) assert.ok(fs.existsSync(join(dir, 'app', f)), `${f} missing from zip`);

const fake = await startFakeOllama({ models: { 'fake:slow': { size: 4 * 1024 ** 3 } } });
const url = 'http://127.0.0.1:4895';
const env = { ...process.env, LOCAL_AI_PORT: '4895', LOCAL_AI_OLLAMA_URL: fake.url, LOCAL_AI_FAKE_GPU: '12282,1536', LOCAL_AI_DATA_DIR: join(dir, 'data'), LOCAL_AI_WORKSPACE: join(dir, 'ws') };
const results = join(dir, 'app/memory-results.txt');

const startApp = async () => {
  const app = spawn(join(dir, 'app/SpudDeckTrial.exe'), [`--user-data-dir=${join(dir, 'profile')}`], { env, stdio: 'ignore' });
  for (let i = 0; ; i++) { try { if ((await fetch(url + '/api/status')).ok) break; } catch {} assert.ok(i < 60, 'app never came up'); await sleep(500); }
  const c = spawn('cmd', ['/c', join(dir, 'app', 'Measure-memory.cmd'), '-IdleWait', '5'], { cwd: join(dir, 'app'), env, stdio: ['ignore', 'pipe', 'pipe'] }); c.stdout.pipe(process.stdout); c.stderr.pipe(process.stdout);
  return app;
};

async function dies() {
  const app = await startApp();
  await box(/Step 1 of 2/);
  app.kill();
  await box(/closed during the test/);
  assert.ok(!fs.existsSync(results), 'wrote a result for a dead app');
}

async function full() {
  const app = await startApp();
  try {
    await box(/Step 1 of 2/);
    // the second box blocks until pressed, so start the answer first
    for (let i = 0; i < 120 && !ps("[bool](Get-Process | Where-Object MainWindowTitle -eq 'SpudDeck memory test')").includes('True'); i++) await sleep(1000);
    const [agent] = await (await fetch(url + '/api/agents')).json();
    const run = await fetch(url + '/api/runs', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ agentId: agent.id, prompt: 'Write a very long story about a potato.' }) });
    assert.ok(run.ok, 'cast failed');
    await box(/Step 2 of 2/);
    await box(/Done/);
    const text = fs.readFileSync(results, 'utf8');
    assert.match(text, /IDLE \(private memory, MB\): median [1-9]/);
    assert.match(text, /ANSWERING \(private memory, MB\): median [1-9]/);
    const [, idleProcesses] = text.match(/IDLE processes: (\d+)/);
    const rows = text.split('type        name')[1].match(/SpudDeckTrial\.exe/g).length;
    assert.equal(Number(idleProcesses), rows, 'process count is wrong');
    console.log(text);
  } finally { app.kill(); await sleep(2000); }
}

try {
  await full();
  fs.rmSync(results);
  await dies();
  console.log('OK: full run and app-died run');
} finally {
  await fake.close();
  await sleep(2000);
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
}
