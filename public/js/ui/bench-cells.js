// The bench as a dealt hand: one card per model x context. Face down while it waits, flipped face up with its numbers.
// Error text comes from Ollama and is untrusted: it only ever becomes text nodes.
import { html } from '../../vendor/preact-htm.js';
import { Icon } from './icons.js';
import { CostPips, gb } from './mana.js';
import { ctxK } from './card.js';

const MS_PER_S = 1000;
const LOAD_FLOOR_MS = 100;    // under a tenth of a second reads as <0.1s, not a misleading 0.0s
const TPS_WHOLE_AT = 100;     // 100 tok/s and up drops the decimal so the column stays narrow
const fmt1 = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1, minimumFractionDigits: 1 });
const fmt0 = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 });
const tps = (v) => (v == null ? '—' : v >= TPS_WHOLE_AT ? fmt0.format(v) : fmt1.format(v));

export const ERROR_TITLES = {
  OUT_OF_MEMORY: 'Out of memory', MODEL_MISSING: 'Not installed', OLLAMA_DOWN: "Ollama didn't answer", STREAM_CUT: 'Stream cut off',
  WOULD_SPILL: "Wouldn't fit", BAD_TOOL_CALLS: 'Fumbled', INTERNAL: 'Failed',
};
const WAITING = {
  queued: ['On deck', 'Waiting for the GPU'], fit: ['Checking fit', 'Sizing it up'], swapping: ['Swapping', 'Unloading the last model'],
  loading: ['Loading', 'Into memory'], running: ['Measuring', 'Timing tokens'], skipped: ['Not measured', 'Stopped before its turn'],
};
const LIVE_STATES = ['fit', 'loading', 'swapping', 'running'];

// cells: Map key `${model}@${numCtx}` -> { state, row }
export const cellKey = (model, numCtx) => `${model}@${numCtx}`;

function Stat({ label, unit, children, cls = '' }) {
  return html`<div class=${cls}><dt>${label}<span class="sr-only"> ${unit}</span></dt><dd>${children}</dd></div>`;
}

function Face({ cell, availableMiB }) {
  const r = cell.row;
  if (cell.state === 'error') {
    return html`<div class=${`bcc bcc-error${r.fresh ? ' is-fresh' : ''}`}>
      <span class="bcc-err-title"><${Icon} name="alert" />${ERROR_TITLES[r.error_code] ?? 'Failed'}</span>
      <p class="bcc-reason" title=${r.error_message ?? ''}>${r.error_message ?? 'No reason was recorded.'}</p>
    </div>`;
  }
  if (cell.state === 'done') {
    const spill = r.spill_mib ?? 0;
    const need = r.size_mib ?? (r.vram_mib ?? 0) + spill;
    return html`<div class=${`bcc bcc-done${spill > 0 ? ' is-spill' : ''}${r.fresh ? ' is-fresh' : ''}`}>
      <div class="bcc-top">
        <span class="bcc-vram"><b>${gb(r.vram_mib)}</b> GB<span class="sr-only"> on the card</span></span>
        <${CostPips} needMiB=${need} availableMiB=${availableMiB} />
      </div>
      <dl class="bcc-stats">
        <${Stat} label="gen" unit="tokens per second" cls="bcc-gen">${tps(r.gen_tps)}</${Stat}>
        <${Stat} label="prompt" unit="tokens per second">${tps(r.prompt_tps)}</${Stat}>
        <${Stat} label="load" unit="seconds">${r.load_ms == null ? html`<span class="bcc-quiet">warm</span>` : r.load_ms < LOAD_FLOOR_MS ? '<0.1s' : `${fmt1.format(r.load_ms / MS_PER_S)}s`}</${Stat}>
        <${Stat} label="spill" unit="GB to system RAM" cls=${spill > 0 ? 'bcc-spill' : 'bcc-ok'}>${spill > 0 ? gb(spill) : 'none'}</${Stat}>
      </dl>
    </div>`;
  }
  const [title, sub] = WAITING[cell.state] ?? WAITING.queued;
  return html`<div class=${`bcc bcc-back bcc-${cell.state}`}>
    <span class="bcc-sigil" aria-hidden="true"></span>
    <span class="bcc-wait">${LIVE_STATES.includes(cell.state) ? html`<span class="dot is-live" aria-hidden="true"></span>` : null}${title}</span>
    <small>${sub}</small>
  </div>`;
}

export function BenchCells({ models, sizes, cells, availableMiB }) {
  return html`<div class="bc-scroll">
    <table class="bc-table" style=${`--cols:${sizes.length}`}>
      <caption class="sr-only">Bench results: each model at each context size. VRAM on the card, generation and prompt speed in tokens per second, load time, spill to system RAM, or the reason it failed.</caption>
      <thead><tr><td></td>${sizes.map((s) => html`<th scope="col">${ctxK(s)} <small>context</small></th>`)}</tr></thead>
      <tbody>
        ${models.map((m) => html`<tr>
          <th scope="row"><code title=${m}>${m}</code></th>
          ${sizes.map((s) => {
            const cell = cells.get(cellKey(m, s));
            if (!cell) return html`<td class="bc-none"><span class="sr-only">Not in this batch</span></td>`;
            return html`<td>
              <div class=${`bc-cell is-${cell.state}`}>
                <${Face} key=${cell.state} cell=${cell} availableMiB=${availableMiB} />
              </div>
            </td>`;
          })}
        </tr>`)}
      </tbody>
    </table>
  </div>
  <p class="bc-units">VRAM in GB, pips at 1 GB each · <b>gen</b> and <b>prompt</b> in tok/s · <b>load</b> in seconds, <i>warm</i> if it was already loaded · <b>spill</b> in GB pushed to system RAM</p>`;
}
