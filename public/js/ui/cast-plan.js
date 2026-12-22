// Cast planning on the Table: switch the selected card's model and context on the fly, see each option's mana cost,
// and read a live token / speed estimate for the prompt being typed.
import { html, useState, useEffect } from '../../vendor/preact-htm.js';
import { api } from '../api.js';
import { useFit, useEvent } from '../store.js';
import { gb, Meter } from './mana.js';
import { ctxK, toolsOf } from './card.js';

const fmt = new Intl.NumberFormat();
const SECONDS_PER_MINUTE = 60;

// ---- one shared fetch of /api/status config and /api/models, kept for the life of the page ----
let cfgPromise = null;
export function useStatusConfig() {
  const [cfg, setCfg] = useState(null);
  useEffect(() => {
    cfgPromise ??= api.get('/api/status').then((s) => s.config, (e) => { cfgPromise = null; throw e; });
    cfgPromise.then(setCfg, () => {});
  }, []);
  return cfg;
}

export function useModels() {
  const [state, setState] = useState({ models: null, error: null });
  const load = () => api.get('/api/models').then((m) => setState({ models: m, error: null }), (error) => setState((s) => ({ ...s, error })));
  useEffect(() => { load(); }, []);
  useEvent('reconnected', load);
  return state;
}

export function useDebounced(value, ms) {
  const [v, setV] = useState(value);
  useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return v;
}

// ---- pure helpers ----
export const isEstimate = (fit) => fit.source !== 'measured';
export const costText = (fit) => `${isEstimate(fit) ? '~' : ''}${gb(fit.needMiB)} GB`;

// The largest context choice a model can hold, so a switch never leaves a card on a context its new model can't take.
export function clampCtx(choices, want, contextMax) {
  const ok = choices.filter((c) => contextMax == null || c <= contextMax);
  return ok.includes(want) || !ok.length ? want : ok.filter((c) => c <= want).pop() ?? ok[0];
}

// Mirrors systemPrompt() in src/runner.js; only its length matters for the estimate.
export function systemPromptText(agent, hasTools) {
  const tools = hasTools ? toolsOf(agent) : [];
  const toolLine = tools.length
    ? `You can use these tools: ${tools.join(', ')}. File tools only see a sandbox workspace folder; paths are relative like "notes/plan.md".`
    : 'You have no tools; just answer.';
  return `You are ${agent.name}. ${agent.personality}\n\n${toolLine}\nKeep answers focused and fun. This is a playful local lab, not real work.`;
}

// Bench points are one per benched context; use the nearest one that recorded a speed.
export function benchedSpeed(points, numCtx) {
  const timed = (points ?? []).filter((p) => p.genTps > 0);
  if (!timed.length) return null;
  const p = timed.reduce((best, q) => (Math.abs(q.numCtx - numCtx) < Math.abs(best.numCtx - numCtx) ? q : best));
  return { tps: p.genTps, atCtx: p.numCtx };
}

export function replyTime(tokens, tps) {
  const s = tokens / tps;
  return s < SECONDS_PER_MINUTE * 1.5 ? `${Math.max(1, Math.round(s))} s` : `${(s / SECONDS_PER_MINUTE).toFixed(1)} min`;
}

// ---- pickers ----
function ModelOption({ model, ctx }) {
  const entry = useFit(model, ctx);
  const fit = entry?.fit;
  const label = fit ? `${model} · ${costText(fit)} ${isEstimate(fit) ? 'est.' : 'measured'}${fit.fits === false ? ` · spills ${gb(fit.spillMiB)} GB` : ''}`
    : entry?.error ? `${model} · cost unknown` : `${model} · …`;
  return html`<option value=${model} class=${fit?.fits === false ? 'is-over' : ''}>${label}</option>`;
}

function CtxOption({ model, ctx }) {
  const fit = useFit(model, ctx)?.fit;
  return html`<option value=${ctx} class=${fit?.fits === false ? 'is-over' : ''}>${ctxK(ctx)}${fit ? ` · ${costText(fit)}${fit.fits === false ? ` · spills ${gb(fit.spillMiB)}` : ''}` : ''}</option>`;
}

