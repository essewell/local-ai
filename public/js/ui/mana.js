// The mana pool (live VRAM, 1 pip = 1 GB), mana-cost pips for cards, and a plain meter.
import { html } from '../../vendor/preact-htm.js';

export const GB = 1024;
export const gb = (mib, digits = 1) => (mib == null ? '—' : (mib / GB).toFixed(digits));
const shortGpu = (name = '') => name.replace(/^NVIDIA\s+/i, '').replace(/^GeForce\s+/i, '');
const ctxK = (n) => (n >= 1024 ? `${Math.round(n / 1024)}K` : String(n));

// Coverage of [a, b) (in GB) inside pip i, as left/width percentages.
function cover(i, a, b) {
  const lo = Math.max(a, i), hi = Math.min(b, i + 1);
  return hi > lo ? { left: (lo - i) * 100, width: (hi - lo) * 100 } : { left: Math.max(0, Math.min(1, a - i)) * 100, width: 0 };
}

export function ManaPool({ budget, queue, loaded = [], preview = null }) {
  const pips = budget ? Math.max(1, Math.round(budget.totalMiB / GB)) : 12;
  const d = budget ? budget.desktopMiB / GB : 0;
  const w = budget ? budget.weightsMiB / GB : 0;
  const c = budget ? budget.contextMiB / GB : 0;
  const segs = [['desk', 0, d], ['weights', d, d + w], ['context', d + w, d + w + c]];
  const ram = budget?.kind === 'ram';
  const what = ram ? 'memory' : 'VRAM';
  const model = budget?.models?.[0];
  const ctxLen = loaded.find((m) => m.name === model?.name)?.context_length ?? model?.contextLength;
  const label = budget
    ? `${gb(budget.totalMiB)} GB of ${what}: desktop and other apps ${gb(budget.desktopMiB)} GB, weights ${gb(budget.weightsMiB)} GB, context ${gb(budget.contextMiB)} GB, free ${gb(budget.freeMiB)} GB.`
    : 'No memory reading available.';
  const waiting = queue?.pending?.length ?? 0;

  // "If cast" ghosts: the model would load right after the desktop's share (whatever Ollama holds now is swapped out).
  const pf = preview?.fit;
  let ghost = null;
  if (pf && budget && pf.availableMiB != null) {
    const edge = d + pf.availableMiB / GB, w = Math.min(pf.weightsMiB, pf.needMiB) / GB, end = d + pf.needMiB / GB;
    ghost = {
      segs: [['gweights', d, Math.min(d + w, edge)], ['gcontext', d + w, Math.min(end, edge)], ['gover', Math.min(end, edge), Math.min(end, pips)]],
      left: Math.max(0, (pf.availableMiB - pf.needMiB) / GB), spill: pf.spillMiB,
    };
  }

  return html`<section class="panel pool-panel" aria-labelledby="pool-h">
    <h2 id="pool-h">Mana pool</h2>
    <p class="sub">${budget ? `${shortGpu(budget.name)} · ${gb(budget.totalMiB)} GB · 1 pip = 1 GB` : 'Waiting for a memory reading'}</p>
    <div class=${`pool ${budget ? '' : 'pool-blank'}`} role="img" aria-label=${label}>
      ${Array.from({ length: pips }, (_, i) => html`<span class="pip">
        ${[...segs, ...(ghost?.segs ?? [])].map(([k, a, b]) => {
          const g = cover(i, a, b);
          return html`<i class=${`seg seg-${k}`} style=${`left:${g.left}%;width:${g.width}%;transition-delay:${i * 28}ms`}></i>`;
        })}
      </span>`)}
    </div>
    ${ghost ? html`<p class="ghost-line" aria-live="polite">
      <i class="key key-gweights" aria-hidden="true"></i><i class="key key-gcontext" aria-hidden="true"></i>
      <span>If you cast <b>${preview.name}</b>: ${pf.source === 'measured' ? '' : '~'}${gb(pf.needMiB)} GB, ${ghost.spill > 0
        ? html`<b class="danger-text">spills ${gb(ghost.spill)} GB</b>` : `${gb(ghost.left)} GB left`}.</span>
    </p>` : null}
    ${budget ? html`<dl class="legend">
      <div><dt><i class="key key-desk"></i>Desktop & other apps</dt><dd>${gb(budget.desktopMiB)} GB</dd></div>
      <div><dt><i class="key key-weights"></i>Weights${model ? html` · <code>${model.name}</code>` : ''}</dt><dd>${gb(budget.weightsMiB)} GB</dd></div>
      <div><dt><i class="key key-context"></i>Context${ctxLen ? ` · ${ctxK(ctxLen)}` : ''}</dt><dd>${gb(budget.contextMiB)} GB</dd></div>
      <div class="legend-free"><dt><i class="key key-free"></i>Free</dt><dd>${gb(budget.freeMiB)} GB</dd></div>
    </dl>` : html`<p class="note">Your graphics card hasn't answered yet, so the pool is unknown. Casting still works; fit checks can't warn you.</p>`}
    <div class="pool-foot">
      <span>${ram ? 'Running on your processor · queue' : 'GPU queue'}: ${queue?.paused ? 'paused' : queue?.current ? '1 running' : 'idle'}${waiting ? ` · ${waiting} waiting` : ''}</span>
      ${budget ? html`<span>${ram ? '' : `${budget.utilPct}% busy · ${budget.tempC}°C`}</span>` : null}
    </div>
  </section>`;
}

// Mana cost of a card: 12 small pips, gold up to what the pool can pay, danger past it.
export function CostPips({ needMiB, availableMiB, max = 12 }) {
  const need = needMiB / GB;
  const avail = availableMiB == null ? Infinity : availableMiB / GB;
  return html`<span class="cost-pips" aria-hidden="true">
    ${Array.from({ length: max }, (_, i) => {
      const paid = Math.max(0, Math.min(1, Math.min(need, avail) - i));
      const over = Math.max(0, Math.min(1, need - Math.max(i, avail)));
      const overLeft = Math.max(0, Math.min(1, avail - i));
      return html`<i class="cpip">
        ${paid > 0 ? html`<b class="cpip-paid" style=${`width:${paid * 100}%`}></b>` : null}
        ${over > 0 ? html`<b class="cpip-over" style=${`left:${overLeft * 100}%;width:${over * 100}%`}></b>` : null}
      </i>`;
    })}
  </span>`;
}

export function Meter({ value, max, tone = 'teal', label }) {
  const pct = max ? Math.min(100, (value / max) * 100) : 0;
  return html`<div class=${`meter meter-${tone}`} role="meter" aria-label=${label} aria-valuemin="0" aria-valuemax=${max ?? 0} aria-valuenow=${value ?? 0}>
    <i style=${`transform:scaleX(${pct / 100})`}></i>
  </div>`;
}
