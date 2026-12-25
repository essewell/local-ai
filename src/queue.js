// One GPU queue: one job, one loaded model at a time. Fit check before every load; "free the GPU" in one call.
import { config, MIB_BYTES } from './config.js';
import { Err, isAbort, LabError } from './errors.js';
import { newId } from './db.js';

export function createGpuQueue({ ollama, gpu, models, bus }) {
  const pending = [];
  let current = null;
  let paused = false;
  let wake = null;

  const view = (j) => j && { id: j.id, kind: j.kind, label: j.label, model: j.model, numCtx: j.numCtx, phase: j.phase, refId: j.refId };
  const snapshot = () => ({ paused, current: view(current), pending: pending.map(view), onDeck: view(pending[0]) });
  const publish = () => bus.emit('queue', snapshot());

  // job.run({ signal, load }) does the work once the model is resident.
  function enqueue(spec) {
    const job = { id: newId(), phase: 'queued', ctrl: new AbortController(), ...spec };
    job.promise = new Promise((resolve, reject) => { job.resolve = resolve; job.reject = reject; });
    job.promise.catch(() => {}); // callers that don't await still get their rejection via job.onError
    pending.push(job);
    publish();
    kick();
    return job;
  }

  async function prepare(job) {
    job.phase = 'fit'; publish();
    const fit = await models.fit(job.model, job.numCtx);
    if (fit.fits === false && !fit.soft && !job.allowSpill) throw Err.wouldSpill(fit);

    const loaded = await ollama.ps();
    const others = loaded.filter((m) => m.name !== job.model || (m.context_length && m.context_length !== job.numCtx));
    job.phase = others.length ? 'swapping' : 'loading'; publish();
    for (const m of others) await ollama.unload(m.name);

    const already = loaded.some((m) => m.name === job.model && (!m.context_length || m.context_length === job.numCtx));
    const t0 = Date.now();
    if (!already) { job.phase = 'loading'; publish(); await ollama.load(job.model, job.numCtx, job.ctrl.signal); }
    const after = (await ollama.ps()).find((m) => m.name === job.model);
    // "Spilled to CPU" means nothing when the pool already is the computer's memory.
    const spillMiB = after && !fit.soft ? Math.max(0, Math.round((after.size - after.size_vram) / MIB_BYTES)) : 0;
    const load = { fit, loadMs: already ? 0 : Date.now() - t0, warm: already, spillMiB, vramMiB: after ? Math.round(after.size_vram / MIB_BYTES) : null, unloaded: others.map((m) => m.name) };
    if (spillMiB > 0) bus.emit('warning', { code: 'SPILLED', message: `${job.model} spilled ${(spillMiB / 1024).toFixed(1)} GB to CPU. Expect slow tokens.`, model: job.model, spillMiB });
    gpu.tick().catch(() => {});
    return load;
  }

  // onError hooks write to SQLite; if one throws, the job must still settle and the queue must keep going.
  const fail = (job, err) => {
    try { job.onError?.(err); } catch (e) { console.error('queue onError failed:', e); }
    job.reject(err);
  };
  const kick = () => { pump().catch((e) => console.error('queue pump failed:', e)); };

  async function pump() {
    if (current || paused || !pending.length) return;
    current = pending.shift();
    const job = current;
    try {
      const load = job.model ? await prepare(job) : null;
      if (job.ctrl.signal.aborted) throw Err.stopped();
      job.phase = 'running'; publish();
      job.resolve(await job.run({ signal: job.ctrl.signal, load }));
    } catch (e) {
      const err = isAbort(e) || job.ctrl.signal.aborted ? Err.stopped() : e instanceof LabError ? e : new LabError('INTERNAL', e?.message ?? String(e), 500);
      fail(job, err);
    } finally {
      current = null;
      gpu.tick().catch(() => {});
      publish();
      queueMicrotask(kick);
    }
  }

  function stop(id) {
    if (current?.id === id || current?.refId === id) { current.ctrl.abort(); return true; }
    const i = pending.findIndex((j) => j.id === id || j.refId === id);
    if (i < 0) return false;
    const [job] = pending.splice(i, 1);
    fail(job, Err.stopped());
    publish();
    return true;
  }

  // The gaming button: pause the queue, stop the running job, unload every model Ollama holds.
  async function freeGpu() {
    paused = true;
    current?.ctrl.abort();
    publish();
    const before = gpu.state.budget;
    let loaded = [];
    try { loaded = await ollama.ps(); } catch (e) { throw e instanceof LabError ? e : Err.ollamaDown(ollama.baseUrl); }
    const unloaded = new Set();
    const unloadAll = (list) => Promise.all(list.map((m) => { unloaded.add(m.name); return ollama.unload(m.name); }));
    await unloadAll(loaded);
    // Ollama frees VRAM a beat after unload returns, and a load still in flight can land after the first ps.
    // Unload inside the poll so a late arrival is freed too.
    for (let i = 0; i < config.freeGpuPolls; i++) {
      await new Promise((r) => setTimeout(r, config.freeGpuPollMs));
      const left = await ollama.ps();
      if (!left.length) break;
      await unloadAll(left);
    }
    const after = (await gpu.tick()).budget;
    return { unloaded: [...unloaded], freedMiB: before && after ? Math.max(0, before.usedMiB - after.usedMiB) : null, budget: after, paused };
  }

  function resume() { paused = false; publish(); kick(); return snapshot(); }

  return { enqueue, stop, freeGpu, resume, snapshot, get paused() { return paused; } };
}
