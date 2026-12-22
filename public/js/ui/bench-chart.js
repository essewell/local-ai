// Memory needed vs context: one line per model, the 12 GB card limit, the usable budget, spills marked. Hand-drawn SVG.
// Colours follow the model (first benched = first slot), never its rank, so a new model never repaints old lines.
import { html, useState, useEffect, useRef, useMemo } from '../../vendor/preact-htm.js';
import { gb } from './mana.js';
import { ctxK } from './card.js';

// Slots: gold, teal-l, bone, desk, teal-m. Dash pattern and marker shape separate them as well as colour (--dash-N in bench.css).
export const SERIES_SLOTS = 5;
const MARKERS = ['circle', 'square', 'diamond', 'triangle', 'triangle-down'];
const KEY_W = 22;             // legend swatch width, px
const KEY_H = 12;
const GB = 1024;
const Y_STEP_GB = 2;          // gridline every 2 GB, matching 2 mana pips
const Y_STEP_WIDE_GB = 4;     // once the axis passes 24 GB
const Y_WIDE_AT_GB = 24;
const Y_HEADROOM_GB = 1;
const PAD_REM = { top: 1.2, right: 9.5, bottom: 2.4, left: 3.4 }; // right side holds the reference-line names
const X_INSET_REM = 1.6;      // keep the first and last context off the plot edge
const POINT_R = 4;
const SPILL_R = 7.5;
const HIT_HALF_REM = 1.6;

const fmt1 = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1, minimumFractionDigits: 1 });
export const seriesVar = (slot) => (slot < SERIES_SLOTS ? `var(--series-${slot + 1})` : 'var(--series-other)');
const seriesStyle = (slot) => `--c:${seriesVar(slot)};--dash:${slot < SERIES_SLOTS ? `var(--dash-${slot + 1})` : 'none'}`;
const shapeOf = (slot) => MARKERS[slot] ?? 'circle';

// Marker drawn around (0,0); the caller translates it. r is the half-size.
function Shape({ shape, r, cls }) {
  const k = r * 1.15;
  if (shape === 'square') return html`<rect class=${cls} x=${-r} y=${-r} width=${2 * r} height=${2 * r} />`;
  if (shape === 'diamond') return html`<polygon class=${cls} points=${`0,${-k * 1.2} ${k * 1.2},0 0,${k * 1.2} ${-k * 1.2},0`} />`;
  if (shape === 'triangle') return html`<polygon class=${cls} points=${`0,${-k * 1.2} ${k * 1.1},${k} ${-k * 1.1},${k}`} />`;
  if (shape === 'triangle-down') return html`<polygon class=${cls} points=${`0,${k * 1.2} ${k * 1.1},${-k} ${-k * 1.1},${-k}`} />`;
  return html`<circle class=${cls} r=${r} />`;
}

function Key({ slot }) {
  return html`<svg class="bc-key" width=${KEY_W} height=${KEY_H} viewBox=${`0 0 ${KEY_W} ${KEY_H}`} aria-hidden="true" style=${seriesStyle(slot)}>
    <line class="bc-key-line" x1="0" x2=${KEY_W} y1=${KEY_H / 2} y2=${KEY_H / 2} />
    <g transform=${`translate(${KEY_W / 2} ${KEY_H / 2})`}><${Shape} shape=${shapeOf(slot)} r="3.2" cls="bc-key-pt" /></g>
  </svg>`;
}

