import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { boot, until } from './helpers.js';
import { suggest, installedAs, GEMMAS, createSetup } from '../src/setup.js';
import { computeBudget, fitCheck, createMemoryQuery } from '../src/gpu.js';

const GB = 1024;

test('the suggested Gemma follows the computer', () => {
  assert.equal(suggest({ ramMiB: 32 * GB, gpu: { vramMiB: 12282 } }).key, '12b');
  assert.equal(suggest({ ramMiB: 16 * GB, gpu: { vramMiB: 8188 } }).key, 'e4b');
  assert.equal(suggest({ ramMiB: 16 * GB, gpu: { vramMiB: 6144 } }).key, 'e2b');
  assert.equal(suggest({ ramMiB: 7900, gpu: null }).key, 'e2b');
  assert.equal(suggest({ ramMiB: 3800, gpu: null }).tight, true);
  assert.equal(installedAs(GEMMAS[0], ['gemma4:e4b', 'gemma4:e2b']), 'gemma4:e2b');
  assert.equal(installedAs(GEMMAS[2], ['gemma4:e2b']), null);
});

test('without a big NVIDIA card the pool is RAM, and a tight fit warns without blocking', async () => {
  const ram = async () => ({ ok: true, kind: 'ram', totalMiB: 8 * GB, usedMiB: 5 * GB });
  assert.equal((await createMemoryQuery(async () => ({ ok: false }), ram)()).kind, 'ram');
  assert.equal((await createMemoryQuery(async () => ({ ok: true, totalMiB: 4096 }), ram)()).kind, 'ram');
  let fail = false;
  const card = createMemoryQuery(async () => (fail ? { ok: false } : { ok: true, totalMiB: 12282 }), ram);
  await card();
  fail = true;
  assert.equal((await card()).ok, false, 'a card that stops answering is an error, not suddenly a RAM pool');

  const budget = computeBudget(await ram(), [{ name: 'm', size: 3 * 1024 ** 3, size_vram: 0 }], new Map());
  assert.equal(budget.weightsMiB, 3 * GB);
  assert.equal(budget.desktopMiB, 2 * GB);
  const fit = fitCheck({ model: 'm', numCtx: 4096, weightsMiB: 6 * GB, kvMiB: 0, budget });
  assert.equal(fit.fits, false);
  assert.equal(fit.soft, true);
});

test('a fresh install: download with progress, then deal cards on that model', async () => {
  const t = await boot();
  try {
    let s = (await t.get('/api/setup')).json;
    assert.equal(s.needed, true);
    assert.equal(s.ollama.state, 'running');
    assert.equal(s.models.find((m) => m.suggested).key, '12b');

    assert.equal((await t.post('/api/setup/pull', { model: 'llama3' })).status, 400);
    await t.post('/api/setup/pull', { model: 'gemma4:e2b-it-qat' });
    s = await until(async () => { const j = (await t.get('/api/setup')).json; return j.job?.phase === 'done' && j; });
    assert.equal(s.job.done, s.job.total);

    const speed = (await t.post('/api/setup/speed', { model: 'gemma4:e2b-it-qat' })).json;
    assert.ok(speed.tokPerS > 0);

    assert.equal((await t.post('/api/setup/finish', { model: 'gemma4:e2b-it-qat' })).json.dealt, 8);
    const cards = (await t.get('/api/agents')).json;
    assert.ok(cards.every((c) => c.model === 'gemma4:e2b-it-qat'));
    assert.equal((await t.get('/api/setup')).json.needed, false);
  } finally { await t.close(); }
});

test('a failed download says why and can be tried again', async () => {
  const t = await boot();
  try {
    t.fake.knobs.pullError = 'pull model manifest: this model requires a newer version of Ollama';
    await t.post('/api/setup/pull', { model: 'gemma4:e2b-it-qat' });
    const s = await until(async () => { const j = (await t.get('/api/setup')).json; return j.job?.error && j; });
    assert.match(s.job.error, /too old/);
    t.fake.knobs.pullError = null;
    await t.post('/api/setup/pull', { model: 'gemma4:e2b-it-qat' });
    await until(async () => (await t.get('/api/setup')).json.job?.phase === 'done');
  } finally { await t.close(); }
});

test('the Ollama installer is opened only when its signature checks out', async () => {
  const srv = http.createServer((_req, res) => { res.writeHead(200, { 'content-length': 4 }); res.end('MZxx'); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  process.env.SPUDDECK_OLLAMA_APP = 'C:/nowhere/ollama app.exe';
  const run = async (signed) => {
    let opened = null, up = false;
    const setup = createSetup({
      db: { get: (sql) => (sql.includes("COUNT") ? { n: 0 } : undefined) }, bus: { emit() {} }, agents: {}, queue: {}, gpu: { state: { at: 1, gpu: null } },
      ollama: { version: async () => { if (!up) throw new Error('down'); return { version: '1' }; }, tags: async () => [] },
      installerUrl: `http://127.0.0.1:${srv.address().port}/s.exe`, verify: async () => signed, launch: (f) => { opened = f; up = true; },
    });
    setup.getOllama();
    const job = await until(async () => { const j = (await setup.status()).job; return (j?.error || j?.phase === 'done') && j; });
    return { job, opened };
  };
  try {
    if (process.platform !== 'win32') return;
    const bad = await run(false);
    assert.equal(bad.opened, null);
    assert.match(bad.job.error, /signature/);
    const good = await run(true);
    assert.equal(good.job.phase, 'done');
    assert.equal(fs.readFileSync(good.opened, 'utf8'), 'MZxx');
    fs.rmSync(good.opened);
  } finally { delete process.env.SPUDDECK_OLLAMA_APP; srv.close(); }
});

test('a card that is slow to answer at startup is asked again, a missing one is not', async () => {
  const { createMemoryQuery } = await import('../src/gpu.js');
  let calls = 0;
  const slow = createMemoryQuery(async () => (++calls < 3 ? { ok: false, retry: true } : { ok: true, totalMiB: 12282 }), async () => ({ ok: true, kind: 'ram' }));
  assert.equal((await slow()).kind, undefined);
  await slow();
  assert.equal((await slow()).totalMiB, 12282);
  const none = createMemoryQuery(async () => ({ ok: false, retry: false }), async () => ({ ok: true, kind: 'ram' }));
  assert.equal((await none()).kind, 'ram');
});