export function PlanPickers({ agent, models, cfg, locked, onPlan }) {
  const chat = (models ?? []).filter((m) => !m.embedOnly);
  const cur = chat.find((m) => m.name === agent.model);
  const choices = cfg?.ctxChoices ?? [];
  const ctxs = [...new Set([...choices.filter((c) => cur?.contextMax == null || c <= cur.contextMax), agent.num_ctx])].sort((a, b) => a - b);
  const pickModel = (e) => {
    const name = e.currentTarget.value;
    const next = chat.find((m) => m.name === name);
    onPlan(agent, { model: name, num_ctx: clampCtx(choices, agent.num_ctx, next?.contextMax) });
  };
  const toolless = cur && !cur.capabilities.includes('tools') && toolsOf(agent).length > 0;
  return html`<div class="plan">
    <label class="plan-pick"><span>Model</span>
      <select class="plan-select plan-model" value=${agent.model} disabled=${locked || !models} onChange=${pickModel} aria-describedby="plan-note">
        ${!cur && models ? html`<option value=${agent.model}>${agent.model} · not installed</option>` : null}
        ${chat.map((m) => html`<${ModelOption} key=${m.name} model=${m.name} ctx=${agent.num_ctx} />`)}
      </select>
    </label>
    <label class="plan-pick"><span>Context</span>
      <select class="plan-select plan-ctx" value=${agent.num_ctx} disabled=${locked || !models} aria-describedby="plan-note"
        onChange=${(e) => onPlan(agent, { num_ctx: Number(e.currentTarget.value) })}>
        ${ctxs.map((c) => html`<${CtxOption} key=${c} model=${agent.model} ctx=${c} />`)}
      </select>
    </label>
    <p id="plan-note" class="plan-note" aria-live="polite">
      ${locked ? `Locked while ${agent.name} is queued or running.`
        : toolless ? html`<span class="warn-text">${agent.name} will play without tools on <code>${agent.model}</code>.</span>` : ''}
    </p>
  </div>`;
}

// ---- live prompt estimate ----
export function TokenEstimate({ agent, text, model, cfg }) {
  const debounced = useDebounced(text, cfg?.tokenEstimateDebounceMs ?? 0);
  if (!cfg || !agent) return html`<div class="est" aria-hidden="true"></div>`;
  const hasTools = !model || model.capabilities.includes('tools');
  const chars = systemPromptText(agent, hasTools).length + debounced.length;
  const tokens = Math.ceil(chars / cfg.charsPerTokenEstimate);
  const over = tokens > agent.num_ctx;
  const speed = benchedSpeed(model?.measured, agent.num_ctx);
  return html`<div class="est" aria-live="polite">
    <span class=${`est-tokens${over ? ' is-over' : ''}`}>
      <b>~${fmt.format(tokens)}</b> tokens <small>of ${fmt.format(agent.num_ctx)} ctx</small>
    </span>
    <${Meter} value=${Math.min(tokens, agent.num_ctx)} max=${agent.num_ctx} tone=${over ? 'danger' : 'teal'} label="Prompt tokens against the context" />
    ${over ? html`<span class="est-warn">The prompt alone overflows this context. Pick a bigger one or trim it.</span>` : null}
    <span class="est-speed">${speed
      ? html`<b>~${speed.tps.toFixed(0)} tok/s</b> <small>benched${speed.atCtx !== agent.num_ctx ? ` at ${ctxK(speed.atCtx)}` : ''}</small>`
      : html`<small>not benched</small>`}</span>
    <span class="est-time">${speed
      ? html`<b>~${replyTime(cfg.defaultNumPredict, speed.tps)}</b> <small>for ${fmt.format(cfg.defaultNumPredict)} tokens</small>`
      : html`<small>reply time unknown</small>`}</span>
  </div>`;
}
