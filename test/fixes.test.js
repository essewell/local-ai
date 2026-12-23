// Server and engine fixes: each test is one failure that used to happen.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { boot, until, makeAgent, finishedRun } from './helpers.js';
import { config } from '../src/config.js';
import { createOllama } from '../src/ollama.js';
import { openDb } from '../src/db.js';

const runEvents = async (t, runId) => (await t.get(`/api/run?id=${runId}`)).json.events;

describe('fixes', () => {
  let t;
  before(async () => { t = await boot(); });
  after(async () => { await t.close(); });

  test('free the GPU also unloads a load that lands after the first ps', async () => {
    const saved = config.freeGpuPollMs;
    config.freeGpuPollMs = 100;
    try {
      await t.app.ollama.load('fake:chat', 4096);
      t.fake.knobs.loadDelayMs = 40;
      const late = t.app.ollama.load('fake:tools', 4096); // still in flight when freeGpu runs
      const free = await t.post('/api/gpu/free');
      await late;
      assert.deepEqual(free.json.unloaded.sort(), ['fake:chat', 'fake:tools']);
      assert.equal(t.fake.loaded.size, 0);
    } finally {
      t.fake.knobs.loadDelayMs = 0;
      config.freeGpuPollMs = saved;
      await t.post('/api/gpu/resume');
    }
  });

  test('numPredict is one budget for the whole turn, not per tool round', async () => {
    const a = await makeAgent(t, 'fake:tools', { tools: ['write_file'] });
    const chatCaps = () => t.fake.calls.filter((c) => c.path === '/api/chat').map((c) => c.body.options.num_predict);

    t.fake.calls.length = 0;
    const roomy = await t.post('/api/runs', { agentId: a.id, prompt: 'write', numPredict: 20 });
    await finishedRun(t, roomy.json.runId);
    assert.deepEqual(chatCaps(), [20, 8]); // the fake's tool round spends 12, so round two gets what is left

    t.fake.calls.length = 0;
    const tight = await t.post('/api/runs', { agentId: a.id, prompt: 'write', numPredict: 10 });
    const { run } = await finishedRun(t, tight.json.runId);
    assert.equal(run.status, 'done');
    assert.deepEqual(chatCaps(), [10]);
    assert.ok((await runEvents(t, tight.json.runId)).some((e) => e.type === 'note' && /Output cap reached across tool rounds/.test(e.data.text)));
  });

  test('a prompt longer than the context gets a warning note', async () => {
    const a = await makeAgent(t, 'fake:chat', { num_ctx: config.minNumCtx });
    const prompt = 'x'.repeat(config.charsPerTokenEstimate * config.minNumCtx * 2);
    const { json } = await t.post('/api/runs', { agentId: a.id, prompt });
    await finishedRun(t, json.runId);
    const note = (await runEvents(t, json.runId)).find((e) => e.type === 'note' && /Ollama will drop the start/.test(e.data.text));
    assert.match(note.data.text, /The prompt is about \d+ tokens but the context is 512/);
  });

  test('POST /api/runs without an agent is a 400, not a 500', async () => {
    const res = await t.post('/api/runs', { prompt: 'hi' });
    assert.equal(res.status, 400);
    assert.equal(res.json.error.message, 'Pick an agent.');
  });

  test('stopping arena side A also stops side B instead of running it later', async () => {
    const a = await makeAgent(t, 'fake:slow');
    const b = await makeAgent(t, 'fake:chat');
    t.fake.calls.length = 0;
    const { json } = await t.post('/api/arena', { task: 'fight', a: { agentId: a.id }, b: { agentId: b.id } });
    await until(async () => (await t.get(`/api/run?id=${json.aRunId}`)).json.run.status === 'running');
    await t.post(`/api/runs/stop?id=${json.aRunId}`);
    assert.equal((await finishedRun(t, json.bRunId)).run.status, 'stopped');
    await until(async () => (await t.get(`/api/arena/match?id=${json.id}`)).json.status === 'stopped');
    assert.equal(t.fake.calls.filter((c) => c.path === '/api/chat').length, 1);
  });

  test('history reads stored counts and computes them only for old rows', () => {
    const { sandbox, db } = t.app;
    const w = sandbox.write('counts/a.md', 'one\ntwo\n');
    sandbox.write('counts/a.md', 'one\nthree\nfour\n');
    db.run('INSERT INTO file_versions (id, path, before, after, op, created_at) VALUES (?,?,?,?,?,?)', 'legacy', 'counts/a.md', 'x\n', 'x\ny\n', 'write', '2000-01-01T00:00:00.000Z');
    const rows = sandbox.history('counts/a.md');
    const stat = (id) => rows.find((r) => r.id === id).stats;
    assert.deepEqual(stat(w.id), { added: 2, removed: 0 });
    assert.deepEqual(stat('legacy'), { added: 1, removed: 0 });
    assert.deepEqual(rows.find((r) => r.op === 'write' && r.id !== 'legacy').stats, { added: 2, removed: 1 });
    assert.ok(rows.every((r) => !('before' in r) && !('after' in r)));
  });

  test('openDb adds the count columns to a database made before they existed', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'spuddeck-mig-'));
    try {
      const old = new DatabaseSync(path.join(dir, 'local-ai.db'));
      old.exec('CREATE TABLE file_versions (id TEXT PRIMARY KEY, path TEXT NOT NULL, before TEXT, after TEXT, op TEXT NOT NULL, run_id TEXT, undone_at TEXT, created_at TEXT NOT NULL)');
      old.close();
      const db = openDb(dir);
      const cols = db.all('PRAGMA table_info(file_versions)').map((c) => c.name);
      assert.ok(cols.includes('added') && cols.includes('removed'));
      db.close();
      openDb(dir).close(); // second open must not try to add them again
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });

  test('a final NDJSON line without a newline still counts as done', async () => {
    t.fake.knobs.noTrailingNewline = true;
    try {
      const chunks = [];
      for await (const c of createOllama(t.fake.url).chat({ model: 'fake:chat', numCtx: 4096, messages: [{ role: 'user', content: 'hi' }] })) chunks.push(c);
      assert.equal(chunks.at(-1).done, true);
    } finally { t.fake.knobs.noTrailingNewline = false; }
  });

  test('bench drops context sizes above the model limit and says so', async () => {
    const { status, json } = await t.post('/api/bench', { models: ['fake:chat'], ctxSizes: [4096, 65536] });
    assert.equal(status, 200);
    assert.equal(json.cells, 1);
    assert.deepEqual(json.skipped, [{ model: 'fake:chat', numCtx: 65536, contextMax: 32768 }]);
    await t.post(`/api/bench/stop?id=${json.batchId}`);
    const none = await t.post('/api/bench', { models: ['fake:chat'], ctxSizes: [65536] });
    assert.equal(none.status, 400);
  });

  test('status exposes the caps the client mirrors', async () => {
    const { json } = await t.get('/api/status');
    for (const k of ['benchMaxCells', 'maxFileBytes', 'maxListEntries', 'historyLimit']) assert.equal(json.config[k], config[k]);
  });
});
