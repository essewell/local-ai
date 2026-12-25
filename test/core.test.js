import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { boot, until, makeAgent, finishedRun } from './helpers.js';

describe('runs against the fake Ollama', () => {
  let t;
  before(async () => { t = await boot(); });
  after(async () => { await t.close(); });

  test('normal run streams, records events and stats', async () => {
    const a = await makeAgent(t, 'fake:chat');
    const live = [];
    const off = t.app.bus.onAny((type, d) => { if (type === 'run') live.push(d); });
    const { json } = await t.post('/api/runs', { agentId: a.id, prompt: 'Say hi' });
    const { run, events } = await finishedRun(t, json.runId);
    off();
    // live events carry the same seq as the stored ones, so the UI can dedupe a fetch + stream merge
    assert.deepEqual(live.filter((e) => e.runId === json.runId).map((e) => e.seq), events.map((e) => e.seq));
    assert.equal(run.status, 'done');
    assert.match(run.output, /fake ice/);
    assert.ok(run.tok_per_s > 0);
    const types = events.map((e) => e.type);
    for (const ty of ['load', 'token', 'stats', 'done']) assert.ok(types.includes(ty), `missing ${ty}`);
    // num_ctx is always explicit on every chat call
    const chats = t.fake.calls.filter((c) => c.path === '/api/chat');
    assert.ok(chats.every((c) => c.body.options?.num_ctx === 4096));
  });

  test('tool call writes into the sandbox with a diff, and undo restores', async () => {
    const a = await makeAgent(t, 'fake:tools', { tools: ['write_file'] });
    const { json } = await t.post('/api/runs', { agentId: a.id, prompt: 'Write a poem file' });
    const { run, events } = await finishedRun(t, json.runId);
    assert.equal(run.status, 'done');
    const res = events.find((e) => e.type === 'tool_result');
    assert.equal(res.data.ok, true);
    assert.equal(res.data.diff.stats.added, 2);
    const file = await t.get('/api/file?path=poems/zamboni.md');
    assert.match(file.json.content, /zamboni hums/);
    const undo = await t.post(`/api/file/undo?id=${res.data.result.versionId}`);
    assert.equal(undo.json.restored, 'deleted');
    assert.equal((await t.get('/api/file?path=poems/zamboni.md')).status, 404);
  });

  test('malformed tool JSON is rejected, fed back, and stops the run after the cap', async () => {
    const a = await makeAgent(t, 'fake:badtool', { tools: ['write_file'] });
    const { json } = await t.post('/api/runs', { agentId: a.id, prompt: 'go' });
    const { run, events } = await finishedRun(t, json.runId);
    assert.equal(run.status, 'failed');
    assert.equal(run.error_code, 'BAD_TOOL_CALLS');
    assert.ok(events.filter((e) => e.type === 'tool_result' && !e.data.ok).length >= 2);
  });

  test('out-of-memory from Ollama becomes OUT_OF_MEMORY', async () => {
    const a = await makeAgent(t, 'fake:oom');
    const { json } = await t.post('/api/runs', { agentId: a.id, prompt: 'go' });
    const { run } = await finishedRun(t, json.runId);
    assert.equal(run.error_code, 'OUT_OF_MEMORY');
  });

  test('a stream cut mid-answer keeps partial output and says STREAM_CUT', async () => {
    const a = await makeAgent(t, 'fake:cut');
    const { json } = await t.post('/api/runs', { agentId: a.id, prompt: 'go' });
    const { run } = await finishedRun(t, json.runId);
    assert.equal(run.error_code, 'STREAM_CUT');
    assert.match(run.output, /will be cut/);
  });

  test('a missing model fails with MODEL_MISSING and says what to do', async () => {
    const a = await makeAgent(t, 'nope:404');
    const { json } = await t.post('/api/runs', { agentId: a.id, prompt: 'go' });
    const { run } = await finishedRun(t, json.runId);
    assert.equal(run.error_code, 'MODEL_MISSING');
    assert.match(run.error_message, /nope:404" isn't installed/);
  });

  test('a model that would spill is refused unless allowed, and the fit says why', async () => {
    const fit = await t.post('/api/models/fit', { model: 'fake:huge', numCtx: 4096 });
    assert.equal(fit.json.fits, false);
    assert.ok(fit.json.spillMiB > 0);
    const a = await makeAgent(t, 'fake:huge');
    const r1 = await finishedRun(t, (await t.post('/api/runs', { agentId: a.id, prompt: 'go' })).json.runId);
    assert.equal(r1.run.error_code, 'WOULD_SPILL');
    const r2 = await finishedRun(t, (await t.post('/api/runs', { agentId: a.id, prompt: 'go', allowSpill: true })).json.runId);
    assert.equal(r2.run.status, 'done');
    assert.ok(r2.run.spill_mib > 0, 'post-load spill is measured from /api/ps');
  });

  test('one model at a time: loading B unloads A', async () => {
    const a = await makeAgent(t, 'fake:chat');
    const b = await makeAgent(t, 'fake:tools');
    await finishedRun(t, (await t.post('/api/runs', { agentId: a.id, prompt: 'x' })).json.runId);
    await finishedRun(t, (await t.post('/api/runs', { agentId: b.id, prompt: 'x' })).json.runId);
    assert.deepEqual([...t.fake.loaded.keys()], ['fake:tools']);
  });

  test('stop ends a streaming run and keeps what it said', async () => {
    const a = await makeAgent(t, 'fake:slow');
    const { json } = await t.post('/api/runs', { agentId: a.id, prompt: 'go' });
    await until(async () => (await t.get(`/api/run?id=${json.runId}`)).json.events.some((e) => e.type === 'token'));
    await t.post(`/api/runs/stop?id=${json.runId}`);
    const { run } = await finishedRun(t, json.runId);
    assert.equal(run.status, 'stopped');
    assert.match(run.output, /tick0/);
  });

  test('free the GPU stops work, unloads everything and pauses the queue', async () => {
    const a = await makeAgent(t, 'fake:slow');
    const { json } = await t.post('/api/runs', { agentId: a.id, prompt: 'go' });
    await until(async () => (await t.get(`/api/run?id=${json.runId}`)).json.run.status === 'running');
    const free = await t.post('/api/gpu/free');
    assert.equal(free.json.paused, true);
    assert.equal(t.fake.loaded.size, 0);
    assert.equal((await finishedRun(t, json.runId)).run.status, 'stopped');
    const refused = await t.post('/api/runs', { agentId: a.id, prompt: 'again' });
    assert.equal(refused.json.error.code, 'GPU_PAUSED');
    await t.post('/api/gpu/resume');
  });
});

describe('Ollama down', () => {
  test('runs and status say OLLAMA_DOWN out loud', async () => {
    const t = await boot();
    try {
      const a = await makeAgent(t, 'fake:chat');
      t.fake.setDown(true);
      const st = await t.get('/api/status');
      assert.equal(st.json.ollama.ok, false);
      const { run } = await finishedRun(t, (await t.post('/api/runs', { agentId: a.id, prompt: 'go' })).json.runId);
      assert.equal(run.error_code, 'OLLAMA_DOWN');
      assert.match(run.error_message, /Open the Ollama app/);
    } finally { t.fake.setDown(false); await t.close(); }
  });
});

describe('arena, experiments, bench', () => {
  let t;
  before(async () => { t = await boot(); });
  after(async () => { await t.close(); });

  test('arena runs both sides one after the other, then a vote moves the standings', async () => {
    const a = await makeAgent(t, 'fake:chat');
    const b = await makeAgent(t, 'fake:tools');
    const { json } = await t.post('/api/arena', { task: 'Haiku about ice', a: { agentId: a.id }, b: { agentId: b.id } });
    const early = await t.post(`/api/arena/vote?id=${json.id}`, { winner: 'a' });
    assert.equal(early.status, 400, 'no voting before both finish');
    await until(async () => (await t.get(`/api/arena/match?id=${json.id}`)).json.status === 'voting');
    const voted = await t.post(`/api/arena/vote?id=${json.id}`, { winner: 'a' });
    assert.equal(voted.json.winner, 'a');
    const { json: list } = await t.get('/api/arena');
    assert.equal(list.standings.agents[0].key, a.id);
    assert.equal(list.standings.agents[0].pts, 2);
  });

  test('tic-tac-toe is refereed by the server and ends on a result', async () => {
    const a = await makeAgent(t, 'fake:ttt');
    const b = await makeAgent(t, 'fake:ttt');
    const { json } = await t.post('/api/experiments', { kind: 'tictactoe', agentIds: [a.id, b.id] });
    const exp = await until(async () => { const e = (await t.get(`/api/experiment?id=${json.id}`)).json; return e.status !== 'running' ? e : null; }, { timeoutMs: 8000 });
    assert.equal(exp.status, 'done');
    assert.equal(exp.result.outcome, 'win'); // lowest-free-square play: X takes 1,3,5... and wins on the diagonal
    assert.equal(exp.result.winner, a.name);
  });

  test('debate stops at the turn cap', async () => {
    const a = await makeAgent(t, 'fake:chat');
    const b = await makeAgent(t, 'fake:chat');
    const { json } = await t.post('/api/experiments', { kind: 'debate', agentIds: [a.id, b.id], topic: 'Pucks or pies', maxTurns: 3 });
    const exp = await until(async () => { const e = (await t.get(`/api/experiment?id=${json.id}`)).json; return e.status !== 'running' ? e : null; }, { timeoutMs: 8000 });
    assert.equal(exp.turns, 3);
    assert.equal(exp.result.stopReason, 'turn cap');
  });

  test('bench records measured VRAM per context size, which then calibrates fit', async () => {
    const { json } = await t.post('/api/bench', { models: ['fake:chat'], ctxSizes: [4096, 8192] });
    assert.equal(json.cells, 2);
    const rows = await until(async () => { const r = (await t.get('/api/bench?model=fake:chat')).json; return r.length >= 2 ? r : null; });
    assert.ok(rows.every((r) => r.vram_mib > 0 && r.gen_tps > 0));
    const fit = await t.post('/api/models/fit', { model: 'fake:chat', numCtx: 8192 });
    assert.equal(fit.json.source, 'measured');
    const m = (await t.get('/api/models')).json.find((x) => x.name === 'fake:chat');
    assert.ok(m.measured.length >= 2 && m.measured.every((p) => p.genTps > 0), 'bench points carry tok/s for the Table estimate');
    const { config: cfg } = (await t.get('/api/status')).json;
    assert.ok(cfg.charsPerTokenEstimate > 0 && cfg.defaultNumPredict > 0 && cfg.tokenEstimateDebounceMs > 0);
  });
});

describe('http guards', () => {
  test('wrong Host header (DNS rebinding) and foreign Origin are refused', async () => {
    const t = await boot();
    try {
      const http = await import('node:http');
      const status = await new Promise((resolve) => {
        http.get({ host: '127.0.0.1', port: new URL(t.base).port, path: '/api/status', headers: { host: 'evil.example:80' } }, (r) => resolve(r.statusCode));
      });
      assert.equal(status, 421);
      const res = await fetch(t.base + '/api/gpu/free', { method: 'POST', headers: { origin: 'http://evil.example', 'content-type': 'application/json' }, body: '{}' });
      assert.equal(res.status, 403);
    } finally { await t.close(); }
  });
});
