// The table: live run panel with the cast bar, the mana pool and queue on the right, the hand of agent cards below.
import { html, useState, useEffect, useRef, useCallback, useMemo } from '../../vendor/preact-htm.js';
import { api } from '../api.js';
import { useStore, useEvent, useFit, checkFit, dismissAlert } from '../store.js';
import { freeGpu, resumeQueue } from '../actions.js';
import { play } from '../sound.js';
import { Icon } from '../ui/icons.js';
import { Button } from '../ui/button.js';
import { AgentArt } from '../ui/art.js';
import { Card, ctxK, toolsOf } from '../ui/card.js';
import { ManaPool, Meter, gb } from '../ui/mana.js';
import { ErrorCard } from '../ui/error-card.js';
import { PlanPickers, TokenEstimate, useModels, useStatusConfig, costText } from '../ui/cast-plan.js';
import { RunStream, digest, useStickToBottom } from '../ui/run-stream.js';
import { MemoryPanel } from '../ui/memory.js';

const SELECTED_KEY = 'spuddeck:selected-agent';
const ACTIVE = new Set(['queued', 'fit', 'loading', 'swapping', 'running']);
const HOLD_FOCUS = new Set(['queued', 'running']); // while the shown run is in one of these, a newly queued run doesn't steal the panel
const fmt = new Intl.NumberFormat();
const clock = (iso) => (iso ? new Date(iso.endsWith('Z') || iso.includes('+') ? iso : `${iso}Z`).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '');

// First-cast ideas, matched to the shipped lineup; anything else gets one based on its tools.
const SUGGEST = {
  'Grumble the Critic': 'Review this haiku and score it out of 10: "Ice wears a new skin / the Zamboni hums its hymn / we fall anyway"',
  'Pixel Bard': 'Write a four-line poem about running out of VRAM and save it to poems/vram.md.',
  'Captain Hindsight': 'I put pineapple on a pizza for a first date. What should I have done?',
  'Dungeon Clerk': 'Start a one-room dungeon. I kick open the creaky door and roll for luck.',
  'Socrates.exe': 'Is a hot dog a sandwich?',
};
const suggestFor = (a) => SUGGEST[a?.name] ?? (toolsOf(a ?? {}).includes('roll_dice') ? 'Roll 3d6 and tell me my fortune.'
  : toolsOf(a ?? {}).includes('write_file') ? 'Write a tiny limerick about GPUs and save it to poems/limerick.md.' : 'Tell me something surprising about ice rinks.');

