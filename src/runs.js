// Agent runs: create a row, queue it on the GPU, stream through runChat, finish with stats or a named error.
import { config } from './config.js';
import { Err, LabError } from './errors.js';
import { newId, now } from './db.js';
import { createRecorder, runChat, systemPrompt, finishRun } from './runner.js';
import { createToolRunner } from './tools.js';

export function createRuns({ db, bus, queue, ollama, sandbox, agents, models, memory }) {
  // Runs left "running" by a crash or a closed app are marked so the UI never shows a ghost.
  db.run(`UPDATE arena_matches SET status = 'stopped' WHERE status = 'running'`);
  db.run(`UPDATE experiments SET status = 'stopped', error_message = 'The app closed while this was running.', ended_at = ? WHERE status = 'running'`, now());
  const orphaned = db.run(`UPDATE runs SET status = 'interrupted', error_code = 'APP_CLOSED',
    error_message = 'The app closed while this was running. Partial output was kept.', ended_at = ?
    WHERE status IN ('queued','running')`, now());

  function createRow({ kind, agentId = null, parentId = null, threadId = null, label = null, model, numCtx, prompt }) {
    const id = newId();
    db.run(`INSERT INTO runs (id, kind, agent_id, parent_id, thread_id, label, model, num_ctx, prompt, status, created_at)
      VALUES (?,?,?,?,?,?,?,?,?, 'queued', ?)`, id, kind, agentId, parentId, threadId, label, model, numCtx, prompt, now());
    return id;
  }

  // Shared by runs, arena and experiments: one queued GPU job that runs one agent turn and records it.
  function queueTurn({ runId, agent, memories = [], messages, numPredict, allowSpill = false, label, kind = 'run', think, format }) {
    const rec = createRecorder({ db, bus, runId });
    let toolNames = JSON.parse(agent.tools || '[]');
    let output = '';
    const job = queue.enqueue({
      kind, label: label ?? agent.name, model: agent.model, numCtx: agent.num_ctx, allowSpill, refId: runId,
      run: async ({ signal, load }) => {
        db.run(`UPDATE runs SET status = 'running', started_at = ?, load_ms = ?, spill_mib = ? WHERE id = ?`,
          now(), load?.loadMs ?? null, load?.spillMiB ?? null, runId);
        rec.event('load', load);
        const promptTokens = Math.round(messages.reduce((n, m) => n + (m.content?.length ?? 0), 0) / config.charsPerTokenEstimate);
        if (promptTokens > agent.num_ctx) {
          rec.event('note', { text: `The prompt is about ${promptTokens} tokens but the context is ${agent.num_ctx}; Ollama will drop the start of it.` });
        }
        // A model without tool support makes Ollama reject the whole request; run it toolless and say so.
        if (toolNames.length && models && !(await models.info(agent.model)).capabilities.includes('tools')) {
          rec.event('note', { text: `${agent.model} can't call tools, so ${agent.name} plays this one without them.` });
          toolNames = [];
          if (messages[0]?.role === 'system') messages = [{ role: 'system', content: systemPrompt(agent, [], memories) }, ...messages.slice(1)];
        }
        const origText = rec.text;
        rec.text = (k, s) => { if (k === 'token') output += s; origText(k, s); };
        const res = await runChat({
          ollama, model: agent.model, numCtx: agent.num_ctx, messages, toolNames, numPredict,
          temperature: agent.temperature ?? undefined, think, format, signal, rec,
          toolRunner: createToolRunner({ sandbox, runId }),
        });
        const t = res.totals;
        finishRun(db, runId, {
          status: 'done', output: res.text, tokens_in: t.tokensIn, tokens_out: t.tokensOut,
          tok_per_s: t.evalNs ? t.tokensOut / (t.evalNs / 1e9) : null, ctx_used: t.ctxUsed,
        });
        rec.event('done', { status: 'done', truncated: t.doneReason === 'length' });
        bus.emit('runs', { runId, status: 'done' });
        return res;
      },
      onError: (err) => {
        const status = err.code === 'STOPPED' ? 'stopped' : 'failed';
        try { rec.flush(); rec.event('error', err.toJSON ? err.toJSON() : { code: 'INTERNAL', message: String(err) }); } catch { /* db closed */ }
        try { finishRun(db, runId, { status, output, error_code: err.code ?? 'INTERNAL', error_message: err.message }); } catch (e) { console.error(e); }
        bus.emit('runs', { runId, status });
      },
    });
    return job;
  }

  // The turns of a conversation up to and including `run`, oldest first.
  // shortcut: two replies to the same turn share the earlier history but see each other if sent in turn; fine for one person.
  const turnsUpTo = (run) => {
    const thread = run.thread_id ?? run.id;
    return db.all(`SELECT id, prompt, output FROM runs WHERE (id = ? OR thread_id = ?) AND created_at <= ? AND status NOT IN ('failed', 'interrupted') ORDER BY created_at`, thread, thread, run.created_at);
  };

  // Newest turns first until the context is spoken for, leaving room for the answer.
  function historyFor(run, numCtx, usedChars) {
    let room = (numCtx - Math.min(config.defaultNumPredict, numCtx / 2)) * config.charsPerTokenEstimate - usedChars;
    const messages = [];
    for (const t of turnsUpTo(run).reverse()) {
      room -= t.prompt.length + t.output.length;
      if (room < 0) break;
      messages.unshift({ role: 'user', content: t.prompt }, ...(t.output ? [{ role: 'assistant', content: t.output }] : []));
    }
    return messages;
  }

  function start({ agentId, prompt, replyTo, allowSpill = false, numPredict }) {
    if (typeof prompt !== 'string' || !prompt.trim()) throw Err.invalid('Give the agent something to do.');
    if (queue.paused) throw Err.gpuPaused();
    const agent = agents.get(agentId);
    let parent = null;
    if (replyTo != null) {
      parent = db.get(`SELECT * FROM runs WHERE id = ? AND kind = 'run' AND agent_id = ?`, String(replyTo), agentId);
      if (!parent) throw Err.notFound('The chat you are replying to');
      if (['queued', 'running'].includes(parent.status)) throw Err.invalid(`Wait for ${agent.name} to finish first.`);
    }
    const memories = memory?.list(agentId) ?? [];
    const system = systemPrompt(agent, undefined, memories);
    const messages = [{ role: 'system', content: system },
      ...(parent ? historyFor(parent, agent.num_ctx, system.length + prompt.length) : []),
      { role: 'user', content: prompt }];
    const runId = createRow({ kind: 'run', agentId, threadId: parent ? parent.thread_id ?? parent.id : null, model: agent.model, numCtx: agent.num_ctx, prompt });
    // Thinking models otherwise spend most of a chat reply (and, on a processor, minutes) before the first word.
    queueTurn({ runId, agent, memories, messages, allowSpill, numPredict, think: false });
    bus.emit('runs', { runId, status: 'queued' });
    return { runId };
  }

  function get(id) {
    const run = db.get('SELECT * FROM runs WHERE id = ?', id);
    if (!run) throw Err.notFound('Run');
    const events = db.all('SELECT seq, t_ms, type, data FROM run_events WHERE run_id = ? ORDER BY seq', id)
      .map((e) => ({ seq: e.seq, t: e.t_ms, type: e.type, data: JSON.parse(e.data) }));
    return { run, events, history: run.thread_id ? turnsUpTo(run).filter((t) => t.id !== run.id) : [] };
  }

  const list = ({ limit = config.runsListDefault, kind = null } = {}) => db.all(
    `SELECT r.id, r.kind, r.agent_id, r.label, r.model, r.num_ctx, substr(r.prompt, 1, 200) AS prompt, r.status,
      r.error_code, r.tokens_out, r.tok_per_s, r.ctx_used, r.created_at, r.ended_at, a.name AS agent_name, a.avatar_seed
     FROM runs r LEFT JOIN agents a ON a.id = r.agent_id
     WHERE (? IS NULL OR r.kind = ?) ORDER BY r.created_at DESC LIMIT ?`, kind, kind, Math.max(1, Math.min(Number(limit) || config.runsListDefault, config.runsListMax)));

  function stop(id) {
    if (!queue.stop(id)) {
      const run = db.get('SELECT status FROM runs WHERE id = ?', id);
      if (!run) throw Err.notFound('Run');
      throw new LabError('NOT_RUNNING', `That run is already ${run.status}.`, 409);
    }
    return { stopped: true };
  }

  return { start, get, list, stop, createRow, queueTurn, orphanedAtStart: Number(orphaned.changes) };
}
