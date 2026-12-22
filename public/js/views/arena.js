// Arena: two cards, one task, run back to back on the one GPU, then you vote. Setup, live match, standings, history.
import { html, useState, useEffect, useRef, useCallback, useMemo } from '../../vendor/preact-htm.js';
import { api } from '../api.js';
import { useStore, useEvent, useFit, checkFit } from '../store.js';
import { resumeQueue } from '../actions.js';
import { play } from '../sound.js';
import { navigate } from '../router.js';
import { Icon } from '../ui/icons.js';
import { Button } from '../ui/button.js';
import { AgentArt } from '../ui/art.js';
import { Card, ctxK } from '../ui/card.js';
import { CostPips, gb } from '../ui/mana.js';
import { ErrorCard } from '../ui/error-card.js';
import { Match, SETUP_KEY } from '../ui/arena-match.js';
import { Standings, History, matchResult, when, clip } from '../ui/arena-board.js';

const REFRESH_DEBOUNCE_MS = 400;
const FALLBACK_CTX = [2048, 4096, 8192, 16384, 32768, 65536]; // used only if /api/status doesn't answer
const COST_PIPS = 12;
const TASKS = [
  'Pitch a new Olympic sport that only works on a Zamboni. Three sentences, no more.',
  'Explain VRAM to a golden retriever.',
  'Write the opening line of a mystery novel set inside a graphics card.',
  'Settle it: is a hot dog a sandwich? Give a verdict and one killer argument.',
  'Invent a board game about running out of RAM. Name it and give the one rule that matters.',
];
const SIDE_KEYS = ['a', 'b'];
const RECORD_TASK_CHARS = 70;
const blankSide = () => ({ agentId: '', model: '', numCtx: 0 });

function readSetup() {
  try {
    const s = JSON.parse(localStorage.getItem(SETUP_KEY) ?? 'null');
    if (s && typeof s === 'object') return { task: String(s.task ?? ''), a: { ...blankSide(), ...s.a }, b: { ...blankSide(), ...s.b } };
  } catch { /* a bad saved setup just means a fresh one */ }
  return { task: '', a: blankSide(), b: blankSide() };
}

// GET /api/arena, refreshed (debounced) whenever a match or run changes.
function useBoard() {
  const [st, setSt] = useState({ data: null, error: null });
  const timer = useRef(null);
  const load = useCallback(() => api.get('/api/arena').then((data) => setSt({ data, error: null }), (error) => setSt((s) => ({ ...s, error }))), []);
  const soon = () => { clearTimeout(timer.current); timer.current = setTimeout(load, REFRESH_DEBOUNCE_MS); };
  useEffect(() => { load(); return () => clearTimeout(timer.current); }, []);
  useEvent('arena', soon);
  useEvent('runs', soon);
  useEvent('reconnected', load);
  return { ...st, reload: load };
}

function useLists() {
  const [agents, setAgents] = useState(null);
  const [agentsErr, setAgentsErr] = useState(null);
  const [models, setModels] = useState(null);
  const [ctxChoices, setCtx] = useState(FALLBACK_CTX);
  const loadAgents = useCallback(() => api.get('/api/agents').then((a) => { setAgents(a); setAgentsErr(null); }, (e) => { setAgents((x) => x ?? []); setAgentsErr(e); }), []);
  const loadModels = useCallback(() => api.get('/api/models').then((m) => setModels(m.filter((x) => !x.embedOnly)), () => setModels([])), []);
  useEffect(() => {
    loadAgents(); loadModels();
    api.get('/api/status').then((s) => { if (s.config?.ctxChoices?.length) setCtx(s.config.ctxChoices); }, () => {});
  }, []);
  useEvent('reconnected', () => { loadAgents(); loadModels(); });
  return { agents, agentsErr, models, ctxChoices, loadAgents };
}