// ---- the most recent run, fetched once and then kept live from SSE (deduped by seq) ----
function useLiveRun() {
  const [st, setSt] = useState({ run: null, events: [], loading: true, error: null });
  const cur = useRef({ id: null, ready: false, seqs: new Set(), buf: [] });
  const seen = useRef(new Set());
  const status = useRef(null);

  const load = useCallback(async (id) => {
    if (cur.current.id && cur.current.id !== id) seen.current.add(cur.current.id);
    if (cur.current.id !== id) cur.current = { id, ready: false, seqs: new Set(), buf: [] };
    setSt((s) => ({ ...s, loading: true }));
    try {
      const { run, events, history } = await api.get(`/api/run?id=${encodeURIComponent(id)}`);
      const c = cur.current;
      if (c.id !== id) return;
      const buf = c.buf;
      c.ready = true;
      status.current = run.status;
      c.buf = [];
      // Merge, never replace: a second load of the same run must not drop live events that landed meanwhile.
      setSt((s) => {
        const bySeq = new Map();
        for (const e of [...(s.run?.id === id ? s.events : []), ...events, ...buf]) bySeq.set(e.seq, e);
        const all = [...bySeq.values()].sort((x, y) => x.seq - y.seq);
        for (const e of all) c.seqs.add(e.seq);
        return { run, events: all, history, loading: false, error: null };
      });
    } catch (error) {
      if (cur.current.id === id) setSt((s) => ({ ...s, loading: false, error }));
    }
  }, []);

  const loadLatest = useCallback(async () => {
    try {
      const [latest] = await api.get('/api/runs?limit=1');
      if (latest) load(latest.id);
      else setSt({ run: null, events: [], loading: false, error: null });
    } catch (error) {
      setSt({ run: null, events: [], loading: false, error });
    }
  }, [load]);

  useEffect(() => { loadLatest(); }, []);

  useEvent('run', (ev) => {
    const e = { seq: ev.seq, t: ev.t, type: ev.type, data: ev.data };
    if (ev.runId !== cur.current.id) {
      if (seen.current.has(ev.runId)) return; // a straggler from a run we already moved past
      if (HOLD_FOCUS.has(status.current)) return;
      load(ev.runId);
      cur.current.buf.push(e);
      return;
    }
    const c = cur.current;
    if (!c.ready) { c.buf.push(e); return; }
    if (e.seq != null && c.seqs.has(e.seq)) return;
    c.seqs.add(e.seq);
    setSt((s) => ({ ...s, events: [...s.events, e] }));
  });

  useEvent('runs', (ev) => {
    if (ev.runId === cur.current.id) status.current = ev.status;
    if (ev.runId === cur.current.id) setSt((s) => (s.run ? { ...s, run: { ...s.run, status: ev.status } } : s));
    else if (ev.status === 'queued' && !seen.current.has(ev.runId) && !HOLD_FOCUS.has(status.current)) load(ev.runId);
  });

  useEvent('reconnected', () => (cur.current.id ? load(cur.current.id) : loadLatest()));

  return { ...st, load };
}

function runStatus(run, dg, queue) {
  if (!run) return 'idle';
  if (dg.done) return 'done';
  if (dg.error) return dg.error.code === 'STOPPED' ? 'stopped' : 'failed';
  if (['done', 'failed', 'stopped', 'interrupted'].includes(run.status)) return run.status;
  const cur = queue?.current;
  if (cur && cur.refId === run.id) return cur.phase === 'queued' ? 'fit' : cur.phase;
  if (queue?.pending?.some((j) => j.refId === run.id)) return 'queued';
  return dg.load ? 'running' : run.status;
}

const CHIP = {
  idle: ['Ready', 'quiet'], queued: ['On deck', 'gold'], fit: ['Checking fit', 'teal'], loading: ['Loading model', 'teal'],
  swapping: ['Swapping models', 'teal'], running: ['Writing', 'teal'], done: ['Done', 'quiet'], failed: ['Failed', 'danger'],
  stopped: ['Stopped', 'quiet'], interrupted: ['Interrupted', 'danger'],
};

function StateChip({ status, dg }) {
  let [label, tone] = CHIP[status] ?? [status, 'quiet'];
  if (status === 'running') {
    const lastB = dg.blocks[dg.blocks.length - 1];
    if (lastB?.kind === 'think') label = 'Thinking';
    else if (lastB?.kind === 'tool' && !lastB.result) label = 'Calling a tool';
  }
  const pulsing = ACTIVE.has(status);
  return html`<span class=${`chip-state chip-${tone}`}>${pulsing ? html`<span class="dot is-live" aria-hidden="true"></span>` : null}${label}</span>`;
}

function Fact({ k, children }) {
  return html`<div class="fact"><dt>${k}</dt><dd>${children}</dd></div>`;
}

