// Bench: deal installed models x context sizes onto the card, measure real VRAM and speed, keep it all as history.
// Measured points replace the ~ estimates in every fit check, so the hand's mana costs get honest over time.
import { html, useState, useEffect, useRef, useCallback, useMemo } from '../../vendor/preact-htm.js';
import { api } from '../api.js';
import { useStore, useEvent, useFit, checkFit, toast } from '../store.js';
import { resumeQueue, freeGpu } from '../actions.js';
import { Icon } from '../ui/icons.js';
import { Button } from '../ui/button.js';
import { ErrorCard } from '../ui/error-card.js';
import { Meter, gb } from '../ui/mana.js';
import { ctxK } from '../ui/card.js';
import { BenchChart, ChartLegend } from '../ui/bench-chart.js';
import { BenchCells, cellKey } from '../ui/bench-cells.js';

const FALLBACK_CELL_CAP = 24;                       // config.benchMaxCells, used until /api/status answers
const FALLBACK_SIZES = [4096, 8192, 16384, 32768];  // config.benchCtxSizes, used until /api/status answers
const FALLBACK_CHOICES = [2048, 4096, 8192, 16384, 32768, 65536];
const FALLBACK_MARGIN_MIB = 400;                    // config.safetyMarginMiB, used until /api/status answers
const CARD_FALLBACK_MIB = 12 * 1024;                // the 12 GB hand limit when nvidia-smi has no reading
const PREVIEW_CTX = 8192;                           // the default agent context: what "On the cards" prices
const REFRESH_DEBOUNCE_MS = 400;
const PICK_KEY = 'spuddeck:bench-models';
const SIZES_KEY = 'spuddeck:bench-sizes';
const HISTORY_ROW_LIMIT = 500;                      // GET /api/bench returns at most this many rows
const DEAL_ID = 'bench-deal';

const when = (iso) => (iso ? new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');
const readJson = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } };
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const isChat = (m) => !m.embedOnly && (!m.capabilities?.length || m.capabilities.includes('completion'));

// refId is `${batchId}:${model}:${numCtx}`, and model names contain colons themselves.
function parseRef(ref = '') {
  const a = ref.indexOf(':'), b = ref.lastIndexOf(':');
  return a < 0 || b <= a ? null : { batchId: ref.slice(0, a), model: ref.slice(a + 1, b), numCtx: Number(ref.slice(b + 1)) };
}

function benchJobs(queue) {
  const jobs = [];
  if (queue?.current?.kind === 'bench') jobs.push({ ...queue.current, now: true });
  for (const j of queue?.pending ?? []) if (j.kind === 'bench') jobs.push(j);
  return jobs.map((j) => ({ ...j, ref: parseRef(j.refId) })).filter((j) => j.ref);
}

// ---------- data ----------
function useBenchData() {
  const [models, setModels] = useState(null);
  const [modelsErr, setModelsErr] = useState(null);
  const [rows, setRows] = useState(null);
  const [rowsErr, setRowsErr] = useState(null);
  const [cfg, setCfg] = useState(null);
  const timer = useRef(null);
  const touched = useRef(new Set());

  const loadModels = useCallback(() => api.get('/api/models').then((m) => { setModels(m); setModelsErr(null); }, (e) => { setModels((old) => old ?? []); setModelsErr(e); }), []);
  const loadRows = useCallback(() => api.get('/api/bench').then((r) => { setRows(r); setRowsErr(null); }, (e) => { setRows((old) => old ?? []); setRowsErr(e); }), []);
  const loadCfg = useCallback(() => api.get('/api/status').then((s) => setCfg(s.config), () => {}), []);
  useEffect(() => { loadModels(); loadRows(); loadCfg(); return () => clearTimeout(timer.current); }, []);

  useEvent('bench', (row) => {
    const r = { created_at: new Date().toISOString(), ...row, fresh: true }; // fresh: arrived live, so its cell flips over
    setRows((old) => (old && !old.some((x) => x.id === r.id) ? [r, ...old] : old));
    touched.current.add(r.model);
    clearTimeout(timer.current);
    // New readings change the model's measured points and every fit check for it; refresh once the burst settles.
    timer.current = setTimeout(() => {
      loadModels();
      for (const m of touched.current) checkFit(m, PREVIEW_CTX).catch(() => {});
      touched.current.clear();
    }, REFRESH_DEBOUNCE_MS);
  });
  useEvent('reconnected', () => { loadModels(); loadRows(); });

  return { models, modelsErr, rows, rowsErr, cfg, loadModels, loadRows };
}