function useSize(ref) {
  const [size, setSize] = useState({ w: 0, h: 0, rem: 16 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const measure = () => setSize({ w: el.clientWidth, h: el.clientHeight, rem: parseFloat(getComputedStyle(document.documentElement).fontSize) || 16 });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return size;
}

// series: [{ model, slot, points: [{ numCtx, needMiB, vramMiB, spillMiB, genTps }] }]
export function BenchChart({ series, cardMiB, usableMiB }) {
  const wrap = useRef(null);
  const { w, h, rem } = useSize(wrap);
  const [hover, setHover] = useState(null); // index into ctxs
  const [kbd, setKbd] = useState(false);

  const ctxs = useMemo(() => [...new Set(series.flatMap((s) => s.points.map((p) => p.numCtx)))].sort((a, b) => a - b), [series]);
  const maxNeed = Math.max(cardMiB ?? 0, ...series.flatMap((s) => s.points.map((p) => p.needMiB)));
  const yMaxGb = Math.ceil(maxNeed / GB + Y_HEADROOM_GB);
  const step = yMaxGb > Y_WIDE_AT_GB ? Y_STEP_WIDE_GB : Y_STEP_GB;
  const yTop = Math.ceil(yMaxGb / step) * step;

  const pad = { t: PAD_REM.top * rem, r: PAD_REM.right * rem, b: PAD_REM.bottom * rem, l: PAD_REM.left * rem };
  const inset = X_INSET_REM * rem;
  const pw = Math.max(0, w - pad.l - pad.r);
  const ph = Math.max(0, h - pad.t - pad.b);
  const lo = Math.log2(ctxs[0] ?? 1), hi = Math.log2(ctxs[ctxs.length - 1] ?? 1);
  // Contexts double, so the x axis is log2: 4K → 8K → 16K sit evenly spaced.
  const x = (c) => (hi === lo ? pad.l + pw / 2 : pad.l + inset + ((Math.log2(c) - lo) / (hi - lo)) * (pw - 2 * inset));
  const y = (mib) => pad.t + ph - (mib / GB / yTop) * ph;
  const ticks = Array.from({ length: yTop / step + 1 }, (_, i) => i * step);

  const pick = (clientX) => {
    const box = wrap.current.getBoundingClientRect();
    const px = clientX - box.left;
    let best = null, dist = Infinity;
    ctxs.forEach((c, i) => { const d = Math.abs(x(c) - px); if (d < dist) { dist = d; best = i; } });
    return dist <= Math.max(HIT_HALF_REM * rem, pw / Math.max(1, ctxs.length) / 2) ? best : null;
  };
  const onKey = (e) => {
    if (!ctxs.length) return;
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      setKbd(true);
      const d = e.key === 'ArrowRight' ? 1 : -1;
      setHover((i) => (i == null ? (d > 0 ? 0 : ctxs.length - 1) : Math.max(0, Math.min(ctxs.length - 1, i + d))));
    } else if (e.key === 'Home' || e.key === 'End') { e.preventDefault(); setKbd(true); setHover(e.key === 'Home' ? 0 : ctxs.length - 1); }
    else if (e.key === 'Escape') setHover(null);
  };

  const hc = hover != null ? ctxs[hover] : null;
  const rows = hc == null ? [] : series.map((s) => ({ s, p: s.points.find((p) => p.numCtx === hc) })).filter((r) => r.p);
  const tipLeft = hc == null ? 0 : x(hc) > pad.l + pw / 2;
  const summary = `Memory each model needs at each context size, in GB. ${series.length} ${series.length === 1 ? 'model' : 'models'}. Card limit ${gb(cardMiB)} GB${usableMiB != null ? `, usable budget ${gb(usableMiB)} GB` : ''}. Use the left and right arrow keys to read each context size; the results grid below has every number.`;
  const ready = w > 0 && h > 0;
  const refs = [
    cardMiB != null && { key: 'card', mib: cardMiB, name: 'Card limit', cls: 'bc-ref-card' },
    usableMiB != null && { key: 'usable', mib: usableMiB, name: 'Usable', cls: 'bc-ref-usable' },
  ].filter(Boolean);
  // Two names a hair apart would overprint; nudge the lower one down.
  const labelY = refs.map((r) => y(r.mib));
  if (labelY.length === 2 && Math.abs(labelY[0] - labelY[1]) < 1.9 * rem) labelY[1] = labelY[0] + 1.9 * rem;

  return html`<div class="bc-wrap" ref=${wrap} tabindex="0" role="group" aria-label=${summary} aria-describedby="bc-tip"
    onKeyDown=${onKey} onBlur=${() => { setHover(null); setKbd(false); }}
    onPointerMove=${(e) => { setKbd(false); setHover(pick(e.clientX)); }} onPointerLeave=${() => !kbd && setHover(null)}>
    ${ready ? html`<svg class="bc-svg" width=${w} height=${h} viewBox=${`0 0 ${w} ${h}`} aria-hidden="true" focusable="false">
      ${usableMiB != null ? html`<rect class="bc-spillzone" x=${pad.l} y=${pad.t} width=${pw} height=${Math.max(0, y(usableMiB) - pad.t)} />` : null}
      ${ticks.map((t) => html`<g>
        <line class="bc-grid" x1=${pad.l} x2=${pad.l + pw} y1=${y(t * GB)} y2=${y(t * GB)} />
        <text class="bc-tick" x=${pad.l - 0.6 * rem} y=${y(t * GB)} text-anchor="end" dominant-baseline="middle">${t}${t === ticks[ticks.length - 1] ? ' GB' : ''}</text>
      </g>`)}
      ${ctxs.map((c) => html`<text class="bc-tick" x=${x(c)} y=${pad.t + ph + 1.4 * rem} text-anchor="middle">${ctxK(c)}</text>`)}
      <text class="bc-axis" x=${pad.l - 0.6 * rem} y=${pad.t + ph + 1.4 * rem} text-anchor="end">context</text>
      ${hc != null ? html`<line class="bc-cross" x1=${x(hc)} x2=${x(hc)} y1=${pad.t} y2=${pad.t + ph} />` : null}
      ${refs.map((r, i) => html`<g class=${`bc-ref ${r.cls}`}>
        <line x1=${pad.l} x2=${pad.l + pw} y1=${y(r.mib)} y2=${y(r.mib)} />
        <text x=${pad.l + pw + 0.6 * rem} y=${labelY[i]} dominant-baseline="middle"><tspan class="bc-ref-name">${r.name}</tspan><tspan x=${pad.l + pw + 0.6 * rem} dy="1.15em">${gb(r.mib)} GB</tspan></text>
      </g>`)}
      ${series.map((s) => {
        const pts = [...s.points].sort((a, b) => a.numCtx - b.numCtx);
        const d = pts.map((p, i) => `${i ? 'L' : 'M'}${x(p.numCtx).toFixed(1)} ${y(p.needMiB).toFixed(1)}`).join(' ');
        return html`<g class=${`bc-series${hc != null && !pts.some((p) => p.numCtx === hc) ? ' is-faint' : ''}`} style=${seriesStyle(s.slot)}>
          ${pts.length > 1 ? html`<path class="bc-line" d=${d} />` : null}
          ${pts.map((p) => html`<g>
            ${p.spillMiB > 0 ? html`<circle class="bc-spill" cx=${x(p.numCtx)} cy=${y(p.needMiB)} r=${SPILL_R} />` : null}
            <g transform=${`translate(${x(p.numCtx)} ${y(p.needMiB)})`}><${Shape} shape=${shapeOf(s.slot)} r=${POINT_R} cls=${`bc-pt${p.numCtx === hc ? ' is-hot' : ''}`} /></g>
          </g>`)}
        </g>`;
      })}
    </svg>` : null}
    <div id="bc-tip" class=${`bc-tip${tipLeft ? ' is-left' : ''}`} hidden=${hc == null} aria-live=${kbd ? 'polite' : 'off'}
      style=${hc != null ? `left:${x(hc)}px;top:${pad.t}px` : ''}>
      ${hc != null ? html`<b>${ctxK(hc)} context</b>
        <ul>${rows.map(({ s, p }) => html`<li>
          <${Key} slot=${s.slot} />
          <code>${s.model}</code>
          <span>${fmt1.format(p.needMiB / GB)} GB${p.spillMiB > 0 ? html` <em>${fmt1.format(p.spillMiB / GB)} spilled</em>` : ''}${p.genTps ? ` · ${fmt1.format(p.genTps)} tok/s` : ''}</span>
        </li>`)}</ul>` : null}
    </div>
  </div>`;
}

export function ChartLegend({ series }) {
  return html`<ul class="bc-legend" aria-label="Models on the chart">
    ${series.map((s) => html`<li><${Key} slot=${s.slot} /><code>${s.model}</code></li>`)}
    <li class="bc-legend-spill"><i class="bc-key-spill"></i>Spilled to CPU</li>
  </ul>`;
}