function Facts({ run, agent, dg, status, plan }) {
  const numCtx = run?.num_ctx ?? agent?.num_ctx;
  const s = dg.stats;
  const live = s?.live;
  // Context only gets an exact count at the end of each model round; in between, add the live tokens.
  const ctxUsed = dg.final ? dg.final.ctxUsed + (live ? Math.max(0, s.tokensOut - dg.final.tokensOut) : 0) : live ? s.tokensOut : null;
  const elapsed = dg.blocks.length ? (dg.lastT ?? 0) / 1000 : null;
  const tools = toolsOf(agent ?? {});
  const spill = dg.load?.spillMiB;
  return html`<aside class="facts" aria-label="Run facts">
    <dl>
      ${plan ? html`<${Fact} k="Next cast">
        <span class="v v-plan"><code>${plan.model}</code></span>
        <span class="fact-sub">${ctxK(plan.num_ctx)} ctx${plan.fit ? ` · ${costText(plan.fit)} of memory${plan.fit.fits === false ? `, ${gb(plan.fit.spillMiB)} GB spills` : ''}` : ''}</span>
      </${Fact}>` : null}
      <${Fact} k="Chat memory used">
        <span class="v">${ctxUsed != null ? `${live && !dg.done ? '~' : ''}${fmt.format(ctxUsed)}` : '—'} <small>/ ${numCtx ? fmt.format(numCtx) : '—'}</small></span>
        <${Meter} value=${ctxUsed ?? 0} max=${numCtx ?? 1} label="Context used" tone=${ctxUsed && numCtx && ctxUsed / numCtx > 0.9 ? 'danger' : 'teal'} />
      </${Fact}>
      <${Fact} k="Speed">
        <span class="v">${s?.tps ? s.tps.toFixed(1) : '—'} <small>tokens a second${live && status === 'running' ? ' · live' : ''}</small></span>
      </${Fact}>
      <${Fact} k="Reply length">
        <span class="v">${s?.tokensOut != null ? fmt.format(s.tokensOut) : '—'} <small>tokens${elapsed ? ` · ${elapsed.toFixed(1)} s` : ''}</small></span>
      </${Fact}>
      <div class="fact-pair">
      <${Fact} k="Start">
        <span class="v">${dg.load ? (dg.load.warm ? 'Ready' : `${(dg.load.loadMs / 1000).toFixed(1)} s`) : '—'} <small>${dg.load ? (dg.load.warm ? 'already loaded' : 'to load') : ''}</small></span>
        ${dg.load?.unloaded?.length ? html`<span class="fact-sub">Swapped out <code>${dg.load.unloaded.join(', ')}</code></span>` : null}
      </${Fact}>
      <${Fact} k="Overflow">
        ${spill == null ? html`<span class="v">—</span>` : spill > 0
          ? html`<span class="v v-danger">${gb(spill)} GB <small>on the processor · slow</small></span>`
          : html`<span class="v v-ok">None</span>`}
      </${Fact}>
      </div>
      <${Fact} k="Tools">
        <ul class="chips">
          ${tools.length ? tools.map((t) => html`<li class="chip"><code>${t}</code></li>`) : html`<li class="chip chip-none">no tools</li>`}
          <li class="chip chip-off"><${Icon} name="lock" /><code>no programs</code></li>
          <li class="chip chip-off"><${Icon} name="lock" /><code>no internet</code></li>
        </ul>
      </${Fact}>
    </dl>
  </aside>`;
}

