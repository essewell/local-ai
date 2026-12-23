// Memory of the app: bare Electron (dev and packaged) vs the same UI in Edge/Chrome plus `node server.js`.
// Real server, fake Ollama (endless stream), fake 12 GB GPU: no model is loaded. `node harness.mjs [--verify] [targets...]`
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startFakeOllama } from '../../test/fake-ollama.js';

const here = fileURLToPath(new URL('.', import.meta.url));
const root = join(here, '../..');
const verify = process.argv.includes('--verify'); // separate pass: asks each window what it shows, over DevTools
const [IDLE_WAIT, IDLE_N, BUSY_WAIT, BUSY_N] = verify ? [8, 1, 8, 1] : [60, 5, 15, 10];
const sleep = (s) => new Promise((r) => setTimeout(r, s * 1000));
const median = (v) => { const s = [...v].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const sample = (ids, match) => JSON.parse(execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command',
  `& '${join(here, 'measure/measure.ps1')}' -Once -RootId ${ids.join(',') || '@()'} -CommandLineMatch '${match}'`], { encoding: 'utf8', maxBuffer: 1e7 }));

const fake = await startFakeOllama({ models: { 'fake:slow': { size: 4 * 1024 ** 3 } } });
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const TARGETS = {
  'electron-dev': { exe: join(here, 'node_modules/electron/dist/electron.exe'), args: ['.'] },
  'electron-packaged': { exe: join(here, 'dist/win-unpacked/SpudDeckTrial.exe'), args: [] },
  edge: { browser: EDGE }, chrome: { browser: CHROME },
  'edge-blank': { browser: EDGE, blank: true }, 'chrome-blank': { browser: CHROME, blank: true },
};

async function devtoolsText(profile) {
  const port = fs.readFileSync(join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0];
  const page = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === 'page' && t.url.startsWith('http'));
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => { ws.onopen = r; });
  const reply = new Promise((r) => { ws.onmessage = (m) => r(JSON.parse(m.data)); });
  ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: 'document.body.innerText', returnByValue: true } }));
  const text = (await reply).result.result.value;
  ws.close();
  return { url: page.url, ticks: (text.match(/tick\d+/g) ?? []).length };
}

async function run(name, port) {
  const t = TARGETS[name];
  const dir = fs.mkdtempSync(join(os.tmpdir(), 'spud-mem-'));
  const profile = join(dir, 'profile');
  const env = { ...process.env, LOCAL_AI_PORT: String(port), LOCAL_AI_OLLAMA_URL: fake.url, LOCAL_AI_FAKE_GPU: '12282,1536',
    LOCAL_AI_DATA_DIR: join(dir, 'data'), LOCAL_AI_WORKSPACE: join(dir, 'workspace') };
  const url = `http://127.0.0.1:${port}`;
  const debug = verify ? ['--remote-debugging-port=0'] : [];
  const kids = [];
  const t0 = Date.now(); const start = (exe, args, cwd) => { const c = spawn(exe, args, { env: { ...env, ELECTRON_ENABLE_LOGGING: '1' }, cwd, stdio: ['ignore', 'pipe', 'pipe'] }); c.stdout.on('data', (d) => process.stderr.write('[app] ' + d)); c.stderr.on('data', (d) => process.stderr.write('[app!] ' + d)); c.on('exit', (code, sig) => console.error('[exit]', c.pid, code, sig, ((Date.now() - t0) / 1000).toFixed(1) + 's')); kids.push(c); return c; };
  const roots = [];
  const up = async () => { for (let i = 0; i < 60; i++) { try { if ((await fetch(url + '/api/status')).ok) return; } catch {} await sleep(0.5); } throw new Error(`${name}: server never came up`); };
  try {
    if (t.browser) {
      if (!t.blank) { roots.push(start(process.execPath, ['--disable-warning=ExperimentalWarning', 'server.js'], root).pid); await up(); }
      start(t.browser, [`--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--window-size=1280,800', ...debug, t.blank ? 'about:blank' : url], dir);
    } else {
      roots.push(start(t.exe, [...t.args, `--user-data-dir=${profile}`, ...debug], here).pid);
      await up();
    }
    const match = t.browser ? profile : '';
    const phase = async (wait, n, gap) => { await sleep(wait); const out = []; for (let i = 0; i < n; i++) { out.push(sample(roots, match)); await sleep(gap); } return out; };
    const sum = (s) => ({ wsMB: median(s.map((x) => x.wsMB)), commitMB: median(s.map((x) => x.commitMB)), wsMaxMB: Math.max(...s.map((x) => x.wsMB)), processes: median(s.map((x) => x.count)), last: s.at(-1).processes });
    const result = { idle: sum(await phase(IDLE_WAIT, IDLE_N, 5)) };
    if (!t.blank) {
      const [agent] = await (await fetch(url + '/api/agents')).json();
      const post = (path, body) => fetch(url + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());
      const { id, runId } = await post('/api/runs', { agentId: agent.id, prompt: 'Write a very long story about a potato.' });
      const rid = runId ?? id;
      result.streaming = sum(await phase(BUSY_WAIT, BUSY_N, 3));
      const after = await (await fetch(`${url}/api/run?id=${rid}`)).json();
      result.runStatus = after.run.status;
      if (verify) result.seenInUi = await devtoolsText(profile);
      await post(`/api/runs/stop?id=${rid}`, {});
    }
    return result;
  } catch (e) {
    try { console.error(fs.readFileSync(join(profile, 'spuddeck-trial.log'), 'utf8')); } catch {}
    throw e;
  } finally {
    // only PIDs we spawned or found under our own temp profile
    const mine = sample(kids.map((k) => k.pid), t.browser ? profile : '').processes.map((p) => p.id);
    for (const id of mine) { try { process.kill(id); } catch {} }
    await sleep(2);
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  }
}

const wanted = process.argv.slice(2).filter((a) => a !== '--verify');
const results = {};
let port = 4890;
for (const name of wanted.length ? wanted : Object.keys(TARGETS)) {
  results[name] = await run(name, port++);
  const { idle, streaming, runStatus, seenInUi } = results[name];
  console.log(name, JSON.stringify({ idle: [idle.wsMB, idle.commitMB, idle.processes], streaming: streaming && [streaming.wsMB, streaming.commitMB, streaming.wsMaxMB], runStatus, seenInUi }));
}
fs.writeFileSync(join(here, verify ? 'results-verify.log' : 'results.json'), JSON.stringify(results, null, 1));
await fake.close();
