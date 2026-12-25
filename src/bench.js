// Model bench: load each model at each context size on this card, record real VRAM + speed. Results calibrate fit checks.
import { config, MIB_BYTES } from './config.js';
import { Err } from './errors.js';
import { newId, now } from './db.js';
import { clampCtx } from './models.js';

export function createBench({ db, bus, queue, ollama, models }) {
  const batches = new Map(); // batchId -> job ids still queued

  async function start({ models: names, ctxSizes }) {
    if (!Array.isArray(names) || !names.length) throw Err.invalid('Pick at least one model to bench.');
    if (queue.paused) throw Err.gpuPaused();
    const sizes = [...new Set((Array.isArray(ctxSizes) && ctxSizes.length ? ctxSizes : config.benchCtxSizes).map(clampCtx))].sort((a, b) => a - b);
    if (names.length * sizes.length > config.benchMaxCells) throw Err.invalid(`Keep a bench to ${config.benchMaxCells} cells or fewer.`);
    const installed = new Set((await ollama.tags()).map((t) => t.name));
    for (const n of names) if (!installed.has(n)) throw Err.modelMissing(n);
    const ctxMax = new Map((await models.list()).map((m) => [m.name, m.contextMax]));
    const skipped = [];
    const cells = names.flatMap((model) => sizes.filter((s) => {
      const max = ctxMax.get(model);
      if (max && s > max) { skipped.push({ model, numCtx: s, contextMax: max }); return false; }
      return true;
    }).map((numCtx) => ({ model, numCtx })));
    if (!cells.length) throw Err.invalid('Every requested context size is above what those models support.');

    const batchId = newId();
    const jobs = [];
    for (const { model, numCtx } of cells) {
      const job = queue.enqueue({
        kind: 'bench', label: `Bench ${model} @ ${numCtx / 1024}K`, model, numCtx, allowSpill: true, refId: `${batchId}:${model}:${numCtx}`,
        run: async ({ signal, load }) => {
          // Warm-up: after a cold load the first eval pages weights in and reads ~10x slow (measured 7 tok/s vs 45).
          for await (const _ of ollama.chat({ model, numCtx, numPredict: config.benchWarmupPredict, signal, think: false,
            messages: [{ role: 'user', content: 'Say ok.' }] })) { /* drain */ }
          // One reply's speed swings by a third or more with whatever else the machine is doing, so take three and keep
          // the middle one. Prompt speed comes from the first: after that Ollama reuses its prompt cache.
          const replies = [];
          for (let i = 0; i < config.benchReplies; i++) {
            let done = null;
            for await (const c of ollama.chat({ model, numCtx, numPredict: config.benchNumPredict, signal, think: false,
              messages: [{ role: 'user', content: config.benchPrompt }] })) if (c.done) done = c;
            replies.push(done);
          }
          const first = replies[0];
          const speeds = replies.filter((r) => r?.eval_duration).map((r) => r.eval_count / (r.eval_duration / 1e9)).sort((x, y) => x - y);
          const ps = (await ollama.ps()).find((m) => m.name === model);
          const row = {
            id: newId(), batch_id: batchId, model, num_ctx: numCtx,
            vram_mib: ps ? Math.round(ps.size_vram / MIB_BYTES) : load?.vramMiB ?? null,
            size_mib: ps ? Math.round(ps.size / MIB_BYTES) : null,
            spill_mib: ps ? Math.max(0, Math.round((ps.size - ps.size_vram) / MIB_BYTES)) : load?.spillMiB ?? null,
            load_ms: load?.warm ? null : load?.loadMs ?? null,
            prompt_tps: first?.prompt_eval_duration ? first.prompt_eval_count / (first.prompt_eval_duration / 1e9) : null,
            gen_tps: speeds.length ? speeds[Math.floor(speeds.length / 2)] : null,
          };
          insert(row);
          return row;
        },
        // Think models may reject think:false on older Ollama; any failure is recorded on the cell, never fatal to the batch.
        onError: (err) => { if (err.code !== 'STOPPED') insert({ id: newId(), batch_id: batchId, model, num_ctx: numCtx, error_code: err.code, error_message: err.message }); },
      });
      jobs.push(job.id);
    }
    batches.set(batchId, jobs);
    return { batchId, cells: jobs.length, skipped };
  }

  function insert(r) {
    db.run(`INSERT INTO bench_results (id, batch_id, model, num_ctx, vram_mib, size_mib, spill_mib, load_ms, prompt_tps, gen_tps, error_code, error_message, created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`, r.id, r.batch_id, r.model, r.num_ctx, r.vram_mib ?? null, r.size_mib ?? null, r.spill_mib ?? null,
      r.load_ms ?? null, r.prompt_tps ?? null, r.gen_tps ?? null, r.error_code ?? null, r.error_message ?? null, now());
    models.forget(r.model);
    bus.emit('bench', r);
  }

  function stop(batchId) {
    const ids = batches.get(batchId) ?? [];
    let n = 0;
    for (const id of ids) if (queue.stop(id)) n++;
    return { stopped: n };
  }

  const list = ({ model } = {}) => db.all(`SELECT * FROM bench_results WHERE (? IS NULL OR model = ?) ORDER BY created_at DESC LIMIT ?`, model ?? null, model ?? null, config.benchListLimit);

  return { start, stop, list };
}