// ---- cast bar: prompt + fit check + overcast confirmation ----
function CastBar({ agent, fitEntry, paused, onCast, castState, planner, replying, onNewChat }) {
  const { text, setText, busy, error, overcast, setOvercast, clearError } = castState;
  const ref = useRef(null);
  const missing = fitEntry?.error?.code === 'MODEL_MISSING' ? fitEntry.error : null;
  const submit = (e) => { e.preventDefault(); onCast(false); };
  const onKey = (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); onCast(false); } };
  const suggestion = suggestFor(agent);
  const verb = replying ? 'Reply' : 'Cast';
  return html`<form class="cast" onSubmit=${submit} aria-label=${replying ? 'Reply in this chat' : 'Cast the selected card'}>
    <div class="cast-head">
      <label class="cast-label" for="prompt">${replying ? 'Reply to' : 'Cast'} <b>${agent?.name ?? 'a card'}</b></label>
      ${replying ? html`<${Button} size="sm" icon="plus" onClick=${onNewChat}>New chat</${Button}>` : null}
    </div>
    ${planner.error ? html`<${ErrorCard} error=${planner.error} compact />` : null}
    <div class="cast-row">
      <div class="cast-input">
        <textarea id="prompt" ref=${ref} rows="2" value=${text} placeholder=${replying ? 'Say something back…' : `e.g. ${suggestion}`} disabled=${!agent}
          aria-keyshortcuts="/" aria-describedby="cast-hint"
          onInput=${(e) => { setText(e.currentTarget.value); if (error) clearError(); }} onKeyDown=${onKey}></textarea>
      </div>
      <div class="cast-go">
        <${Button} type="submit" variant="gold" icon="cast" busy=${busy} disabled=${busy || !agent}>${busy ? 'Sending…' : verb}</${Button}>
        <span id="cast-hint" class="hint"><kbd>Ctrl</kbd> + <kbd>Enter</kbd></span>
      </div>
    </div>
    ${agent ? html`<details class="options">
      <summary><${Icon} name="chevron" class="chev" />Model and memory options</summary>
      <${PlanPickers} agent=${agent} models=${planner.models} cfg=${planner.cfg} locked=${planner.locked} onPlan=${planner.onPlan} />
      <${TokenEstimate} agent=${agent} text=${text} model=${planner.model} cfg=${planner.cfg} />
    </details>` : null}
    ${paused && !error ? html`<div class="cast-note">
      <p>Your memory is freed for other things, so casts wait until you resume.</p>
      <${Button} size="sm" icon="resume" onClick=${resumeQueue}>Resume queue</${Button}>
    </div>` : null}
    ${missing && !error ? html`<${ErrorCard} error=${missing} compact />` : null}
    ${overcast ? html`<div class="overcast" role="alert">
      <span class="err-icon"><${Icon} name="alert" /></span>
      <div>
        <h3>Overcast: ${overcast.agent.name} costs more mana than the pool holds</h3>
        <p><code>${overcast.fit.model}</code> at ${ctxK(overcast.fit.numCtx)} needs about <b>${gb(overcast.fit.needMiB)} GB</b>, and ${gb(overcast.fit.availableMiB)} GB is free after the desktop's share.
          <b class="danger-text">${gb(overcast.fit.spillMiB)} GB would spill</b> to system RAM and crawl.</p>
        <div class="row">
          <${Button} size="sm" variant="danger" onClick=${() => onCast(true)}>Cast anyway</${Button}>
          <${Button} size="sm" onClick=${() => setOvercast(null)}>Keep it in hand</${Button}>
        </div>
      </div>
    </div>` : null}
    ${error ? html`<${ErrorCard} error=${error} live compact onResume=${async () => { if (await resumeQueue()) { clearError(); onCast(false); } }}
      onRetry=${() => onCast(false)} onFree=${freeGpu} onCastAnyway=${() => onCast(true)} />` : null}
  </form>`;
}

// ---- right column ----
function OnDeck({ queue }) {
  const items = [...(queue?.current ? [{ ...queue.current, now: true }] : []), ...(queue?.pending ?? [])];
  const shown = items.slice(0, 4);
  const stop = async (job) => {
    try { await api.post(`/api/runs/stop?id=${encodeURIComponent(job.id)}`); } catch { /* the queue event says what happened */ }
  };
  return html`<section class="panel deck" aria-labelledby="deck-h">
    <div class="panel-head"><h2 id="deck-h">On deck</h2>${queue?.pending?.length ? html`<span class="count">${queue.pending.length} waiting</span>` : null}</div>
    ${shown.length ? html`<ol class="deck-list">
      ${shown.map((j) => html`<li class=${j.now ? 'is-now' : ''}>
        <div class="deck-what">
          <span class="deck-label">${j.label}</span>
          <small>${j.model ? html`<code>${j.model}</code> · ` : null}${j.now ? (j.phase === 'running' ? 'working now' : `${j.phase}…`) : j === items[1] ? 'next up' : 'waiting'}</small>
        </div>
        <${Button} size="sm" variant="stop" icon="stop" aria-label=${`Stop ${j.label}`} onClick=${() => stop(j)}>Stop</${Button}>
      </li>`)}
    </ol>` : html`<p class="note">${queue?.paused ? 'Queue paused. Nothing will load until you resume.' : 'Nothing waiting. The card is all yours.'}</p>`}
    ${items.length > shown.length ? html`<p class="note">+${items.length - shown.length} more in the queue</p>` : null}
  </section>`;
}