// ---- setup ----
function FitLine({ entry, model }) {
  if (!entry) {
    return html`<div class="seat-fit"><span class="cost-pips cost-pips-empty" aria-hidden="true">${Array.from({ length: COST_PIPS }, () => html`<i class="cpip"></i>`)}</span>
      <span class="fit-text">Checking the cost…</span></div>`;
  }
  if (entry.error) {
    return entry.error.code === 'MODEL_MISSING' ? html`<${ErrorCard} error=${entry.error} compact />`
      : html`<p class="fit-text danger-text">Couldn't price <code>${model}</code>: ${entry.error.message}</p>`;
  }
  const f = entry.fit;
  const est = f.source !== 'measured';
  const over = f.fits === false;
  return html`<div class=${`seat-fit${over ? ' is-unaffordable' : ''}`}>
    <${CostPips} needMiB=${f.needMiB} availableMiB=${f.availableMiB} />
    <b class=${`cost-num ${est ? 'is-est' : ''}`}>${est ? '~' : ''}${gb(f.needMiB)}</b>
    <span class=${`fit-text${over ? ' danger-text' : ''}`}>${f.fits == null ? 'GB · no VRAM reading, so no fit check'
      : over ? `GB · ${gb(f.spillMiB)} GB would spill to CPU` : `GB · fits with ${gb(f.availableMiB - f.needMiB)} GB to spare`}${est ? ' · estimated' : ' · measured'}</span>
  </div>`;
}

// The card's arena record: its standing and its last bout, so picking a contender means something.
function boutFor(m, agentId) {
  const mine = m.a_agent_id === agentId ? 'a' : 'b';
  const foe = mine === 'a' ? (m.b_name ?? 'a retired agent') : (m.a_name ?? 'a retired agent');
  const res = matchResult(m);
  if (m.a_agent_id === m.b_agent_id) return { verb: 'Mirror match', foe: null, tone: 'quiet' };
  if (res.side) return res.side === mine ? { verb: 'Beat', foe, tone: 'gold' } : { verb: 'Lost to', foe, tone: 'quiet' };
  if (m.winner === 'tie') return { verb: 'Tied with', foe, tone: 'quiet' };
  return { verb: `${res.label} vs`, foe, tone: res.tone };
}

function SeatRecord({ agent, board }) {
  const rows = board.data?.standings?.agents ?? [];
  const at = rows.findIndex((r) => r.key === agent.id);
  const row = rows[at];
  const last = board.data?.matches?.find((m) => m.a_agent_id === agent.id || m.b_agent_id === agent.id);
  const bout = last && boutFor(last, agent.id);
  if (!board.data) return board.error ? null : html`<p class="fit-text seat-record">Reading its record…</p>`;
  return html`<div class="seat-record">
    <h3 class="seat-record-h">Arena record</h3>
    ${row ? html`<p class="record-line">
        <span class="record-rank">#${at + 1}<small> of ${rows.length}</small></span>
        <span class="record-wtl"><span><b>${row.w}</b> won</span><span><b>${row.t}</b> tied</span><span><b>${row.l}</b> lost</span></span>
        <span class="record-pts"><b>${row.pts}</b> pts</span>
      </p>`
      : html`<p class="fit-text">No judged matches yet. This would be its first time on the board.</p>`}
    ${last ? html`<a class="record-bout" href=${`/arena?match=${encodeURIComponent(last.id)}`}>
        <span class="record-bout-what"><span class=${`record-verb record-${bout.tone}`}>${bout.verb}</span>${bout.foe ? html` <b>${bout.foe}</b>` : null}</span>
        <small>${clip(last.task, RECORD_TASK_CHARS)}</small>
        <small>${when(last.created_at)} · last bout</small>
      </a>` : null}
  </div>`;
}