// Every batch in history, live ones first, then newest; batches dealt this session show before their first reading.
function groupBatches(rows, jobs, plans) {
  const map = new Map();
  const get = (id) => map.get(id) ?? map.set(id, { id, at: null, rows: [], live: false }).get(id);
  for (const r of rows ?? []) {
    const b = get(r.batch_id);
    b.rows.push(r);
    if (!b.at || r.created_at < b.at) b.at = r.created_at;
  }
  for (const j of jobs) get(j.ref.batchId).live = true;
  for (const [id, p] of plans) { const b = get(id); b.at = b.at && b.at < p.at ? b.at : p.at; }
  return [...map.values()].sort((a, b) => (b.live - a.live) || String(b.at).localeCompare(String(a.at)));
}

function batchCells(batch, jobs, plan) {
  const cells = new Map();
  const models = [...(plan?.models ?? [])];
  const sizes = new Set(plan?.sizes ?? []);
  const add = (m, s) => { if (!models.includes(m)) models.push(m); sizes.add(s); };
  // A planned cell with no reading and no queue job was stopped before its turn.
  for (const m of plan?.models ?? []) for (const s of plan.sizes) cells.set(cellKey(m, s), { state: 'skipped' });
  for (const r of [...batch.rows].reverse()) { // rows arrive newest first; the newest per cell wins
    add(r.model, r.num_ctx);
    cells.set(cellKey(r.model, r.num_ctx), { state: r.error_code ? 'error' : 'done', row: r });
  }
  for (const j of jobs) {
    if (j.ref.batchId !== batch.id) continue;
    add(j.ref.model, j.ref.numCtx);
    const k = cellKey(j.ref.model, j.ref.numCtx);
    if (!cells.get(k)?.row) cells.set(k, { state: j.now ? (j.phase === 'queued' ? 'fit' : j.phase) : 'queued' });
  }
  return { models: plan?.models ? models : [...models].sort(), sizes: [...sizes].sort((a, b) => a - b), cells };
}

// Latest good reading per model x context across all history; colour slot = order of the model's first good reading.
function chartSeries(rows) {
  const first = new Map();
  const latest = new Map();
  for (const r of [...(rows ?? [])].reverse()) {
    if (r.error_code || r.vram_mib == null) continue; // a model that only ever failed never takes a colour
    if (!first.has(r.model)) first.set(r.model, first.size);
    latest.set(cellKey(r.model, r.num_ctx), r);
  }
  const byModel = new Map();
  for (const r of latest.values()) {
    const spill = r.spill_mib ?? 0;
    const p = { numCtx: r.num_ctx, vramMiB: r.vram_mib, spillMiB: spill, needMiB: r.size_mib ?? r.vram_mib + spill, genTps: r.gen_tps };
    (byModel.get(r.model) ?? byModel.set(r.model, []).get(r.model)).push(p);
  }
  return [...byModel.entries()].map(([model, points]) => ({ model, slot: first.get(model), points })).sort((a, b) => a.slot - b.slot);
}

// ---------- setup ----------
function ModelPick({ m, checked, onToggle }) {
  return html`<li>
    <label class=${`bs-model${checked ? ' is-on' : ''}`}>
      <input type="checkbox" checked=${checked} onChange=${() => onToggle(m.name)} />
      <span class="bs-check" aria-hidden="true"><${Icon} name="check" /></span>
      <span class="bs-model-what">
        <code>${m.name}</code>
        <small>${gb(m.sizeMiB)} GB on disk${m.measured?.length ? ` · measured at ${m.measured.map((p) => ctxK(p.numCtx)).join(', ')}` : ' · not benched yet'}</small>
      </span>
    </label>
  </li>`;
}