function Alerts() {
  const alerts = useStore((s) => s.alerts);
  if (!alerts.length) return null;
  return html`<section class="alerts" aria-label="Alerts">
    ${alerts.map((a) => html`<div key=${a.id} class="alert">
      <span class="err-icon"><${Icon} name="alert" /></span>
      <div><h3>${a.title}</h3><p>${a.body}</p>
        <div class="row">
          ${a.code === 'SPILLED' ? html`<${Button} size="sm" icon="free" onClick=${freeGpu}>Free the GPU</${Button}>` : null}
          <${Button} size="sm" variant="quiet" onClick=${() => dismissAlert(a.id)}>Dismiss</${Button}>
        </div>
      </div>
    </div>`)}
  </section>`;
}

function RecentReplays() {
  const [runs, setRuns] = useState(null);
  const timer = useRef(null);
  const refresh = useCallback(() => { api.get('/api/runs?limit=4').then(setRuns, () => setRuns([])); }, []);
  useEffect(() => { refresh(); return () => clearTimeout(timer.current); }, []);
  useEvent('runs', () => { clearTimeout(timer.current); timer.current = setTimeout(refresh, 500); });
  useEvent('reconnected', refresh);
  return html`<section class="panel recent" aria-labelledby="recent-h" aria-busy=${runs ? 'false' : 'true'}>
    <div class="panel-head"><h2 id="recent-h">Replays</h2><a class="more" href="/replays">All replays</a></div>
    ${runs?.length ? html`<ul>
      ${runs.map((r) => html`<li>
        <${AgentArt} seed=${r.avatar_seed ?? r.id} class="mini" />
        <div class="recent-what">
          <span>${r.agent_name ?? r.label ?? r.model}</span>
          <small>${r.prompt ? `${r.prompt.slice(0, 60)}${r.prompt.length > 60 ? '…' : ''}` : r.kind}${r.tok_per_s ? ` · ${r.tok_per_s.toFixed(1)} tok/s` : ''}${r.status !== 'done' ? ` · ${r.status}` : ''}</small>
        </div>
        <a class="replay-link" href=${`/replays?run=${encodeURIComponent(r.id)}`} aria-label=${`Replay ${r.agent_name ?? 'run'}: ${r.prompt?.slice(0, 40) ?? ''}`}>Replay</a>
      </li>`)}
    </ul>` : html`<p class="note">${runs ? 'Every cast is recorded here with its timing, so you can watch it again.' : 'Loading…'}</p>`}
  </section>`;
}

// ---- the hand ----
function HandCard({ agent, selected, onGpu, disabled, onSelect }) {
  const fitEntry = useFit(agent.model, agent.num_ctx);
  return html`<${Card} agent=${agent} fitEntry=${fitEntry} selected=${selected} onGpu=${onGpu} disabled=${disabled} onSelect=${onSelect} />`;
}

