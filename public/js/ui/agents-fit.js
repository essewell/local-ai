// Deck builder pricing: a card's VRAM cost laid on the live mana pool, and the context picker with a price on every size.
import { html } from '../../vendor/preact-htm.js';
import { useStore, useFit, checkFit } from '../store.js';
import { GB, gb } from './mana.js';
import { ctxK } from './card.js';
import { ErrorCard } from './error-card.js';
import { Icon } from './icons.js';
import { Button } from './button.js';

const POOL_FALLBACK_MIB = 12 * GB; // drawn when nvidia-smi hasn't answered yet
const MAX_SPILL_PIPS = 12;         // spill pips drawn past the pool edge before "+N GB more"
const PIP_STAGGER_MS = 28;         // same left-to-right fill as the table's mana pool

// Coverage of [a, b) (in GB) inside pip i, as left/width percentages. Zero-width segments park at the nearest edge
// so they grow from the right place when the cost changes.
function cover(i, a, b) {
  const lo = Math.max(a, i), hi = Math.min(b, i + 1);
  return hi > lo ? { left: (lo - i) * 100, width: (hi - lo) * 100 } : { left: Math.max(0, Math.min(1, a - i)) * 100, width: 0 };
}

function Pips({ count, offset = 0, segs, off = false }) {
  return Array.from({ length: count }, (_, k) => {
    const i = k + offset;
    return html`<span class=${`pip${off ? ' pip-off' : ''}`} key=${i}>
      ${segs.map(([kind, a, b]) => {
        const g = cover(i, a, b);
        return html`<i key=${kind} class=${`seg seg-${kind}`} style=${`left:${g.left}%;width:${g.width}%;transition-delay:${i * PIP_STAGGER_MS}ms`}></i>`;
      })}
    </span>`;
  });
}

const SOURCE = {
  measured: ['Measured', 'Benched on this card at this context.'],
  estimated: ['Estimated', 'Weights plus a context formula. Bench it for the real number.'],
  'weights-only': ['Weights only', "Couldn't read the model's layout, so context isn't counted. Bench it for the real number."],
};