function Setup({ cellCap, chat, embed, modelsLoading, modelsErr, onRetryModels, picks, togglePick, setPicks, sizes, toggleSize, choices,
  onStart, starting, startErr, clearStartErr, paused, ollamaDown }) {
  const n = picks.length * sizes.length;
  const over = n > cellCap;
  const reason = ollamaDown ? "Ollama isn't answering, so there's nothing to load."
    : paused ? null
    : !picks.length ? 'Pick at least one model.'
    : !sizes.length ? 'Pick at least one context size.'
    : over ? `That's ${n} cells. A bench holds ${cellCap}; drop a model or a size.` : null;
  return html`<section class="panel bench-setup" aria-labelledby="bench-h">
    <div class="bs-head">
      <h1 id="bench-h">Bench</h1>
      <p class="sub">Load each model at each context size on this card and time it. Real numbers replace the ~ estimates on every card.</p>
    </div>

    <fieldset class="bs-field bs-models" aria-busy=${modelsLoading ? 'true' : 'false'}>
      <legend>Models</legend>
      ${chat.length > 1 ? html`<div class="bs-bulk">
        <button type="button" class="btn btn-quiet btn-sm" onClick=${() => setPicks(chat.map((m) => m.name))}>All</button>
        <button type="button" class="btn btn-quiet btn-sm" disabled=${!picks.length} onClick=${() => setPicks([])}>None</button>
      </div>` : null}
      ${modelsErr ? html`<${ErrorCard} error=${modelsErr} compact onRetry=${onRetryModels} />` : null}
      ${modelsLoading ? html`<ul class="bs-list">${[0, 1, 2, 3].map(() => html`<li class="bs-ghost" aria-hidden="true"></li>`)}</ul>`
        : chat.length ? html`<ul class="bs-list">${chat.map((m) => html`<${ModelPick} key=${m.name} m=${m} checked=${picks.includes(m.name)} onToggle=${togglePick} />`)}</ul>`
        : !modelsErr ? html`<div class="bs-empty">
            <p>No chat models installed, so there's nothing to deal. Pull one, then come back:</p>
            <div class="cmd"><code>ollama pull qwen3:8b</code></div>
          </div>` : null}
      ${embed.length ? html`<p class="note bs-embed"><code>${embed.map((m) => m.name).join(', ')}</code> ${embed.length === 1 ? 'is' : 'are'} embed-only, so there are no tokens to time.</p>` : null}
    </fieldset>

    <fieldset class="bs-field">
      <legend>Context sizes</legend>
      <div class="bs-sizes">
        ${choices.map((c) => html`<label class=${`bs-size${sizes.includes(c) ? ' is-on' : ''}`}>
          <input type="checkbox" checked=${sizes.includes(c)} onChange=${() => toggleSize(c)} />${ctxK(c)}
        </label>`)}
      </div>
    </fieldset>

    <div class="bs-deal">
      <div class="bs-count">
        <span><b class=${over ? 'danger-text' : ''}>${n}</b> ${n === 1 ? 'cell' : 'cells'} <small>${picks.length} ${picks.length === 1 ? 'model' : 'models'} × ${sizes.length} ${sizes.length === 1 ? 'size' : 'sizes'} · ${cellCap} max</small></span>
        <${Meter} value=${Math.min(n, cellCap)} max=${cellCap} tone=${over ? 'danger' : 'teal'} label=${`${n} of ${cellCap} cells`} />
      </div>
      ${paused ? html`<div class="cast-note">
        <p>The GPU is freed for gaming. Resume the queue to bench.</p>
        <${Button} size="sm" icon="resume" onClick=${resumeQueue}>Resume queue</${Button}>
      </div>` : null}
      ${reason ? html`<p class=${`bs-why${over ? ' danger-text' : ''}`} id="bs-why">${reason}</p>` : null}
      <${Button} id=${DEAL_ID} variant="gold" icon="cast" busy=${starting} disabled=${starting || !!reason || paused || !n}
        aria-describedby=${reason ? 'bs-why' : undefined} onClick=${onStart}>
        ${starting ? 'Dealing…' : n && !over ? `Deal ${plural(n, 'cell')}` : 'Deal the bench'}</${Button}>
      ${startErr ? html`<${ErrorCard} error=${startErr} live compact onRetry=${() => { clearStartErr(); onStart(); }}
        onResume=${async () => { if (await resumeQueue()) { clearStartErr(); onStart(); } }} onFree=${freeGpu} />` : null}
    </div>

    <p class="note bs-foot">Each cell warms the model up before it's timed, so speed is fair. Load time is not: it depends on your disk and how much RAM is free, and the first cold load of a model is the slow one.</p>
  </section>`;
}

