// Live VRAM budget (desktop / weights / context / free) and the fit check every load passes first.
import { execFile } from 'node:child_process';
import os from 'node:os';
import { config, MIB_BYTES } from './config.js';

const toMiB = (bytes) => Math.round((bytes ?? 0) / MIB_BYTES);

export function queryNvidiaSmi() {
  if (config.fakeGpu) {
    const [total, used] = config.fakeGpu.split(',').map(Number);
    return Promise.resolve({ ok: true, name: 'Fake GPU', totalMiB: total, usedMiB: used, utilPct: 0, tempC: 40 });
  }
  return new Promise((resolve) => {
    execFile(config.nvidiaSmi,
      ['--query-gpu=name,memory.total,memory.used,utilization.gpu,temperature.gpu', '--format=csv,noheader,nounits'],
      { timeout: config.nvidiaSmiTimeoutMs, windowsHide: true },
      (err, stdout) => {
        if (err) return resolve({ ok: false, retry: err.code !== 'ENOENT', error: `nvidia-smi unavailable: ${err.message.split('\n')[0]}` });
        const [name, total, used, util, temp] = stdout.trim().split('\n')[0].split(',').map((s) => s.trim());
        resolve({ ok: true, name, totalMiB: Number(total), usedMiB: Number(used), utilPct: Number(util), tempC: Math.round(Number(temp)) });
      });
  });
}

// "Mana is memory": with no usable NVIDIA card the pool is the computer's own RAM.
export const queryRam = () => Promise.resolve({
  ok: true, kind: 'ram', name: 'System memory', totalMiB: toMiB(os.totalmem()), usedMiB: toMiB(os.totalmem() - os.freemem()), utilPct: null, tempC: null,
});

// NVIDIA card if there is a big enough one, else RAM. Once a card has answered, a later hiccup stays an error.
export function createMemoryQuery(smi = queryNvidiaSmi, ram = queryRam) {
  let card = null, failures = 0;
  return async () => {
    if (card === false) return ram();
    const g = await smi();
    if (g.ok && g.totalMiB >= config.minVramMiB) { card = true; return g; }
    if (card) return g;
    // Right after sign-in the driver can be slow. "No such program" settles it at once.
    if (g.retry && ++failures < config.nvidiaSmiTries) return g;
    card = false;
    return ram();
  };
}

// Split nvidia-smi "used" into what Ollama holds and what the desktop/games hold.
// Weights come from the model file size (tags); anything Ollama holds beyond that is KV cache + compute buffers.
export function computeBudget(gpu, loaded, tagSizes) {
  if (!gpu?.ok) return null;
  let weights = 0, context = 0;
  const models = loaded.map((m) => {
    // On a RAM pool everything a model holds counts, wherever Ollama put it.
    const vram = toMiB(gpu.kind === 'ram' ? m.size : m.size_vram);
    const total = toMiB(m.size);
    const fileMiB = toMiB(tagSizes.get(m.name) ?? tagSizes.get(m.model) ?? m.size);
    const w = Math.min(vram, fileMiB);
    weights += w;
    context += Math.max(0, vram - w);
    return { name: m.name, vramMiB: vram, totalMiB: total, spillMiB: Math.max(0, total - vram), contextLength: m.context_length ?? null, expiresAt: m.expires_at };
  });
  const ollamaMiB = weights + context;
  const desktop = Math.max(0, gpu.usedMiB - ollamaMiB);
  const free = Math.max(0, gpu.totalMiB - gpu.usedMiB);
  return {
    totalMiB: gpu.totalMiB, usedMiB: gpu.usedMiB, desktopMiB: desktop, weightsMiB: weights, contextMiB: context, freeMiB: free,
    kind: gpu.kind ?? 'vram', cellMiB: config.vramCellMiB, models, name: gpu.name, utilPct: gpu.utilPct, tempC: gpu.tempC,
  };
}

// Gemma-style models without an explicit pattern use 5 sliding-window layers per global layer.
const DEFAULT_SWA_PERIOD = 6;

