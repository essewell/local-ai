// What's installed, what it can do, and whether it fits on the card at a given context size.
import { config, MIB_BYTES } from './config.js';
import { Err } from './errors.js';
import { estimateKvMiB, measuredNeed, fitCheck } from './gpu.js';

export function createModels({ ollama, db, gpu }) {
  const showCache = new Map();

  async function info(model) {
    if (showCache.has(model)) return showCache.get(model);
    try {
      const s = await ollama.show(model);
      const v = { capabilities: s.capabilities ?? [], modelInfo: s.model_info ?? {}, details: s.details ?? {} };
      showCache.set(model, v);
      return v;
    } catch (e) {
      if (e.code === 'MODEL_MISSING') throw Err.modelMissing(model);
      throw e;
    }
  }

  function benchPoints(model) {
    return db.all(`SELECT num_ctx AS numCtx, MAX(vram_mib) AS vramMiB, AVG(gen_tps) AS genTps FROM bench_results
      WHERE model = ? AND vram_mib IS NOT NULL AND error_code IS NULL AND (spill_mib IS NULL OR spill_mib = 0)
      GROUP BY num_ctx`, model);
  }

  async function list() {
    const tags = await ollama.tags();
    return Promise.all(tags.map(async (t) => {
      let i = null;
      try { i = await info(t.name); } catch { /* listed without capabilities */ }
      const ctxMax = i ? Object.entries(i.modelInfo).find(([k]) => k.endsWith('.context_length'))?.[1] ?? null : null;
      return {
        name: t.name, sizeMiB: Math.round(t.size / MIB_BYTES), modifiedAt: t.modified_at,
        family: t.details?.family, params: t.details?.parameter_size, quant: t.details?.quantization_level,
        capabilities: i?.capabilities ?? [], contextMax: ctxMax, measured: benchPoints(t.name),
        embedOnly: i ? !i.capabilities.includes('completion') : false,
      };
    }));
  }

  async function fit(model, numCtx) {
    const tags = await ollama.tags();
    const tag = tags.find((t) => t.name === model);
    if (!tag) throw Err.modelMissing(model);
    const i = await info(model);
    if (!gpu.state.budget) await gpu.tick();
    return fitCheck({
      model, numCtx,
      weightsMiB: Math.round(tag.size / MIB_BYTES),
      kvMiB: estimateKvMiB(i.modelInfo, numCtx),
      measured: measuredNeed(benchPoints(model), numCtx),
      budget: gpu.state.budget,
    });
  }

  return { list, info, fit, benchPoints, forget: (m) => showCache.delete(m) };
}

export const clampCtx = (n) => {
  const v = Number(n);
  if (!Number.isFinite(v)) return config.defaultNumCtx;
  return Math.min(Math.max(Math.round(v), config.minNumCtx), config.maxNumCtx);
};