// ---------- the batch ----------
function BatchPanel({ batch, layout, availableMiB, onStop, stopping, history }) {
  const counts = { done: 0, error: 0, waiting: 0, skipped: 0 };
  for (const c of layout?.cells.values() ?? []) {
    if (c.state === 'done') counts.done++;
    else if (c.state === 'error') counts.error++;
    else if (c.state === 'skipped') counts.skipped++;
    else counts.waiting++;
  }
  const total = layout?.cells.size ?? 0;
  const finished = counts.done + counts.error;
  const live = batch?.live;
  const chip = live ? ['Measuring', 'teal'] : counts.skipped ? ['Stopped', 'quiet'] : counts.error && !counts.done ? ['Failed', 'danger'] : ['Done', 'quiet'];
  return html`<section class="panel bench-batch" aria-labelledby="batch-h">
    <header class="bb-head">
      <div class="bb-title">
        <h2 id="batch-h">${live ? 'On the bench' : 'Results'}</h2>
        <p class="meta">${batch ? `${batch.at ? `Dealt ${when(batch.at)} · ` : ''}${plural(layout.models.length, 'model')} × ${plural(layout.sizes.length, 'size')}` : 'Nothing dealt yet'}</p>
      </div>
      ${batch ? html`<div class="bb-progress">
        <span><b>${finished}</b> of ${total} measured${counts.error ? html` · <span class="danger-text">${counts.error} failed</span>` : ''}${counts.skipped ? ` · ${counts.skipped} stopped` : ''}</span>
        <${Meter} value=${finished} max=${total || 1} label="Cells measured" />
      </div>` : null}
      ${batch ? html`<span class=${`chip-state chip-${chip[1]}`}>${live ? html`<span class="dot is-live" aria-hidden="true"></span>` : null}${chip[0]}</span>` : null}
      ${live ? html`<${Button} variant="stop" icon="stop" busy=${stopping} disabled=${stopping} onClick=${onStop}>${stopping ? 'Stopping…' : 'Stop'}</${Button}>` : null}
    </header>
    <div class="bb-body" aria-busy=${live ? 'true' : 'false'}>
      ${history.loading ? html`<p class="sys-note">Shuffling the history…</p>`
        : history.error ? html`<${ErrorCard} error=${history.error} onRetry=${history.retry} />`
        : batch ? html`<${BenchCells} key=${batch.id} models=${layout.models} sizes=${layout.sizes} cells=${layout.cells} availableMiB=${availableMiB} />`
        : html`<div class="first-cast bb-empty">
            <h2>No readings yet</h2>
            <p>Every card's mana cost is a guess until you bench it. Pick models and sizes on the left, then deal. Each cell loads the model at that context, warms it up and times a short scene.</p>
          </div>`}
    </div>
  </section>`;
}

// ---------- right column ----------
function FitRow({ m }) {
  const entry = useFit(m.name, PREVIEW_CTX);
  const fit = entry?.fit;
  const measured = fit?.source === 'measured';
  return html`<li class="bf-row">
    <div class="bf-what">
      <code>${m.name}</code>
      <small>${m.measured?.length ? `Measured at ${m.measured.map((p) => ctxK(p.numCtx)).join(', ')}` : 'Not measured: estimated from file size'}</small>
    </div>
    ${entry?.error ? html`<span class="bf-cost bf-err" title=${entry.error.message}>—</span>`
      : fit ? html`<span class=${`bf-cost${measured ? '' : ' is-est'}${fit.fits === false ? ' is-over' : ''}`}>
          <b>${measured ? '' : '~'}${gb(fit.needMiB)}</b><small>${fit.fits === false ? `spills ${gb(fit.spillMiB)}` : measured ? 'measured' : 'estimated'}</small></span>`
      : html`<span class="bf-cost is-est"><b>…</b></span>`}
  </li>`;
}

function OnTheCards({ chat }) {
  return html`<section class="panel bench-cards" aria-labelledby="bf-h">
    <div class="panel-head"><h2 id="bf-h">On the cards</h2></div>
    <p class="sub">The mana cost each card shows at ${ctxK(PREVIEW_CTX)} context, in GB. Benched sizes are exact; sizes in between are drawn from the nearest two.</p>
    ${chat.length ? html`<ul class="bf-list">${chat.map((m) => html`<${FitRow} key=${m.name} m=${m} />`)}</ul>`
      : html`<p class="note">Install a chat model and its cost shows up here.</p>`}
    <p class="note bf-key"><b class="bf-sample">6.1</b> measured on this card · <b class="bf-sample is-est">~6.1</b> estimated. Readings that spilled never count as measured.</p>
  </section>`;
}

