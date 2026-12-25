// First run: look at the computer, get Ollama, pick a Gemma 4 that fits, download it, deal the starting cards.
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { config, MIB_BYTES } from './config.js';
import { Err, LabError, isAbort } from './errors.js';

// Download sizes are Ollama's registry figures for these tags (checked 2026-12-24).
export const GEMMAS = [
  { key: 'e2b', tag: 'gemma4:e2b-it-qat', name: 'Gemma 4 E2B', downloadGB: 4.3, blurb: 'Small and quick. Good for chat, characters and stories.' },
  { key: 'e4b', tag: 'gemma4:e4b-it-qat', name: 'Gemma 4 E4B', downloadGB: 6.1, blurb: 'Smarter, a bit slower. A solid everyday pick.' },
  { key: '12b', tag: 'gemma4:12b-it-qat', name: 'Gemma 4 12B', downloadGB: 7.2, blurb: 'The clever one. Handles tools well on a big graphics card.' },
];

// Cards report a little under their advertised size (a "12 GB" card says 12282 MiB, "16 GB" of RAM about 15.7 GB).
export function suggest({ ramMiB, gpu }) {
  const vram = gpu?.vramMiB ?? 0;
  if (vram >= 11_000) return { key: '12b' };
  if (vram >= 7_500) return { key: 'e4b' };
  if (vram >= 5_500) return { key: 'e2b' };
  if (ramMiB >= 15_000) return { key: 'e2b', note: 'e4b also works here if you do not mind waiting longer.' };
  if (ramMiB >= 7_400) return { key: 'e2b' };
  return { key: 'e2b', tight: true };
}

// A Gemma 4 already on the computer counts, whichever exact tag it came from.
export const installedAs = (g, names) => names.find((n) => n === g.tag) ?? names.find((n) => n.startsWith(`gemma4:${g.key}`)) ?? null;

const ollamaAppPath = () => process.env.SPUDDECK_OLLAMA_APP
  ?? (process.platform === 'win32' ? path.join(process.env.LOCALAPPDATA ?? os.homedir(), 'Programs', 'Ollama', 'ollama app.exe') : '/Applications/Ollama.app');

// Where Ollama keeps models, for the free-disk check.
function freeDiskMiB() {
  let dir = process.env.OLLAMA_MODELS ?? path.join(os.homedir(), '.ollama', 'models');
  while (!fs.existsSync(dir) && path.dirname(dir) !== dir) dir = path.dirname(dir);
  try { const s = fs.statfsSync(dir); return Math.round((s.bavail * s.bsize) / MIB_BYTES); } catch { return null; }
}

// Values travel in env vars, never inside the script text. PSModulePath is dropped so Windows PowerShell finds its own modules.
function powershell(script, env = {}) {
  const clean = { ...process.env, ...env };
  delete clean.PSModulePath;
  return new Promise((resolve, reject) => execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script],
    { env: clean, windowsHide: true, maxBuffer: 1e6 }, (e, out, err) => (e ? reject(new Error(err || e.message)) : resolve(out.trim()))));
}

// Accept only a signature Windows calls Valid AND whose certificate names Ollama's company.
export async function verifyOllamaInstaller(file) {
  const r = JSON.parse(await powershell(`$s = Get-AuthenticodeSignature -LiteralPath $env:F
    $c = $s.SignerCertificate
    [pscustomobject]@{ status = "$($s.Status)"; name = [string]$(if ($c) { $c.GetNameInfo('SimpleName', $false) }); subject = [string]$(if ($c) { $c.Subject }) } | ConvertTo-Json -Compress`, { F: file }));
  return r.status === 'Valid' && r.name === 'Ollama Inc.' && /(^|, )O=Ollama Inc\.(,|$)/.test(r.subject);
}