export function FitPreview({ entry, model, numCtx, safetyMiB = 0, lighter, onLighter }) {
  const budget = useStore((s) => s.gpu?.budget);
  const fit = entry?.fit;
  const totalMiB = budget?.totalMiB ?? POOL_FALLBACK_MIB;
  const poolPips = Math.max(1, Math.round(totalMiB / GB));
  const judged = fit?.availableMiB != null;

  // Everything in GB from the left edge of the pool. The desktop share is read back from the fit so the drawing and
  // the numbers below always agree, even if the desktop grew a little since.
  const d = judged ? Math.max(0, totalMiB - safetyMiB - fit.availableMiB) / GB : 0;
  const edge = judged ? (totalMiB - safetyMiB) / GB : Infinity;
  const w = fit ? Math.min(fit.weightsMiB, fit.needMiB) / GB : 0;
  const n = fit ? fit.needMiB / GB : 0;
  const end = d + n;
  const segs = [
    ['margin', Math.min(edge, poolPips), judged ? poolPips : 0],
    ['desk', 0, d],
    ['weights', d, Math.min(d + w, edge)],
    ['context', d + w, Math.min(end, edge)],
    ['over', Math.min(end, edge), end],
  ];
  const spillPips = fit ? Math.max(0, Math.ceil(end - poolPips)) : 0;
  const shownSpill = Math.min(spillPips, MAX_SPILL_PIPS);
  const hiddenGb = Math.max(0, end - poolPips - shownSpill);
  const spills = fit?.fits === false;
  const src = SOURCE[fit?.source] ?? SOURCE.estimated;
  const est = fit && fit.source !== 'measured';
  const label = fit
    ? `${model} at ${ctxK(numCtx)} context needs ${gb(fit.needMiB)} GB; ${judged ? `${gb(fit.availableMiB)} GB is free for it${spills ? `, so ${gb(fit.spillMiB)} GB would spill to system RAM` : ''}` : 'no VRAM reading to compare against'}.`
    : 'Reading the cost.';

  return html`<section class="fit" aria-labelledby="fit-h" aria-busy=${entry ? 'false' : 'true'}>
    <div class="fit-head">
      <h3 id="fit-h">Mana cost</h3>
      ${fit ? html`<span class=${`fit-src${est ? ' is-est' : ''}`} title=${src[1]}>${src[0]}</span>` : null}
    </div>
    ${entry?.error ? html`<${ErrorCard} error=${entry.error} compact onRetry=${() => checkFit(model, numCtx).catch(() => {})} />` : html`
      <div class=${`pool fit-pool${fit ? '' : ' pool-blank'}`} role="img" aria-label=${label}>
        <${Pips} count=${poolPips} segs=${segs} />
      </div>
      ${shownSpill ? html`<div class="fit-spill-row">
        <span class="fit-edge">Off the board</span>
        <div class="pool fit-pool fit-spill" aria-hidden="true"><${Pips} count=${shownSpill} offset=${poolPips} segs=${segs} off /></div>
        ${hiddenGb > 0 ? html`<span class="fit-more">+${hiddenGb.toFixed(1)} GB more</span>` : null}
      </div>` : null}
      <div class="fit-keys" aria-hidden="true">
        <span><i class="key key-desk"></i>Desktop</span><span><i class="key key-weights"></i>Weights</span>
        <span><i class="key key-context"></i>Context + runtime</span><span><i class="key key-margin"></i>Safety</span>
        ${spills ? html`<span class="danger-text"><i class="key key-over"></i>Spill</span>` : null}
      </div>
      <dl class="fit-nums" aria-live="polite">
        <div>
          <dt>Needs</dt>
          <dd><b class=${spills ? 'danger-text' : ''}>${fit ? `${est ? '~' : ''}${gb(fit.needMiB)}` : '…'}</b> GB</dd>
          ${fit ? html`<dd class="fit-sub">${fit.source === 'measured' ? `measured at ${ctxK(numCtx)}`
            : `${gb(fit.weightsMiB)} weights + ${gb(fit.kvMiB ?? 0)} context + ${gb(fit.overheadMiB)} runtime`}</dd>` : null}
        </div>
        <div>
          <dt>Room for it</dt>
          <dd><b>${judged ? gb(fit.availableMiB) : '—'}</b> GB</dd>
          ${judged ? html`<dd class="fit-sub">${gb(totalMiB)} card − ${gb(d * GB)} desktop − ${gb(safetyMiB)} safety</dd>`
            : fit ? html`<dd class="fit-sub">No VRAM reading yet</dd>` : null}
        </div>
      </dl>
      ${!fit ? html`<p class="fit-verdict">Reading the cost of <code>${model || 'this model'}</code>…</p>`
        : !judged ? html`<p class="fit-verdict">Can't judge the fit without a VRAM reading. Casting still works.</p>`
        : spills ? html`<div class="fit-warn" role="status">
            <span class="err-icon"><${Icon} name="alert" /></span>
            <div>
              <h4>Overcast: ${gb(fit.spillMiB)} GB would spill</h4>
              <p>That part runs from system RAM on the CPU and crawls. ${lighter ? `At ${ctxK(lighter)} it fits.` : 'No context size fits this model; pick a smaller one.'}</p>
              ${lighter ? html`<div class="row"><${Button} size="sm" variant="gold-outline" onClick=${() => onLighter(lighter)}>Drop to ${ctxK(lighter)}</${Button}></div>` : null}
            </div>
          </div>`
        : html`<p class="fit-verdict fit-ok"><${Icon} name="check" />Fits with ${gb(fit.availableMiB - fit.needMiB)} GB to spare.</p>`}
      ${est && fit ? html`<p class="fit-note">${src[1]} <a href="/bench">Open the bench</a></p>` : null}
    `}
  </section>`;
}

function CtxOption({ name, model, ctx, checked, overMax, onChange }) {
  const entry = useFit(model, ctx);
  const fit = entry?.fit;
  const price = fit ? `${fit.source === 'measured' ? '' : '~'}${gb(fit.needMiB)}` : entry?.error ? '–' : '…';
  const cls = ['ctx-opt', checked && 'is-on', fit?.fits === false && 'is-over', overMax && 'is-past-max'].filter(Boolean).join(' ');
  return html`<label class=${cls}>
    <input type="radio" name=${name} value=${ctx} checked=${checked} onChange=${() => onChange(ctx)} />
    <span class="ctx-k">${ctxK(ctx)}</span>
    <span class="ctx-price"><span class="sr-only">costs </span>${price}<span class="sr-only"> GB${fit?.fits === false ? ', spills' : ''}${overMax ? ', past the model limit' : ''}</span></span>
  </label>`;
}

export function CtxPicker({ id, model, value, choices, contextMax, onChange }) {
  const all = choices.includes(value) ? choices : [...choices, value].sort((a, b) => a - b);
  return html`<fieldset class="ctx-pick" id=${id} aria-describedby=${`${id}-hint`}>
    <legend class="sr-only">Context size</legend>
    ${all.map((c) => html`<${CtxOption} key=${c} name=${id} model=${model} ctx=${c} checked=${c === value}
      overMax=${contextMax != null && c > contextMax} onChange=${onChange} />`)}
  </fieldset>`;
}