function History({ batches, focusId, onFocus, capped }) {
  return html`<section class="panel bench-history" aria-labelledby="bh-h">
    <div class="panel-head"><h2 id="bh-h">History</h2>${batches.length ? html`<span class="count">${plural(batches.length, 'batch', 'batches')}</span>` : null}</div>
    ${batches.length ? html`<ul class="bh-list">
      ${batches.map((b) => {
        const models = [...new Set(b.rows.map((r) => r.model))];
        const failed = b.rows.filter((r) => r.error_code).length;
        const spilled = b.rows.filter((r) => r.spill_mib > 0).length;
        const best = Math.max(0, ...b.rows.map((r) => r.gen_tps ?? 0));
        return html`<li>
          <button type="button" class="bh-item" aria-pressed=${b.id === focusId ? 'true' : 'false'} onClick=${() => onFocus(b.id)}>
            <span class="bh-when">${b.at ? when(b.at) : 'Just dealt'}${b.live ? html`<span class="bh-live"><span class="dot is-live" aria-hidden="true"></span>live</span>` : null}</span>
            <span class="bh-what">${models.length ? `${models.slice(0, 2).join(', ')}${models.length > 2 ? ` +${models.length - 2}` : ''}` : 'Waiting for the first cell'}</span>
            <small>${plural(b.rows.length, 'reading')}${best ? ` · best ${best.toFixed(1)} tok/s` : ''}${spilled ? ` · ${spilled} spilled` : ''}${failed ? html` · <span class="danger-text">${failed} failed</span>` : ''}</small>
          </button>
        </li>`;
      })}
    </ul>` : html`<p class="note">Every bench is kept here, so you can line up how a model ran last week against today.</p>`}
    ${capped ? html`<p class="note">Showing the newest ${HISTORY_ROW_LIMIT} readings.</p>` : null}
  </section>`;
}