export function createSetup({ db, bus, ollama, gpu, agents, queue, installerUrl = config.ollamaInstallerUrl, verify = verifyOllamaInstaller, launch }) {
  const open = launch ?? ((file) => spawn(file, [], { detached: true, stdio: 'ignore' }).unref());
  let job = null; // { kind: 'ollama' | 'model', phase, done, total, model, error }
  let ctrl = null;

  const done = () => !!db.get("SELECT 1 FROM settings WHERE key = 'setup_done'") || db.get('SELECT COUNT(*) AS n FROM agents').n > 0;
  const update = (patch) => { job = { ...job, ...patch }; bus.emit('setup', job); };

  async function status() {
    let version = null;
    try { version = (await ollama.version()).version; } catch { /* not running */ }
    let installed = [];
    if (version) installed = (await ollama.tags()).map((t) => t.name);
    if (!gpu.state.at) await gpu.tick();
    const g = gpu.state.gpu;
    const hardware = {
      ramMiB: Math.round(os.totalmem() / MIB_BYTES),
      gpu: g?.ok && g.kind !== 'ram' ? { name: g.name, vramMiB: g.totalMiB } : null,
      diskFreeMiB: freeDiskMiB(),
      cpu: os.cpus()[0]?.model?.trim() ?? null,
    };
    const pick = suggest(hardware);
    return {
      needed: !done(),
      platform: process.platform,
      hardware,
      suggestion: pick,
      ollama: { state: version ? 'running' : fs.existsSync(ollamaAppPath()) ? 'installed' : 'missing', version },
      models: GEMMAS.map((m) => ({ ...m, suggested: m.key === pick.key, installedAs: installedAs(m, installed) })),
      otherModels: installed.filter((n) => !n.startsWith('gemma4') && !/embed/i.test(n)),
      job,
    };
  }

  // One long job at a time, with progress on the event stream. The caller gets an answer straight away.
  function run(kind, extra, work) {
    if (job && !job.error && job.phase !== 'done') return job;
    const mine = ctrl = new AbortController();
    job = { kind, phase: 'starting', done: 0, total: null, error: null, ...extra };
    bus.emit('setup', job);
    // A cancelled job can finish after its replacement has started; only the current one may touch the state.
    work(mine.signal).then(() => { if (ctrl === mine) update({ phase: 'done' }); }, (e) => {
      if (ctrl !== mine) return;
      if (isAbort(e) || mine.signal.aborted) { job = null; bus.emit('setup', { phase: 'cancelled' }); return; }
      if (!(e instanceof LabError)) console.error(e);
      update({ error: e.message });
    });
    return job;
  }

  async function installOllama(signal) {
    if (process.platform !== 'win32') throw Err.invalid('Get Ollama from ollama.com/download, then come back.');
    const file = path.join(os.tmpdir(), 'SpudDeck-OllamaSetup.exe');
    update({ phase: 'downloading' });
    const res = await fetch(installerUrl, { signal });
    if (!res.ok) throw Err.invalid(`ollama.com answered ${res.status}. Try again in a minute.`);
    const total = Number(res.headers.get('content-length')) || null;
    let got = 0, told = 0;
    const body = Readable.fromWeb(res.body).on('data', (c) => {
      got += c.length;
      if (Date.now() - told > config.liveStatsMs) { told = Date.now(); update({ done: got, total }); }
    });
    await pipeline(body, fs.createWriteStream(file), { signal });
    if (total && got !== total) throw Err.invalid('The download stopped early. Try again.');
    update({ phase: 'checking', done: got, total });
    if (!(await verify(file))) { fs.rmSync(file, { force: true }); throw Err.invalid("The file didn't carry Ollama's signature, so SpudDeck deleted it. Get Ollama from ollama.com/download instead."); }
    update({ phase: 'installing' });
    open(file);
    // Ollama's installer is its own window; wait for the server it starts.
    await waitForOllama(signal, config.ollamaInstallWaitMs);
  }

  async function waitForOllama(signal, timeoutMs) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeoutMs) {
      signal.throwIfAborted();
      try { await ollama.version(); return; } catch { /* not yet */ }
      await new Promise((r) => setTimeout(r, config.ollamaWaitPollMs));
    }
    throw Err.invalid("Ollama still isn't answering. Finish its installer, open Ollama from the Start menu, then try again.");
  }

  function getOllama() {
    const app = ollamaAppPath();
    if (fs.existsSync(app)) {
      return run('ollama', {}, async (signal) => { update({ phase: 'opening' }); open(app); await waitForOllama(signal, config.ollamaStartWaitMs); });
    }
    return run('ollama', {}, installOllama);
  }

  function pull(tag) {
    const m = GEMMAS.find((g) => g.tag === tag);
    if (!m) throw Err.invalid('SpudDeck only downloads the Gemma models it offers.');
    const free = freeDiskMiB();
    const needMiB = Math.ceil((m.downloadGB * 1.1 * 1e9) / MIB_BYTES);
    if (free != null && free < needMiB) throw Err.invalid(`That download needs about ${m.downloadGB} GB and the disk has ${Math.round(free / 1024)} GB free. Make some room first.`);
    return run('model', { model: tag }, async (signal) => {
      const layers = new Map();
      let told = 0;
      for await (const c of ollama.pull(tag, signal)) {
        if (c.digest && c.total) layers.set(c.digest, [c.completed ?? 0, c.total]);
        const sum = [...layers.values()].reduce((a, [d, t]) => [a[0] + d, a[1] + t], [0, 0]);
        const phase = /^pulling [0-9a-f]/.test(c.status) ? 'downloading' : /verifying|writing|success/.test(c.status) ? 'checking' : 'starting';
        if (phase !== job.phase || Date.now() - told > config.liveStatsMs) { told = Date.now(); update({ phase, done: sum[0], total: sum[1] || null }); }
      }
    });
  }

  function cancel() {
    ctrl?.abort();
    ctrl = null;
    job = null;
    bus.emit('setup', { phase: 'cancelled' });
    return { cancelled: true };
  }

  // A short real reply, so "slow on this computer" is measured and not guessed.
  async function speed(model) {
    if (queue.paused) throw Err.gpuPaused();
    const names = (await ollama.tags()).map((t) => t.name);
    if (!names.includes(model)) throw Err.modelMissing(model);
    const job_ = queue.enqueue({
      kind: 'bench', label: 'Speed check', model, numCtx: config.setupNumCtx, allowSpill: true,
      run: async ({ signal }) => {
        let last = null, first = 0;
        const t0 = Date.now();
        for await (const c of ollama.chat({ model, numCtx: config.setupNumCtx, numPredict: config.setupSpeedPredict, signal, think: false,
          messages: [{ role: 'user', content: 'Say hello and tell me one fun fact about potatoes.' }] })) {
          first ||= Date.now();
          if (c.done) last = c;
        }
        return {
          tokPerS: last?.eval_duration ? last.eval_count / (last.eval_duration / 1e9) : null,
          waitSeconds: ((first || Date.now()) - t0) / 1000,
        };
      },
    });
    return job_.promise;
  }

  // Deals the starting hand. With no model (the person skipped setup) it seeds whatever Ollama already has.
  async function finish(model) {
    let installed = [];
    try { installed = (await ollama.tags()).map((t) => ({ name: t.name, embedOnly: /embed/i.test(t.name) })); } catch { /* skipped with Ollama down */ }
    if (model && !installed.some((m) => m.name === model)) throw Err.modelMissing(model);
    const small = gpu.state.budget?.kind === 'ram';
    const dealt = agents.seed(installed, { prefer: model, maxCtx: small ? config.setupNumCtx : undefined });
    db.run("INSERT OR REPLACE INTO settings (key, value) VALUES ('setup_done', ?)", new Date().toISOString());
    return { dealt };
  }

  return { status, getOllama, pull, cancel, speed, finish };
}