function SeatSetup({ side, spec, onChange, agents, models, ctxChoices, board }) {
  const agent = agents.find((a) => a.id === spec.agentId) ?? null;
  const model = spec.model || agent?.model;
  const numCtx = spec.numCtx || agent?.num_ctx;
  const entry = useFit(model, numCtx);
  const letter = side.toUpperCase();
  const id = (k) => `${side}-${k}`;
  const modelNames = models?.map((m) => m.name) ?? [];
  const set = (patch) => onChange({ ...spec, ...patch });
  return html`<section class=${`seat seat-setup seat-${side}`} aria-labelledby=${id('h')}>
    <header class="seat-head">
      <span class="seat-letter" aria-hidden="true">${letter}</span>
      <${AgentArt} seed=${agent?.avatar_seed ?? side} class="avatar" />
      <div class="run-title">
        <h2 id=${id('h')}><span class="sr-only">Side ${letter}: </span>${agent?.name ?? 'Pick a card'}</h2>
        <p class="meta">${agent ? html`<code>${model}</code> · ${ctxK(numCtx)} ctx` : '—'}</p>
      </div>
    </header>
    <div class="seat-body">
      ${agent ? html`<div class="seat-card" inert aria-hidden="true"><ul><${Card} agent=${{ ...agent, model, num_ctx: numCtx }} fitEntry=${entry} selected=${false} /></ul></div>` : null}
      <div class="seat-controls">
      <div class="fields">
        <label class="field field-wide" for=${id('agent')}><span>Agent</span>
          <select id=${id('agent')} value=${spec.agentId} onChange=${(e) => onChange({ agentId: e.currentTarget.value, model: '', numCtx: 0 })}>
            ${agents.map((a) => html`<option value=${a.id}>${a.name}</option>`)}
          </select>
        </label>
        <label class="field" for=${id('model')}><span>Model</span>
          <select id=${id('model')} value=${spec.model} disabled=${!agent} onChange=${(e) => set({ model: e.currentTarget.value })}>
            <option value="">Agent's own · ${agent?.model ?? '—'}</option>
            ${modelNames.filter((n) => n !== agent?.model).map((n) => html`<option value=${n}>${n}</option>`)}
          </select>
        </label>
        <label class="field" for=${id('ctx')}><span>Context</span>
          <select id=${id('ctx')} value=${String(spec.numCtx || 0)} disabled=${!agent} onChange=${(e) => set({ numCtx: Number(e.currentTarget.value) })}>
            <option value="0">Agent's own · ${agent ? ctxK(agent.num_ctx) : '—'}</option>
            ${ctxChoices.filter((c) => c !== agent?.num_ctx).map((c) => html`<option value=${String(c)}>${ctxK(c)}</option>`)}
          </select>
        </label>
      </div>
      ${models && !models.length ? html`<p class="fit-text">Couldn't list installed models, so only the agent's own model is offered.</p>` : null}
      ${agent ? html`<${FitLine} entry=${entry} model=${model} />` : null}
      ${agent ? html`<${SeatRecord} agent=${agent} board=${board} />` : null}
      </div>
    </div>
  </section>`;
}

function LiveNotice({ matches }) {
  const open = matches?.find((m) => (m.status === 'running' || m.status === 'voting') && matchResult(m).label !== 'No contest');
  if (!open) return null;
  const voting = open.status === 'voting';
  return html`<div class="cast-note live-notice">
    <span class=${`dot ${voting ? 'is-loaded' : 'is-live'}`} aria-hidden="true"></span>
    <p>${voting ? 'Waiting for your vote: ' : 'Match in play: '}<b>${open.a_name ?? 'A'}</b> vs <b>${open.b_name ?? 'B'}</b></p>
    <${Button} size="sm" href=${`/arena?match=${encodeURIComponent(open.id)}`}>${voting ? 'Judge it' : 'Watch it'}</${Button}>
  </div>`;
}

