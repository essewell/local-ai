// Fixes from the security and correctness reviews plus the first real-GPU session. Each test is one failure that used to happen.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { boot, until, makeAgent, finishedRun } from './helpers.js';

describe('hardening', () => {
  let t;
  before(async () => { t = await boot(); });
  after(async () => { await t.close(); });

  test('a malformed percent-escape gets a 400 and the server keeps running', async () => {
    const res = await fetch(`${t.base}/%E0%A4%A`);
    assert.equal(res.status, 400);
    assert.equal((await t.get('/api/status')).status, 200);
  });

  test('cross-site browser requests to the API are refused, even GETs', async () => {
    const res = await fetch(`${t.base}/api/runs`, { headers: { 'sec-fetch-site': 'cross-site' } });
    assert.equal(res.status, 403);
    const same = await fetch(`${t.base}/api/runs`, { headers: { 'sec-fetch-site': 'same-origin' } });
    assert.equal(same.status, 200);
  });

  test('an agent with tools on a model without tool support runs toolless instead of failing', async () => {
    const a = await makeAgent(t, 'fake:notools', { tools: ['write_file'] });
    const { json } = await t.post('/api/runs', { agentId: a.id, prompt: 'hi' });
    const r = await finishedRun(t, json.runId);
    assert.equal(r.run.status, 'done');
    assert.ok(r.events.some((e) => e.type === 'note' && /can't call tools/.test(e.data.text)));
    assert.ok(!r.events.some((e) => e.type === 'tool_error'));
  });

  test('a run that thinks until the cap says so instead of ending blank', async () => {
    const a = await makeAgent(t, 'fake:overthink');
    const { json } = await t.post('/api/runs', { agentId: a.id, prompt: 'hi' });
    const r = await finishedRun(t, json.runId);
    assert.ok(r.events.some((e) => e.type === 'note' && /thinking and never answered/.test(e.data.text)));
  });

  test('arena turns run with thinking off so both sides get to answer', async () => {
    const a = await makeAgent(t, 'fake:chat');
    const before = t.fake.calls.length;
    const { json } = await t.post('/api/arena', { task: 'x', a: { agentId: a.id }, b: { agentId: a.id } });
    await until(async () => (await t.get(`/api/arena/match?id=${json.id}`)).json.status === 'voting');
    const chats = t.fake.calls.slice(before).filter((c) => c.path === '/api/chat' && c.body.messages);
    assert.ok(chats.length >= 2 && chats.every((c) => c.body.think === false));
  });

  test('the sandbox refuses to rewrite binary files and Windows shell files', async () => {
    const ws = path.join(t.tmp, 'ws');
    fs.writeFileSync(path.join(ws, 'photo.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0xff, 0xfe, 0x00, 0x80]));
    const { sandbox } = t.app;
    assert.throws(() => sandbox.write('photo.png', 'oops'), /not a text file/);
    assert.deepEqual([...fs.readFileSync(path.join(ws, 'photo.png'))], [0x89, 0x50, 0x4e, 0x47, 0xff, 0xfe, 0x00, 0x80]);
    assert.throws(() => sandbox.write('notes/readme.url', '[InternetShortcut]'), /shell file/);
    assert.throws(() => sandbox.write('desktop.ini', 'x'), /shell file/);
  });

  test('undo refuses an older version while a newer one is live, even with identical text', async () => {
    const { sandbox } = t.app;
    const first = sandbox.write('same.md', 'one\n');
    await new Promise((r) => setTimeout(r, 5));
    sandbox.write('same.md', 'one\n');
    assert.throws(() => sandbox.undo(first.id), /newer change/);
    assert.equal(fs.readFileSync(path.join(t.tmp, 'ws', 'same.md'), 'utf8'), 'one\n');
  });

  test('a trailing newline is not counted as an added line', async () => {
    const { lineDiff } = await import('../src/diff.js');
    assert.deepEqual(lineDiff('', 'a\nb\n').stats, lineDiff('', 'a\nb').stats);
    assert.equal(lineDiff('', 'a\nb\n').ops.length, 2);
  });

  test('a failed match cannot be voted into the standings', async () => {
    const a = await makeAgent(t, 'fake:oom');
    const { json } = await t.post('/api/arena', { task: 'x', a: { agentId: a.id }, b: { agentId: a.id } });
    await until(async () => (await t.get(`/api/arena/match?id=${json.id}`)).json.status === 'failed', { timeoutMs: 6000 });
    const vote = await t.post(`/api/arena/vote?id=${json.id}`, { winner: 'a' });
    assert.equal(vote.status, 400);
  });

  test('restart marks arena matches and experiments left running as stopped', async () => {
    const slow = await makeAgent(t, 'fake:slow');
    const m = (await t.post('/api/arena', { task: 'x', a: { agentId: slow.id }, b: { agentId: slow.id } })).json;
    const e = (await t.post('/api/experiments', { kind: 'debate', agentIds: [slow.id, slow.id], topic: 'x', maxTurns: 4 })).json;
    const { createApp } = await import('../src/app.js');
    createApp({ db: t.app.db, ollama: t.app.ollama, workspaceDir: path.join(t.tmp, 'ws2'), gpuQuery: async () => ({ ok: false }) });
    assert.equal(t.app.db.get('SELECT status FROM arena_matches WHERE id = ?', m.id).status, 'stopped');
    assert.equal(t.app.db.get('SELECT status FROM experiments WHERE id = ?', e.id).status, 'stopped');
    await t.post('/api/gpu/free'); // leave paused so the slow jobs never touch the closed db
  });
});

test('a job whose onError throws still settles and the queue keeps going', async () => {
  const { createGpuQueue } = await import('../src/queue.js');
  const bus = { emit() {} };
  const q = createGpuQueue({ ollama: {}, gpu: { tick: async () => ({}) , state: {} }, models: {}, bus });
  const unhandled = [];
  const onUnhandled = (e) => unhandled.push(e);
  process.on('unhandledRejection', onUnhandled);
  try {
    const bad = q.enqueue({ kind: 't', run: async () => { throw new Error('boom'); }, onError: () => { throw new Error('db gone'); } });
    await assert.rejects(bad.promise);
    const ok = q.enqueue({ kind: 't', run: async () => 42 });
    assert.equal(await ok.promise, 42);
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(unhandled.length, 0);
  } finally { process.off('unhandledRejection', onUnhandled); }
});

test('closing the app does not hang while a browser tab holds the event stream', async () => {
  const t = await boot();
  const ctrl = new AbortController();
  const res = await fetch(`${t.base}/api/events`, { signal: ctrl.signal });
  assert.equal(res.status, 200);
  const closed = await Promise.race([t.close().then(() => true), new Promise((r) => setTimeout(() => r(false), 3000))]);
  ctrl.abort();
  assert.ok(closed, 'app.close() hung with an SSE client connected');
});

test('the KV estimate assumes alternating windows for non-gemma3 archs', async () => {
  const { estimateKvMiB } = await import('../src/gpu.js');
  const info = (arch) => ({ 'general.architecture': arch, [`${arch}.block_count`]: 42, [`${arch}.attention.head_count`]: 16, [`${arch}.attention.head_count_kv`]: 8,
    [`${arch}.attention.key_length`]: 256, [`${arch}.attention.value_length`]: 256, [`${arch}.attention.sliding_window`]: 4096 });
  // At 32K, more full-attention layers means more KV: alternating (21 full) must exceed 5:1 (7 full).
  assert.ok(estimateKvMiB(info('gemma2'), 32768) > estimateKvMiB(info('gemma3'), 32768));
});