// KV cache, summed per layer: 2 (K,V) * kv_heads * head_dim * tokens * bytes. Sliding-window layers only hold the
// window; layers with 0 KV heads (SSM / linear attention in hybrids like qwen3.5) hold none. Still an estimate,
// so measured bench numbers override it.
export function estimateKvMiB(modelInfo, numCtx) {
  if (!modelInfo) return null;
  const arch = modelInfo['general.architecture'] ?? Object.keys(modelInfo).find((k) => k.endsWith('.block_count'))?.split('.')[0];
  const get = (k) => modelInfo[`${arch}.${k}`];
  const layers = get('block_count');
  if (!layers) return null;
  const at = (v, i) => (Array.isArray(v) ? v[i] : v);
  const kvHeads = get('attention.head_count_kv') ?? get('attention.head_count');
  const headCount = at(get('attention.head_count'), 0);
  const keyLen = get('attention.key_length') ?? (get('embedding_length') && headCount ? get('embedding_length') / headCount : undefined);
  const valLen = get('attention.value_length') ?? keyLen;
  if (kvHeads == null || !keyLen) return null;
  const window = get('attention.sliding_window');
  const pattern = get('attention.sliding_window_pattern');
  // No pattern key: Gemma 3 uses 5 local : 1 global; other archs (gemma2, gpt-oss) alternate, so assume that (errs high).
  const isSwa = (i) => {
    if (!window) return false;
    if (Array.isArray(pattern)) return !!pattern[i];
    return String(arch).startsWith('gemma3') ? (i + 1) % DEFAULT_SWA_PERIOD !== 0 : i % 2 === 0;
  };

  let bytes = 0;
  for (let i = 0; i < layers; i++) {
    const heads = at(kvHeads, i);
    if (!heads) continue;
    const swa = isSwa(i);
    const k = swa ? get('attention.key_length_swa') ?? keyLen : keyLen;
    const v = swa ? get('attention.value_length_swa') ?? valLen : valLen;
    const tokens = swa ? Math.min(numCtx, window) : numCtx;
    bytes += heads * (k + v) * tokens * config.kvBytesPerElement;
  }
  return Math.round(bytes / MIB_BYTES);
}

// Measured points (from the bench) beat the formula: exact hit, else a straight line through the nearest two.
export function measuredNeed(points, numCtx) {
  if (!points?.length) return null;
  const sorted = [...points].sort((a, b) => a.numCtx - b.numCtx);
  const hit = sorted.find((p) => p.numCtx === numCtx);
  if (hit) return hit.vramMiB;
  if (sorted.length < 2) return null;
  let lo = sorted[0], hi = sorted[1];
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].numCtx >= numCtx) { lo = sorted[i - 1]; hi = sorted[i]; break; }
    lo = sorted[i - 1]; hi = sorted[i];
  }
  const slope = (hi.vramMiB - lo.vramMiB) / (hi.numCtx - lo.numCtx);
  return Math.round(lo.vramMiB + slope * (numCtx - lo.numCtx));
}

// availableMiB assumes one-model-at-a-time: whatever Ollama holds now is unloaded before this load.
export function fitCheck({ model, numCtx, weightsMiB, kvMiB, measured, budget }) {
  const estimate = weightsMiB + (kvMiB ?? 0) + config.runtimeOverheadMiB;
  const needMiB = measured ?? estimate;
  const ram = budget?.kind === 'ram';
  const availableMiB = budget ? Math.max(0, budget.totalMiB - budget.desktopMiB - (ram ? config.ramSafetyMarginMiB : config.safetyMarginMiB)) : null;
  const spillMiB = availableMiB == null ? null : Math.max(0, needMiB - availableMiB);
  return {
    model, numCtx, needMiB, weightsMiB, kvMiB, overheadMiB: config.runtimeOverheadMiB,
    // RAM is elastic (Windows pages other things out), so a tight fit on a RAM pool warns and never blocks.
    soft: ram, source: measured != null ? 'measured' : kvMiB != null ? 'estimated' : 'weights-only',
    availableMiB, spillMiB, fits: availableMiB == null ? null : spillMiB === 0,
    cells: { need: Math.ceil(needMiB / config.vramCellMiB), available: availableMiB == null ? null : Math.floor(availableMiB / config.vramCellMiB) },
  };
}

export function createGpuMonitor({ ollama, bus, query = createMemoryQuery(), intervalMs = config.gpuPollMs }) {
  let state = { gpu: null, loaded: [], budget: null, ollamaOk: null, at: 0 };
  let tagSizes = new Map();
  let timer;

  async function refreshTags() {
    try { tagSizes = new Map((await ollama.tags()).map((t) => [t.name, t.size])); } catch { /* reported via ollamaOk */ }
  }

  async function tick() {
    const [gpu, ps] = await Promise.all([query(), ollama.ps().then((m) => ({ ok: true, m }), () => ({ ok: false, m: [] }))]);
    if (ps.ok && ps.m.some((m) => !tagSizes.has(m.name))) await refreshTags();
    state = { gpu, loaded: ps.m, ollamaOk: ps.ok, budget: computeBudget(gpu, ps.m, tagSizes), at: Date.now() };
    bus?.emit('gpu', state);
    return state;
  }

  return {
    get state() { return state; },
    tick,
    refreshTags,
    start() { refreshTags().then(tick); timer = setInterval(() => tick().catch(() => {}), intervalMs); timer.unref?.(); },
    stop() { clearInterval(timer); },
  };
}
