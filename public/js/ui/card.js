// An agent as a playable card: mana cost, name, model, art, flavor line, footer with context, tools and GPU state.
import { html } from '../../vendor/preact-htm.js';
import { AgentArt } from './art.js';
import { CostPips, gb } from './mana.js';

export const ctxK = (n) => (n >= 1024 ? `${Math.round(n / 1024)}K` : String(n));
export const toolsOf = (agent) => { try { return JSON.parse(agent.tools || '[]'); } catch { return []; } };

export function Card({ agent, fitEntry, selected, onGpu, disabled, onSelect }) {
  const fit = fitEntry?.fit;
  const missing = fitEntry?.error?.code === 'MODEL_MISSING';
  const unaffordable = fit?.fits === false;
  const tools = toolsOf(agent);
  const estimated = fit && fit.source !== 'measured';
  const cls = ['card', selected && 'is-selected', onGpu && 'is-on-gpu', unaffordable && 'is-unaffordable', (missing || disabled) && 'is-disabled']
    .filter(Boolean).join(' ');
  const costText = fit ? `${gb(fit.needMiB)}` : missing ? '–' : '…';
  const costLabel = fit
    ? `Costs ${gb(fit.needMiB)} GB of ${fit.soft ? 'memory' : 'VRAM'}, ${estimated ? 'estimated' : 'measured on this computer'}${unaffordable ? (fit.soft ? '; it will be a tight squeeze' : `; ${gb(fit.spillMiB)} GB would spill to CPU`) : ''}.`
    : missing ? 'Model not installed.' : 'Checking the cost.';

  let state;
  if (missing) state = html`<span class="ft-warn">Not installed</span>`;
  else if (onGpu) state = html`<span class="ft-gpu">Loaded</span>`;
  else if (unaffordable && fit.soft) state = html`<span class="ft-warn">Tight fit</span>`;
  else if (unaffordable) state = html`<span class="ft-danger">Spills ${gb(fit.spillMiB)} GB</span>`;
  else if (fit) state = html`<span>${estimated ? 'Estimated' : 'Measured'}</span>`;
  else state = html`<span>…</span>`;

  return html`<li class=${cls}>
    <div class="card-cost">
      ${fit ? html`<${CostPips} needMiB=${fit.needMiB} availableMiB=${fit.availableMiB} />` : html`<span class="cost-pips cost-pips-empty" aria-hidden="true">${Array.from({ length: 12 }, () => html`<i class="cpip"></i>`)}</span>`}
      <b class=${`cost-num ${estimated ? 'is-est' : ''}`} aria-hidden="true">${estimated ? '~' : ''}${costText}</b>
    </div>
    <h3 class="card-name">
      <button type="button" class="card-pick" aria-pressed=${selected ? 'true' : 'false'} disabled=${disabled}
        aria-describedby=${`cost-${agent.id}`} onClick=${() => onSelect?.(agent)}>${agent.name}</button>
    </h3>
    <span class="sr-only" id=${`cost-${agent.id}`}>${costLabel}</span>
    <code class="card-model">${agent.model}</code>
    <div class="card-art"><${AgentArt} seed=${agent.avatar_seed} /></div>
    <p class="card-flavor">${agent.tagline || agent.personality.split(/(?<=[.!?])\s/)[0]}</p>
    <div class="card-ft"><span>${ctxK(agent.num_ctx)} ctx · ${tools.length} ${tools.length === 1 ? 'tool' : 'tools'}</span>${state}</div>
  </li>`;
}