// ---------- the view ----------
export default function Bench() {
  const gpu = useStore((s) => s.gpu);
  const queue = useStore((s) => s.queue);
  const { models, modelsErr, rows, rowsErr, cfg, loadModels, loadRows } = useBenchData();
  const [picks, setPicksRaw] = useState(() => readJson(PICK_KEY, []));
  const [sizes, setSizesRaw] = useState(() => readJson(SIZES_KEY, FALLBACK_SIZES));
  const [starting, setStarting] = useState(false);
  const [startErr, setStartErr] = useState(null);
  const [stopping, setStopping] = useState(false);
  const [plans, setPlans] = useState(() => new Map());
  const [focusId, setFocusId] = useState(null);

  const chat = useMemo(() => (models ?? []).filter(isChat), [models]);
  const embed = useMemo(() => (models ?? []).filter((m) => !isChat(m)), [models]);
  const choices = cfg?.ctxChoices ?? FALLBACK_CHOICES;
  const cellCap = cfg?.benchMaxCells ?? FALLBACK_CELL_CAP;
  const defaultSizes = cfg?.benchCtxSizes ?? FALLBACK_SIZES;
  const installed = useMemo(() => new Set(chat.map((m) => m.name)), [chat]);
  // A remembered pick that's no longer installed (or no longer offered) drops out silently.
  const livePicks = models ? picks.filter((p) => installed.has(p)) : picks;
  const liveSizes = sizes.filter((s) => choices.includes(s));

  const setPicks = (next) => { setPicksRaw(next); localStorage.setItem(PICK_KEY, JSON.stringify(next)); };
  const setSizes = (next) => { setSizesRaw(next); localStorage.setItem(SIZES_KEY, JSON.stringify(next)); };
  const togglePick = (name) => setPicks(livePicks.includes(name) ? livePicks.filter((p) => p !== name) : [...livePicks, name]);
  const toggleSize = (c) => setSizes(liveSizes.includes(c) ? liveSizes.filter((s) => s !== c) : [...liveSizes, c].sort((a, b) => a - b));

  const jobs = useMemo(() => benchJobs(queue), [queue]);
  const batches = useMemo(() => groupBatches(rows, jobs, plans), [rows, jobs, plans]);
  const focus = batches.find((b) => b.id === focusId) ?? batches[0] ?? null;
  const layout = useMemo(() => (focus ? batchCells(focus, jobs, plans.get(focus.id)) : null), [focus, jobs, plans]);
  const series = useMemo(() => chartSeries(rows), [rows]);

  const budget = gpu?.budget;
  const margin = cfg?.safetyMarginMiB ?? FALLBACK_MARGIN_MIB;
  const cardMiB = budget?.totalMiB ?? CARD_FALLBACK_MIB;
  const usableMiB = budget ? Math.max(0, budget.totalMiB - budget.desktopMiB - margin) : null;

  const start = async () => {
    const ms = livePicks;
    if (!ms.length || !liveSizes.length) return;
    setStarting(true); setStartErr(null);
    try {
      const { batchId, cells } = await api.post('/api/bench', { models: ms, ctxSizes: liveSizes });
      setPlans((p) => new Map(p).set(batchId, { models: ms, sizes: [...liveSizes], at: new Date().toISOString() }));
      setFocusId(batchId);
      toast({ tone: 'ok', title: `Dealt ${plural(cells, 'cell')}`, body: 'They take turns on the GPU queue and flip face up as each one finishes.' });
    } catch (e) {
      setStartErr(e);
    } finally {
      setStarting(false);
    }
  };

  const stop = async () => {
    if (!focus) return;
    setStopping(true);
    try {
      const { stopped } = await api.post(`/api/bench/stop?id=${encodeURIComponent(focus.id)}`);
      toast({ tone: 'ok', title: stopped ? `Stopped ${plural(stopped, 'cell')}` : 'Nothing left to stop', body: 'Finished cells keep their numbers.' });
    } catch (e) {
      toast({ tone: 'danger', title: "Couldn't stop the bench", body: e.message });
    } finally {
      setStopping(false);
    }
  };

  // Empty-chart action: set up a sensible first bench, then hand focus to the deal button.
  const starter = () => {
    if (!chat.length) return;
    setPicks([chat[0].name]);
    setSizes(defaultSizes.filter((s) => choices.includes(s)));
    setTimeout(() => document.getElementById(DEAL_ID)?.focus(), 0);
  };

  const historyState = { loading: rows === null, error: rowsErr && !rows?.length ? rowsErr : null, retry: loadRows };
  const spilled = series.filter((s) => s.points.some((p) => p.spillMiB > 0)).map((s) => s.model);

  return html`<div class="bench-grid">
    <${Setup} cellCap=${cellCap} chat=${chat} embed=${embed} modelsLoading=${models === null} modelsErr=${modelsErr} onRetryModels=${loadModels}
      picks=${livePicks} togglePick=${togglePick} setPicks=${setPicks} sizes=${liveSizes} toggleSize=${toggleSize} choices=${choices}
      onStart=${start} starting=${starting} startErr=${startErr} clearStartErr=${() => setStartErr(null)}
      paused=${queue?.paused} ollamaDown=${gpu?.ollamaOk === false} />

    <section class="panel bench-chart" aria-labelledby="chart-h">
      <div class="bch-head">
        <div class="bch-title">
          <h2 id="chart-h">Memory vs context</h2>
          <p class="sub">GB each model needs as its context grows: the latest reading per size, from every batch. Past the usable line, the rest spills to system RAM.</p>
        </div>
        ${series.length ? html`<${ChartLegend} series=${series} />` : null}
      </div>
      ${series.length ? html`<${BenchChart} series=${series} cardMiB=${cardMiB} usableMiB=${usableMiB} />`
        : html`<div class="bch-empty">
            <svg class="bch-ghost" viewBox="0 0 200 80" aria-hidden="true" focusable="false">
              <path d="M10 70 H190" /><path class="bch-ghost-lim" d="M10 16 H190" />
              <path class="bch-ghost-line" d="M20 58 L70 54 L120 46 L180 30" />
            </svg>
            <div>
              <h3>${rows === null ? 'Reading the history…' : 'Nothing measured yet'}</h3>
              ${rows !== null ? html`<p class="note">Bench one model at four sizes to draw its curve against the 12 GB limit. A minute or two, most of it loading.</p>` : null}
              ${rows !== null && chat.length ? html`<${Button} size="sm" icon="plus" onClick=${starter}>Set up ${chat[0].name} at ${defaultSizes.length} sizes</${Button}>` : null}
            </div>
          </div>`}
      ${spilled.length ? html`<p class="note bch-foot"><code class="danger-text">${spilled.join(', ')}</code> spilled past the card. Spilled readings stay out of the fit checks, so ${spilled.length === 1 ? 'its cards keep' : 'their cards keep'} the ~ estimate.</p>` : null}
    </section>

    <${BatchPanel} batch=${focus} layout=${layout} availableMiB=${usableMiB} onStop=${stop} stopping=${stopping} history=${historyState} />

    <div class="bench-side">
      <${OnTheCards} chat=${chat} />
      <${History} batches=${batches} focusId=${focus?.id} onFocus=${setFocusId} capped=${(rows?.length ?? 0) >= HISTORY_ROW_LIMIT} />
    </div>
  </div>`;
}
