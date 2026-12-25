// Experiments: three capped games for agents (debate, tic-tac-toe, co-write). Setup on the left, the live game in the
// middle, past games on the right. Everything stays live from the SSE store; turns stream in as they are written.
import { html, useState, useEffect, useRef, useCallback, useMemo } from '../../vendor/preact-htm.js';
import { api } from '../api.js';
import { useStore, useEvent } from '../store.js';
import { navigate } from '../router.js';
import { freeGpu, resumeQueue } from '../actions.js';
import { play } from '../sound.js';
import { Button } from '../ui/button.js';
import { AgentArt } from '../ui/art.js';
import { Meter } from '../ui/mana.js';
import { ErrorCard } from '../ui/error-card.js';
import { Setup } from '../ui/experiments-setup.js';
import { GameGlyph, KINDS, outcomeOf, TurnPips, Mark, Debate, TicTacToe, CoWrite, seatTone, seatOfTurn } from '../ui/experiments-games.js';

const BASE = '/experiments';
const STICK_PX = 120; // keep following new turns while the reader is within this distance of the bottom
const LIST_REFRESH_MS = 400;
const TITLE_CHARS = 48;
const fmt = new Intl.NumberFormat();
const toDate = (iso) => new Date(/Z|\+/.test(iso) ? iso : `${iso}Z`);
const when = (iso) => (iso ? toDate(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');
const PHASE = { queued: 'On deck, waiting for the GPU…', fit: 'Checking it fits…', loading: 'Loading the model into memory…', swapping: 'Swapping the last model out…', running: 'Waiting for the first word…' };

// shortcut: the experiments row stores only error_message, so the code is read back from the server's stable wording;
// drop this once the row carries error_code.
const CODE_BY_MESSAGE = [
  [/would spill/i, 'WOULD_SPILL'], [/isn't answering/i, 'OLLAMA_DOWN'], [/ran out of memory/i, 'OUT_OF_MEMORY'],
  [/isn't installed/i, 'MODEL_MISSING'], [/queue is paused/i, 'GPU_PAUSED'], [/stream stopped/i, 'STREAM_CUT'], [/malformed tool/i, 'BAD_TOOL_CALLS'],
];
const errorOf = (x) => ({ code: CODE_BY_MESSAGE.find(([re]) => re.test(x.error_message ?? ''))?.[1] ?? 'INTERNAL', message: x.error_message ?? 'The experiment stopped with an unknown error.' });

const parse = (v) => { if (typeof v !== 'string') return v; try { return JSON.parse(v); } catch { return null; } };
const mergeEvent = (x, ev) => {
  const { id, ...rest } = ev;
  if ('result' in rest) rest.result = parse(rest.result);
  return { ...x, ...rest };
};

// ---- data: the list, one experiment, and the turn being written right now ----
function useExperimentList() {
  const [st, setSt] = useState({ list: null, error: null });
  const timer = useRef(null);
  const load = useCallback(() => api.get('/api/experiments').then((list) => setSt({ list, error: null }), (error) => setSt((s) => ({ ...s, error }))), []);
  useEffect(() => { load(); return () => clearTimeout(timer.current); }, []);
  useEvent('experiment', (ev) => {
    setSt((s) => {
      if (!s.list) return s;
      const i = s.list.findIndex((x) => x.id === ev.id);
      if (i < 0) { clearTimeout(timer.current); timer.current = setTimeout(load, LIST_REFRESH_MS); return s; }
      const { result, error_message, ...patch } = ev;
      const list = [...s.list];
      list[i] = { ...list[i], ...patch };
      return { ...s, list };
    });
  });
  useEvent('reconnected', load);
  return { ...st, load };
}

function useExperiment(id) {
  const [st, setSt] = useState({ x: null, error: null });
  const load = useCallback(() => {
    // A turn event may land while the GET is in flight; keep whichever copy has seen more turns.
    api.get(`/api/experiment?id=${encodeURIComponent(id)}`).then(
      (x) => setSt((s) => ({ x: s.x?.id === id && s.x.status === x.status && (s.x.turns ?? 0) > (x.turns ?? 0) ? s.x : x, error: null })),
      (error) => setSt({ x: null, error }),
    );
  }, [id]);
  useEffect(() => { setSt({ x: null, error: null }); load(); }, [id]);
  useEvent('experiment', (ev) => { if (ev.id === id) setSt((s) => (s.x ? { ...s, x: mergeEvent(s.x, ev) } : s)); });
  useEvent('reconnected', load);
  return { ...st, load };
}

// Run events carry only a runId, so each new run is looked up once to learn which experiment owns it.
const owners = new Map(); // runId -> Promise<{ run, events } | null>
function useLiveTurn(expId, running) {
  const [live, setLive] = useState(null); // { runId, events }
  const cur = useRef({ runId: null, seqs: new Set() });
  const buf = useRef(new Map());
  const qCur = useStore((s) => s.queue?.current);

  const adopt = async (runId) => {
    if (!owners.has(runId)) owners.set(runId, api.get(`/api/run?id=${encodeURIComponent(runId)}`).catch(() => null));
    const d = await owners.get(runId);
    const extra = buf.current.get(runId) ?? [];
    buf.current.delete(runId);
    if (!d || d.run.parent_id !== expId || cur.current.runId === runId) return;
    const bySeq = new Map();
    for (const e of [...d.events, ...extra]) bySeq.set(e.seq, e);
    cur.current = { runId, seqs: new Set(bySeq.keys()) };
    setLive({ runId, events: [...bySeq.values()].sort((a, b) => a.seq - b.seq) });
  };

  useEffect(() => { if (running && qCur?.kind === 'experiment' && qCur.refId) adopt(qCur.refId); }, [qCur?.refId, running]);

  useEvent('run', (ev) => {
    if (!running) return;
    const e = { seq: ev.seq, t: ev.t, type: ev.type, data: ev.data };
    const c = cur.current;
    if (ev.runId === c.runId) {
      if (e.seq != null && c.seqs.has(e.seq)) return;
      c.seqs.add(e.seq);
      setLive((l) => (l?.runId === ev.runId ? { ...l, events: [...l.events, e] } : l));
      return;
    }
    if (!buf.current.has(ev.runId)) buf.current.set(ev.runId, []);
    buf.current.get(ev.runId).push(e);
    adopt(ev.runId);
  });

  const mine = live && qCur?.refId === live.runId;
  return { live, phase: mine || (running && qCur?.kind === 'experiment') ? qCur.phase : null };
}

// ---- the stage ----
function seatsOf(x, byId) {
  const ids = x.config?.agentIds ?? [];
  const transcript = x.result?.transcript ?? [];
  return ids.map((aid, i) => {
    const a = byId.get(aid);
    const spoke = transcript.find((t) => seatOfTurn(t.n, ids.length) === i);
    return { id: aid, name: a?.name ?? spoke?.name ?? 'Retired agent', seed: a?.avatar_seed ?? aid, model: a?.model };
  });
}

function Progress({ x, running }) {
  const cfg = x.config ?? {};
  const turns = x.turns ?? 0;
  const tokens = x.tokens ?? 0;
  const max = cfg.maxTurns ?? turns;
  const capped = tokens >= (cfg.maxTokens ?? Infinity);
  return html`<div class="xp-progress">
    <div class="xp-prog">
      <span class="xp-prog-k">Turn</span>
      <span class="xp-prog-v"><b>${running ? Math.min(turns + 1, max) : turns}</b> <small>of ${max}${running ? ' · in play' : ' played'}</small></span>
      <${TurnPips} turns=${turns} max=${max} live=${running} />
    </div>
    <div class="xp-prog">
      <span class="xp-prog-k">Tokens</span>
      <span class="xp-prog-v"><b>${fmt.format(tokens)}</b> <small>of ${fmt.format(cfg.maxTokens ?? 0)} cap${capped ? ' · reached' : ''}</small></span>
      <${Meter} value=${tokens} max=${cfg.maxTokens || 1} label="Tokens used out of the cap" tone=${capped ? 'gold' : 'teal'} />
    </div>
  </div>`;
}

function SeatRow({ x, seats, upSeat }) {
  const ttt = x.kind === 'tictactoe';
  return html`<ul class="xp-cast" aria-label="Players">
    ${seats.map((s, i) => html`<li class=${`tone-${seatTone(i)}${upSeat === i ? ' is-up' : ''}`}>
      ${ttt ? html`<${Mark} mark=${i === 0 ? 'X' : 'O'} small />` : html`<span class="xp-cast-n" aria-hidden="true">${i + 1}</span>`}
      <${AgentArt} seed=${s.seed} class="mini" />
      <span class="xp-cast-what"><b>${s.name}</b>${s.model ? html`<code>${s.model}</code>` : null}</span>
    </li>`)}
  </ul>`;
}

function Stage({ id, byId, onRematch, rematching, rematchErr }) {
  const { x, error, load } = useExperiment(id);
  const running = x?.status === 'running';
  const { live: liveRun, phase } = useLiveTurn(id, running);
  const paused = useStore((s) => s.queue?.paused);
  const body = useRef(null);
  const pinned = useRef(true);
  const [stopping, setStopping] = useState(false);
  const [stopErr, setStopErr] = useState(null);

  const transcript = x?.result?.transcript ?? [];
  const seats = useMemo(() => (x ? seatsOf(x, byId) : []), [x?.config, transcript.length, byId]);
  const n = (x?.turns ?? 0) + 1;
  const turnDone = liveRun && transcript.some((t) => t.runId === liveRun.runId);
  const live = running && seats.length ? {
    n, seat: seatOfTurn(n, seats.length),
    events: liveRun && !turnDone ? liveRun.events : [],
    waiting: paused ? 'Waiting: the GPU queue is paused.' : PHASE[phase] ?? 'Shuffling for the next turn…',
  } : null;
  const liveLen = live?.events.length ?? 0;

  useEffect(() => { if (!running) setStopping(false); }, [running]);
  useEffect(() => {
    const el = body.current;
    if (el && pinned.current) el.scrollTop = el.scrollHeight;
  }, [transcript.length, liveLen, x?.status]);
  const onScroll = (e) => { const el = e.currentTarget; pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < STICK_PX; };

  const stop = async () => {
    setStopping(true); setStopErr(null);
    try { await api.post(`/api/experiments/stop?id=${encodeURIComponent(id)}`); } catch (e) { setStopping(false); setStopErr(e); load(); }
  };

  if (error) {
    return html`<section class="panel xp-stage" aria-labelledby="xp-stage-h">
      <div class="xp-blank">
        <h1 id="xp-stage-h">${error.code === 'NOT_FOUND' ? 'That game is gone' : "Couldn't open that game"}</h1>
        <${ErrorCard} error=${error} onRetry=${error.code === 'NOT_FOUND' ? undefined : load} />
        <div class="row"><${Button} href=${BASE}>Back to the setup</${Button}></div>
      </div>
    </section>`;
  }
  if (!x) {
    return html`<section class="panel xp-stage" aria-busy="true" aria-label="Loading the game"><div class="xp-blank"><p class="sys-note">Shuffling…</p></div></section>`;
  }

  const out = outcomeOf(x);
  const Game = { debate: Debate, tictactoe: TicTacToe, cowrite: CoWrite }[x.kind] ?? Debate;
  const vs = seats.map((s) => s.name).join(x.kind === 'cowrite' ? ' & ' : ' vs ');
  const status = running
    ? `Turn ${n} of ${x.config?.maxTurns}: ${seats[seatOfTurn(n, seats.length)]?.name ?? 'next player'} is up.`
    : `${out.label}. ${x.turns ?? 0} turns, ${fmt.format(x.tokens ?? 0)} tokens.`;

  return html`<section class=${`panel xp-stage xp-kind-${x.kind}`} aria-labelledby="xp-stage-h">
    <header class="run-head xp-stage-head">
      <span class=${`xp-badge xp-badge-${x.kind}`}><${GameGlyph} kind=${x.kind} /></span>
      <div class="run-title">
        <h1 id="xp-stage-h" title=${x.title}>${x.kind === 'debate' ? html`<span class="xp-motion">Motion: </span>` : null}${x.title}</h1>
        <p class="meta">${KINDS[x.kind]?.label ?? x.kind} · ${vs} · ${when(x.created_at)}</p>
      </div>
      <span class=${`chip-state chip-${out.tone}`}>${out.live ? html`<span class="dot is-live" aria-hidden="true"></span>` : null}${running && stopping ? 'Stopping…' : out.label}</span>
      ${running
        ? html`<${Button} variant="stop" icon="stop" busy=${stopping} disabled=${stopping} onClick=${stop}>Stop</${Button}>`
        : html`<${Button} icon="retry" busy=${rematching} disabled=${rematching} onClick=${() => onRematch(x)}>${x.kind === 'tictactoe' ? 'Rematch' : 'Run it again'}</${Button}>`}
    </header>
    <div class="xp-strip">
      <${Progress} x=${x} running=${running} />
      <${SeatRow} x=${x} seats=${seats} upSeat=${live?.seat} />
    </div>
    <p class="sr-only" role="status" aria-live="polite">${status}</p>
    ${rematchErr || stopErr ? html`<div class="xp-alerts"><${ErrorCard} error=${rematchErr ?? stopErr} live compact
      onResume=${async () => { if (await resumeQueue()) onRematch(x); }} /></div>` : null}
    ${x.status === 'failed' ? html`<div class="xp-alerts"><${ErrorCard} error=${errorOf(x)} compact
      onRetry=${() => onRematch(x)} onCastAnyway=${() => onRematch(x, { allowSpill: true })} onFree=${freeGpu}
      onResume=${async () => { if (await resumeQueue()) onRematch(x); }} />
      ${transcript.length ? html`<p class="note">It got through ${transcript.length} ${transcript.length === 1 ? 'turn' : 'turns'} first; they're kept below.</p>` : null}</div>` : null}
    ${running && paused ? html`<div class="xp-alerts"><div class="cast-note">
      <p>The GPU is freed for gaming, so the next turn waits until you resume the queue.</p>
      <${Button} size="sm" icon="resume" onClick=${resumeQueue}>Resume queue</${Button}>
    </div></div>` : null}
    <div class="xp-body" ref=${body} onScroll=${onScroll} tabindex="0" aria-label="Game transcript">
      <${Game} key=${x.id} x=${x} seats=${seats} live=${live} />
    </div>
  </section>`;
}

function Intro({ latest }) {
  const t = latest?.title ?? '';
  return html`<section class="panel xp-stage" aria-labelledby="xp-stage-h">
    <div class="xp-blank xp-intro">
      <h1 id="xp-stage-h">Pit your agents against each other</h1>
      <p class="note">Every game has a turn cap and a token cap, so nothing runs away with your GPU. Turns take the queue one at a time, like any cast.</p>
      <ul class="xp-games">
        ${Object.entries(KINDS).map(([k, m]) => html`<li class=${`xp-game xp-game-${k}`}>
          <span class=${`xp-badge xp-badge-${k}`}><${GameGlyph} kind=${k} /></span>
          <h2>${m.label}</h2>
          <p>${m.blurb}</p>
        </li>`)}
      </ul>
      <p class="note">Deal one from the setup${latest ? ', or open the last game.' : '.'}</p>
      ${latest ? html`<div class="row"><${Button} icon="replay" href=${`${BASE}?id=${encodeURIComponent(latest.id)}`}>Open “${t.length > TITLE_CHARS ? `${t.slice(0, TITLE_CHARS)}…` : t}”</${Button}></div>` : null}
    </div>
  </section>`;
}

function History({ list, error, load, openId, byId }) {
  return html`<section class="panel xp-history" aria-labelledby="xp-hist-h" aria-busy=${list || error ? 'false' : 'true'}>
    <div class="panel-head"><h2 id="xp-hist-h">Past games</h2>${list?.length ? html`<span class="count">${list.length}</span>` : null}</div>
    ${error ? html`<${ErrorCard} error=${error} compact onRetry=${load} />` : null}
    ${list?.length ? html`<ul class="xp-list">
      ${list.map((x) => {
        const out = outcomeOf(x);
        return html`<li key=${x.id}>
          <a href=${`${BASE}?id=${encodeURIComponent(x.id)}`} aria-current=${x.id === openId ? 'page' : undefined}>
            <span class=${`xp-badge xp-badge-${x.kind} is-small`}><${GameGlyph} kind=${x.kind} /></span>
            <span class="xp-list-what">
              <span class="xp-list-title">${x.title}</span>
              <small>${KINDS[x.kind]?.label ?? x.kind} · turn ${x.turns ?? 0}/${x.config?.maxTurns ?? '—'} · ${fmt.format(x.tokens ?? 0)} tok</small>
              <small class=${`xp-list-state tone-${out.tone}`}>${out.live ? html`<span class="dot is-live" aria-hidden="true"></span>` : null}${out.label} · ${when(x.created_at)}</small>
            </span>
            <span class="xp-faces" aria-hidden="true">${(x.config?.agentIds ?? []).slice(0, 4).map((aid) => html`<${AgentArt} seed=${byId.get(aid)?.avatar_seed ?? aid} class="mini" />`)}</span>
          </a>
        </li>`;
      })}
    </ul>` : list ? html`<p class="note">No games yet. Every debate, match and story lands here with its full transcript.</p>`
      : !error ? html`<ul class="xp-list" aria-hidden="true">${[0, 1, 2].map(() => html`<li class="xp-list-ghost"></li>`)}</ul>` : null}
  </section>`;
}

export default function Experiments({ query }) {
  const openId = query.get('id');
  const [agents, setAgents] = useState(null);
  const [agentsErr, setAgentsErr] = useState(null);
  const { list, error: listErr, load: loadList } = useExperimentList();
  const [rematching, setRematching] = useState(false);
  const [rematchErr, setRematchErr] = useState(null);

  const loadAgents = useCallback(() => api.get('/api/agents').then((a) => { setAgents(a); setAgentsErr(null); }, (e) => { setAgents(null); setAgentsErr(e); }), []);
  useEffect(() => { loadAgents(); }, []);
  useEvent('reconnected', loadAgents);
  useEffect(() => { setRematchErr(null); }, [openId]);
  const byId = useMemo(() => new Map((agents ?? []).map((a) => [a.id, a])), [agents]);

  const open = (id) => navigate(`${BASE}?id=${encodeURIComponent(id)}`);
  const rematch = async (x, extra = {}) => {
    const c = x.config ?? {};
    setRematching(true); setRematchErr(null);
    try {
      const { id } = await api.post('/api/experiments', { kind: c.kind ?? x.kind, agentIds: c.agentIds, topic: c.topic ?? undefined,
        maxTurns: c.maxTurns, maxTokens: c.maxTokens, allowSpill: c.allowSpill, ...extra });
      play('cast');
      open(id);
    } catch (e) {
      setRematchErr(e);
    } finally {
      setRematching(false);
    }
  };

  return html`<div class="xp-grid">
    <${Setup} agents=${agents} agentsErr=${agentsErr} onRetryAgents=${loadAgents} onStarted=${open} />
    ${openId ? html`<${Stage} key=${openId} id=${openId} byId=${byId} onRematch=${rematch} rematching=${rematching} rematchErr=${rematchErr} />`
      : html`<${Intro} latest=${list?.[0]} />`}
    <${History} list=${list} error=${listErr} load=${loadList} openId=${openId} byId=${byId} />
  </div>`;
}