function Hand({ agents, error, selectedId, onSelect, loadedNames, ollamaDown }) {
  const n = agents?.length ?? 0;
  return html`<section class="hand" aria-labelledby="hand-h" aria-busy=${agents ? 'false' : 'true'}>
    <div class="hand-head">
      <h2 id="hand-h">Your hand</h2>
      <span class="sub">${n ? `${n} ${n === 1 ? 'agent' : 'agents'} · cost in GB of memory · ~ means estimated` : ''}</span>
      <${Button} size="sm" icon="plus" href="/agents">New agent</${Button}>
    </div>
    ${!agents && !error ? html`<ul class="cards">${[0, 1, 2, 3, 4].map(() => html`<li class="card card-ghost" aria-hidden="true"></li>`)}</ul>`
      : n ? html`<ul class="cards">
        ${agents.map((a) => html`<${HandCard} key=${a.id} agent=${a} selected=${a.id === selectedId} onGpu=${loadedNames.has(a.model)}
          disabled=${ollamaDown} onSelect=${onSelect} />`)}
      </ul>`
      : html`<div class="hand-empty">
        <h3>${ollamaDown ? "The deck's still in the box" : 'No cards yet'}</h3>
        <p class="note">${error ? error.message : ollamaDown
          ? "Ollama isn't running, so there are no models to deal from."
          : 'Set up a model and your starting cards are dealt, or make your own.'}</p>
        <div class="row"><${Button} size="sm" href="/setup">Open setup</${Button}><${Button} size="sm" icon="plus" href="/agents">Make an agent</${Button}></div>
      </div>`}
  </section>`;
}