function Setup({ lists, board, paused }) {
  const { agents, agentsErr, models, ctxChoices, loadAgents } = lists;
  const [setup, setSetup] = useState(readSetup);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [overcast, setOvercast] = useState(null);
  const taskRef = useRef(null);

  // Fill empty or stale seats: A gets the first card, B the second (or the same card, to pit two models).
  useEffect(() => {
    if (!agents?.length) return;
    setSetup((s) => {
      const ok = (id) => agents.some((a) => a.id === id);
      const a = ok(s.a.agentId) ? s.a : { ...blankSide(), agentId: agents[0].id };
      const b = ok(s.b.agentId) ? s.b : { ...blankSide(), agentId: (agents.find((x) => x.id !== a.agentId) ?? agents[0]).id };
      return a === s.a && b === s.b ? s : { ...s, a, b };
    });
  }, [agents]);
  useEffect(() => { localStorage.setItem(SETUP_KEY, JSON.stringify(setup)); }, [setup]);

  const byId = useMemo(() => new Map((agents ?? []).map((a) => [a.id, a])), [agents]);
  const resolve = (s) => { const ag = byId.get(s.agentId); return ag && { agent: ag, model: s.model || ag.model, numCtx: s.numCtx || ag.num_ctx }; };
  const A = resolve(setup.a), B = resolve(setup.b);
  const mirror = A && B && A.agent.id === B.agent.id && A.model === B.model && A.numCtx === B.numCtx;
  const swaps = A && B && (A.model !== B.model || A.numCtx !== B.numCtx);

  const start = async (allowSpill) => {
    const task = setup.task.trim();
    if (!A || !B) return;
    if (!task) {
      setError({ code: 'INVALID', message: `Give both sides a task first. Try: ${TASKS[0]}` });
      taskRef.current?.focus();
      return;
    }
    setBusy(true); setError(null);
    try {
      if (!allowSpill) {
        const fits = await Promise.all([A, B].map((x) => checkFit(x.model, x.numCtx)));
        const over = fits.map((f, i) => (f.fits === false ? { side: SIDE_KEYS[i].toUpperCase(), fit: f, name: [A, B][i].agent.name } : null)).filter(Boolean);
        if (over.length) { setOvercast(over); return; }
      }
      const out = (s) => ({ agentId: s.agentId, ...(s.model ? { model: s.model } : {}), ...(s.numCtx ? { numCtx: s.numCtx } : {}) });
      const r = await api.post('/api/arena', { task, a: out(setup.a), b: out(setup.b), allowSpill });
      play('cast');
      setOvercast(null);
      navigate(`/arena?match=${encodeURIComponent(r.id)}`);
    } catch (e) {
      setOvercast(null);
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  const onKey = (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); start(false); } };
  const deal = () => {
    const pool = TASKS.filter((t) => t !== setup.task);
    setSetup((s) => ({ ...s, task: pool[Math.floor(Math.random() * pool.length)] }));
    setError(null);
    taskRef.current?.focus();
  };

  if (!agents) return html`<div class="arena-msg"><h1 id="arena-h">Arena</h1><p class="sys-note" aria-busy="true">Shuffling the deck…</p></div>`;
  if (!agents.length) {
    return html`<div class="arena-msg">
      <h1 id="arena-h">Arena</h1>
      <div class="hand-empty">
        <h3>No cards to pit against each other</h3>
        <p class="note">${agentsErr ? agentsErr.message : 'A match needs at least one agent. One agent can fight itself on two different models.'}</p>
        <div class="row">
          <${Button} size="sm" icon="plus" href="/agents">Make an agent</${Button}>
          ${agentsErr ? html`<${Button} size="sm" icon="retry" onClick=${loadAgents}>Try again</${Button}>` : null}
        </div>
      </div>
    </div>`;
  }

  return html`<form class="setup" onSubmit=${(e) => { e.preventDefault(); start(false); }} aria-labelledby="arena-h">
    <header class="match-head">
      <div class="match-title">
        <h1 id="arena-h">New match</h1>
        <p class="meta">Two cards, one task. A plays first, then B gets the GPU. You judge.</p>
      </div>
    </header>
    <div class="setup-task">
      <label class="cast-label" for="arena-task">The task <b>Both sides get this</b></label>
      <textarea id="arena-task" ref=${taskRef} rows="2" value=${setup.task} placeholder=${`e.g. ${TASKS[0]}`}
        aria-describedby="arena-hint" onKeyDown=${onKey}
        onInput=${(e) => { const v = e.currentTarget.value; setSetup((s) => ({ ...s, task: v })); if (error) setError(null); }}></textarea>
      <div class="cast-go">
        <${Button} variant="gold" icon="cast" type="submit" busy=${busy} disabled=${busy || !A || !B}>${busy ? 'Dealing…' : 'Start match'}</${Button}>
        <span id="arena-hint" class="hint"><kbd>Ctrl</kbd> + <kbd>Enter</kbd></span>
      </div>
      <button type="button" class="btn btn-quiet btn-sm deal" onClick=${deal}><${Icon} name="spark" />Deal me a task</button>
    </div>
    <div class="match-note">
      ${paused && !error ? html`<div class="cast-note">
        <p>The GPU is freed for gaming, so a match can't start until you resume the queue.</p>
        <${Button} size="sm" icon="resume" onClick=${resumeQueue}>Resume queue</${Button}>
      </div>` : null}
      <${LiveNotice} matches=${board.data?.matches} />
      ${overcast ? html`<div class="overcast" role="alert">
        <span class="err-icon"><${Icon} name="alert" /></span>
        <div>
          <h3>Overcast: ${overcast.map((o) => `${o.side} · ${o.name}`).join(' and ')} ${overcast.length > 1 ? 'cost' : 'costs'} more mana than the pool holds</h3>
          ${overcast.map((o) => html`<p><code>${o.fit.model}</code> at ${ctxK(o.fit.numCtx)} needs about <b>${gb(o.fit.needMiB)} GB</b> with ${gb(o.fit.availableMiB)} GB free.
            <b class="danger-text">${gb(o.fit.spillMiB)} GB would spill</b> to system RAM and crawl, which also skews the speed comparison.</p>`)}
          <div class="row">
            <${Button} size="sm" variant="danger" onClick=${() => start(true)}>Start anyway</${Button}>
            <${Button} size="sm" onClick=${() => setOvercast(null)}>Change the cards</${Button}>
          </div>
        </div>
      </div>` : null}
      ${error ? html`<${ErrorCard} error=${error} live compact onRetry=${() => start(false)} onCastAnyway=${() => start(true)}
        onResume=${async () => { if (await resumeQueue()) { setError(null); start(false); } }} />` : null}
    </div>
    <div class="seats">
      <${SeatSetup} side="a" spec=${setup.a} onChange=${(a) => setSetup((s) => ({ ...s, a }))} agents=${agents} models=${models} ctxChoices=${ctxChoices} board=${board} />
      <span class="vs" aria-hidden="true"><b>vs</b></span>
      <${SeatSetup} side="b" spec=${setup.b} onChange=${(b) => setSetup((s) => ({ ...s, b }))} agents=${agents} models=${models} ctxChoices=${ctxChoices} board=${board} />
    </div>
    <div class="judge judge-wait setup-foot">
      <p>${mirror ? html`<b class="sys-warn">Mirror match.</b> Same card, model and context on both sides; only sampling luck differs. Change one side's model to make it a real test.`
        : swaps ? html`<b>Each side only has to fit on its own.</b> They run one after the other, so the GPU swaps models between turns and B starts cold.`
        : html`<b>Each side only has to fit on its own.</b> Same model on both sides, so B starts warm and the speeds compare fairly.`}</p>
    </div>
  </form>`;
}

export default function Arena({ query }) {
  const matchId = query.get('match');
  const queue = useStore((s) => s.queue);
  const lists = useLists();
  const board = useBoard();
  const agentsById = useMemo(() => new Map((lists.agents ?? []).map((a) => [a.id, a])), [lists.agents]);

  return html`<div class="arena-grid">
    <section class="panel arena-main" aria-labelledby="arena-h">
      ${matchId ? html`<${Match} key=${matchId} id=${matchId} agentsById=${agentsById} />`
        : html`<${Setup} lists=${lists} board=${board} paused=${!!queue?.paused} />`}
    </section>
    <div class="arena-side">
      <${Standings} standings=${board.data?.standings} agentsById=${agentsById} error=${board.error} onRetry=${board.reload} />
      <${History} matches=${board.data?.matches} currentId=${matchId} error=${board.error} />
    </div>
  </div>`;
}