export default function Table() {
  const gpu = useStore((s) => s.gpu);
  const queue = useStore((s) => s.queue);
  const [agents, setAgents] = useState(null);
  const [agentsErr, setAgentsErr] = useState(null);
  const [selectedId, setSelectedId] = useState(() => localStorage.getItem(SELECTED_KEY));
  const liveRun = useLiveRun();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [castErr, setCastErr] = useState(null);
  const [overcast, setOvercast] = useState(null);
  const [planErr, setPlanErr] = useState(null);
  const patchSeq = useRef(new Map());
  const cfg = useStatusConfig();
  const { models } = useModels();

  const loadAgents = useCallback(() => api.get('/api/agents').then((a) => { setAgents(a); setAgentsErr(null); }, (e) => { setAgents([]); setAgentsErr(e); }), []);
  useEffect(() => { loadAgents(); }, []);
  useEvent('reconnected', loadAgents);
  const ollamaUp = gpu?.ollamaOk;
  useEffect(() => { if (ollamaUp && agents && !agents.length) loadAgents(); }, [ollamaUp]);

  const byId = useMemo(() => new Map((agents ?? []).map((a) => [a.id, a])), [agents]);
  const run = liveRun.run;
  const runAgent = run ? byId.get(run.agent_id) : null;
  const selected = byId.get(selectedId) ?? runAgent ?? agents?.[0] ?? null;
  const shownAgent = runAgent ?? (run ? null : selected);
  const select = (a) => { setSelectedId(a.id); localStorage.setItem(SELECTED_KEY, a.id); setOvercast(null); setCastErr(null); setPlanErr(null); };
  const selectedFit = useFit(selected?.model, selected?.num_ctx);

  // The chat on screen is what you reply to, unless a new chat was asked for. The server says to wait if it is still writing.
  const [freshFrom, setFreshFrom] = useState(null);
  const fresh = !!run && freshFrom === run.id;
  const chatRunId = run && !fresh && run.kind === 'run' && run.agent_id === selected?.id ? run.id : null;

  const dg = useMemo(() => {
    const d = digest(liveRun.events);
    d.lastT = liveRun.events.length ? liveRun.events[liveRun.events.length - 1].t : 0;
    return d;
  }, [liveRun.events]);
  const status = runStatus(run, dg, queue);
  const wrap = useRef(null);
  const onScroll = useStickToBottom(wrap, `${run?.id}:${liveRun.events.length}`);
  const streaming = status === 'running';
  const loadedNames = useMemo(() => new Set((gpu?.loaded ?? []).map((m) => m.name)), [gpu?.loaded]);

  // Optimistic: the hand shows the new model and context at once; the server's row then replaces ours.
  const onPlan = useCallback(async (agent, patch) => {
    const seq = (patchSeq.current.get(agent.id) ?? 0) + 1;
    patchSeq.current.set(agent.id, seq);
    const mine = () => patchSeq.current.get(agent.id) === seq;
    setPlanErr(null);
    setAgents((l) => l.map((a) => (a.id === agent.id ? { ...a, ...patch } : a)));
    try {
      const saved = await api.post(`/api/agents/update?id=${encodeURIComponent(agent.id)}`, patch);
      if (mine()) setAgents((l) => l.map((a) => (a.id === saved.id ? saved : a)));
    } catch (e) {
      if (!mine()) return;
      setAgents((l) => l.map((a) => (a.id === agent.id ? agent : a)));
      setPlanErr(e);
    }
  }, []);
  const locked = !!selected && ((run?.agent_id === selected.id && ACTIVE.has(status))
    || [queue?.current, ...(queue?.pending ?? [])].some((j) => j?.kind === 'run' && j.label === selected.name));
  const selModel = models?.find((m) => m.name === selected?.model) ?? null;
  const planned = selected && selectedFit?.fit ? selectedFit.fit : null;
  const preview = selected && planned && !loadedNames.has(selected.model) ? { name: selected.name, fit: planned } : null;
  // Facts describe the finished run; when the card has been re-planned since, say what the next cast will use.
  const nextPlan = run && selected && run.agent_id === selected.id && !ACTIVE.has(status) && (selected.model !== run.model || selected.num_ctx !== run.num_ctx)
    ? { model: selected.model, num_ctx: selected.num_ctx, fit: planned } : null;

  const cast = async (allowSpill, opts = {}) => {
    const agent = opts.agent ?? selected;
    const prompt = (opts.prompt ?? text).trim();
    if (!agent) return;
    if (!prompt) {
      setCastErr({ code: 'INVALID', message: `Give ${agent.name} something to do first. Try: ${suggestFor(agent)}` });
      document.getElementById('prompt')?.focus();
      return;
    }
    setBusy(true); setCastErr(null);
    try {
      if (!allowSpill) {
        const fit = await checkFit(agent.model, agent.num_ctx);
        if (fit.fits === false && !fit.soft) { setOvercast({ fit, agent, prompt, replyTo: 'replyTo' in opts ? opts.replyTo : chatRunId }); return; }
      }
      const replyTo = 'replyTo' in opts ? opts.replyTo : chatRunId;
      const { runId } = await api.post('/api/runs', { agentId: agent.id, prompt, allowSpill, replyTo: replyTo ?? undefined });
      play('cast');
      setOvercast(null);
      if (!opts.prompt) setText('');
      liveRun.load(runId);
    } catch (e) {
      setOvercast(null);
      setCastErr(e);
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    if (!overcast && !castErr) return undefined;
    const onEsc = (e) => { if (e.key === 'Escape' && !document.querySelector('dialog[open]')) { setOvercast(null); setCastErr(null); } };
    document.addEventListener('keydown', onEsc);
    return () => document.removeEventListener('keydown', onEsc);
  }, [overcast, castErr]);
  // Overcast confirmation re-sends the same prompt the fit check was run for.
  const onCast = (allowSpill) => (allowSpill && overcast ? cast(true, { agent: overcast.agent, prompt: overcast.prompt, replyTo: overcast.replyTo }) : cast(allowSpill));
  // Retrying a failed turn stays in its conversation by replying to the turn before it.
  const recast = (allowSpill) => run && cast(allowSpill, { agent: byId.get(run.agent_id) ?? selected, prompt: run.prompt, replyTo: liveRun.history?.at(-1)?.id ?? null });

  const stop = async () => {
    try { await api.post(`/api/runs/stop?id=${encodeURIComponent(run.id)}`); } catch (e) { setCastErr(e); }
  };

  const header = shownAgent ?? (run ? { name: run.label ?? run.model, model: run.model, num_ctx: run.num_ctx, avatar_seed: run.id } : null);
  const phaseText = { queued: 'On deck, waiting its turn…', fit: 'Checking it fits…', loading: 'Loading the model…', swapping: 'Swapping the last model out…' }[status];

  return html`<div class="table-grid">
    <section class="panel run" aria-labelledby="run-h">
      <header class="run-head">
        ${header ? html`<${AgentArt} seed=${header.avatar_seed} class="avatar" />` : html`<span class="avatar avatar-blank" aria-hidden="true"></span>`}
        <div class="run-title">
          <h1 id="run-h">${header?.name ?? 'The table is set'}</h1>
          <p class="meta">${header ? html`<code>${run?.model ?? header.model}</code> · ${ctxK(run?.num_ctx ?? header.num_ctx)} ctx` : 'Deal a hand to start'}${run
            ? html` · ${run.kind !== 'run' ? `${run.label ?? run.kind} · ` : ''}${run.started_at ? `started ${clock(run.started_at)}` : `cast ${clock(run.created_at)}`}` : ''}</p>
        </div>
        <${StateChip} status=${status} dg=${dg} />
        ${ACTIVE.has(status) ? html`<${Button} variant="stop" icon="stop" onClick=${stop}>Stop</${Button}>` : null}
      </header>
      <${CastBar} replying=${!!chatRunId} onNewChat=${() => { setFreshFrom(run.id); document.getElementById('prompt')?.focus(); }} agent=${selected} fitEntry=${selectedFit} paused=${queue?.paused} onCast=${onCast}
        planner=${{ models, cfg, locked, onPlan, error: planErr, model: selModel }}
        castState=${{ text, setText, busy, error: castErr, clearError: () => setCastErr(null), overcast, setOvercast }} />
      <div class="run-body">
        <div class="stream-wrap" ref=${wrap} onScroll=${onScroll} aria-live="polite" aria-busy=${liveRun.loading || ACTIVE.has(status) ? 'true' : 'false'} aria-label="Run output">
          ${run && !fresh ? html`<${RunStream} run=${run} events=${liveRun.events} history=${liveRun.history} streaming=${ACTIVE.has(status)} waiting=${phaseText}
              onRetry=${() => recast(false)} onCastAnyway=${() => recast(true)} onResume=${resumeQueue} onFree=${freeGpu} />`
            : liveRun.loading ? html`<p class="sys-note">Shuffling…</p>`
            : liveRun.error ? html`<${ErrorCard} error=${liveRun.error} onRetry=${() => location.reload()} />`
            : html`<div class="first-cast">
                <h2>${fresh ? 'A fresh chat' : 'Nothing cast yet'}</h2>
                <p>Pick a card from your hand, give it a job, and watch it run on your own computer.</p>
                ${selected ? html`<button type="button" class="suggest" onClick=${() => { setText(suggestFor(selected)); document.getElementById('prompt')?.focus(); }}>
                  <span>Try with ${selected.name}</span><q>${suggestFor(selected)}</q></button>` : null}
              </div>`}
        </div>
        <${Facts} run=${run} agent=${shownAgent ?? selected} dg=${dg} status=${status} plan=${nextPlan} />
      </div>
    </section>

    <div class="side">
      <${ManaPool} budget=${gpu?.budget} queue=${queue} loaded=${gpu?.loaded ?? []} preview=${preview} />
      ${selected ? html`<${MemoryPanel} agent=${selected} chatRunId=${chatRunId} />` : null}
      <${OnDeck} queue=${queue} />
      <${Alerts} />
      <${RecentReplays} />
    </div>

    <${Hand} agents=${agents} error=${agentsErr} selectedId=${selected?.id} onSelect=${select} loadedNames=${loadedNames}
      ollamaDown=${gpu?.ollamaOk === false} />
  </div>`;
}
