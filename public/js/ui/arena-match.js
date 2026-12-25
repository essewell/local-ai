// A live arena match: two seats streaming side by side (B waits for A on the one GPU), then the vote and the reveal.
import { html, useState, useEffect, useRef, useCallback, useMemo } from '../../vendor/preact-htm.js';
import { api } from '../api.js';
import { useStore, useEvent } from '../store.js';
import { freeGpu, resumeQueue } from '../actions.js';
import { play } from '../sound.js';
import { navigate } from '../router.js';
import { Icon } from './icons.js';
import { Button } from './button.js';
import { AgentArt } from './art.js';
import { ErrorCard } from './error-card.js';
import { RunStream, digest } from './run-stream.js';
import { ctxK } from './card.js';
import { gb } from './mana.js';

export const SETUP_KEY = 'spuddeck:arena-setup';
const SIDES = ['a', 'b'];
const VOTE_KEYS = { 1: 'a', 2: 'b', 3: 'tie' };
const EARLY_BUFFER_MAX = 4000; // run events that arrive before we know the match's run ids
const MS_PER_S = 1000;
const ACTIVE = new Set(['queued', 'fit', 'loading', 'swapping', 'running']);
const ENDED = new Set(['done', 'failed', 'stopped', 'interrupted']);
const fmt = new Intl.NumberFormat();
const clock = (iso) => (iso ? new Date(/Z|\+/.test(iso) ? iso : `${iso}Z`).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '');
const isField = (el) => el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));

// Merge by seq so a refetch never drops live events that landed in between.
function mergeEvents(list, incoming) {
  if (!incoming.length) return list;
  const bySeq = new Map(list.map((e) => [e.seq, e]));
  for (const e of incoming) bySeq.set(e.seq, e);
  return [...bySeq.values()].sort((x, y) => x.seq - y.seq);
}
function addEvent(list, e) {
  const last = list[list.length - 1];
  if (!last || e.seq > last.seq) return [...list, e];
  return list.some((x) => x.seq === e.seq) ? list : mergeEvents(list, [e]);
}

function useMatch(id) {
  const [st, setSt] = useState({ match: null, a: [], b: [], loading: true, error: null });
  const ids = useRef({ a: null, b: null });
  const early = useRef([]);

  const load = useCallback(async () => {
    try {
      const m = await api.get(`/api/arena/match?id=${encodeURIComponent(id)}`);
      ids.current = { a: m.a_run_id, b: m.b_run_id };
      const buf = early.current;
      early.current = [];
      const pick = (runId) => buf.filter((e) => e.runId === runId);
      setSt((s) => {
        const same = s.match?.id === id;
        return {
          match: m, loading: false, error: null,
          a: mergeEvents(mergeEvents(same ? s.a : [], m.a.events), pick(m.a_run_id)),
          b: mergeEvents(mergeEvents(same ? s.b : [], m.b.events), pick(m.b_run_id)),
        };
      });
    } catch (error) {
      setSt((s) => ({ ...s, loading: false, error }));
    }
  }, [id]);

  useEffect(() => {
    ids.current = { a: null, b: null };
    early.current = [];
    setSt({ match: null, a: [], b: [], loading: true, error: null });
    load();
  }, [id]);

  useEvent('run', (ev) => {
    const e = { seq: ev.seq, t: ev.t, type: ev.type, data: ev.data, runId: ev.runId };
    if (!ids.current.a) { if (early.current.length < EARLY_BUFFER_MAX) early.current.push(e); return; }
    const side = ev.runId === ids.current.a ? 'a' : ev.runId === ids.current.b ? 'b' : null;
    if (side) setSt((s) => ({ ...s, [side]: addEvent(s[side], e) }));
  });
  useEvent('arena', (ev) => { if (ev.id === id) load(); });
  useEvent('runs', (ev) => { if (ev.runId === ids.current.a || ev.runId === ids.current.b) load(); });
  useEvent('reconnected', load);

  return { ...st, reload: load };
}

function sideStatus(run, dg, queue) {
  if (!run) return 'queued';
  if (dg.done) return 'done';
  if (dg.error) return dg.error.code === 'STOPPED' ? 'stopped' : 'failed';
  if (ENDED.has(run.status)) return run.status;
  const cur = queue?.current;
  if (cur?.refId === run.id) return cur.phase === 'queued' ? 'fit' : cur.phase;
  if (queue?.pending?.some((j) => j.refId === run.id)) return 'queued';
  return dg.load ? 'running' : 'queued';
}

const CHIP = {
  fit: ['Checking fit', 'teal'], loading: ['Loading model', 'teal'], swapping: ['Swapping models', 'teal'],
  running: ['Streaming', 'teal'], done: ['Done', 'quiet'], failed: ['Failed', 'danger'], stopped: ['Stopped', 'quiet'],
  interrupted: ['Interrupted', 'danger'],
};

function SeatChip({ status, side, otherActive, paused }) {
  let [label, tone] = CHIP[status] ?? ['On deck', 'gold'];
  if (status === 'queued') label = paused ? 'Paused' : side === 'b' && otherActive ? 'Waits for A' : 'On deck';
  return html`<span class=${`chip-state chip-${tone}`}>${ACTIVE.has(status) && status !== 'queued' ? html`<span class="dot is-live" aria-hidden="true"></span>` : null}${label}</span>`;
}

function SeatFacts({ dg, status }) {
  const s = dg.stats;
  const loadEv = dg.loadAt;
  const genS = loadEv != null && dg.lastT != null ? Math.max(0, dg.lastT - loadEv) / MS_PER_S : null;
  const waitedS = loadEv != null && dg.load ? Math.max(0, loadEv - (dg.load.loadMs ?? 0)) / MS_PER_S : null;
  const spill = dg.load?.spillMiB;
  return html`<dl class="seat-facts">
    <div class="fact"><dt>Speed</dt><dd><span class="v">${s?.tps ? s.tps.toFixed(1) : '—'} <small>tok/s${s?.live && status === 'running' ? ' · live' : ''}</small></span></dd></div>
    <div class="fact"><dt>Output</dt><dd><span class="v">${s?.tokensOut != null ? fmt.format(s.tokensOut) : '—'} <small>tokens</small></span></dd></div>
    <div class="fact"><dt>Time</dt><dd><span class="v">${genS != null ? genS.toFixed(1) : '—'} <small>s</small></span></dd></div>
    <div class="fact"><dt>Load</dt><dd>
      ${spill > 0 ? html`<span class="v v-danger">${gb(spill)} GB <small>spilled</small></span>`
        : html`<span class="v">${dg.load ? (dg.load.warm ? 'Warm' : 'Cold') : '—'} <small>${dg.load && !dg.load.warm ? `${(dg.load.loadMs / MS_PER_S).toFixed(1)} s` : ''}</small></span>`}
      ${waitedS >= 1 ? html`<span class="fact-sub">Waited ${waitedS.toFixed(0)} s for the GPU</span>` : null}
    </dd></div>
  </dl>`;
}

function Seat({ side, run, agent, events, status, otherStatus, paused, winner, reveal, onRetry }) {
  const dg = useMemo(() => {
    const d = digest(events);
    d.lastT = events.length ? events[events.length - 1].t : null;
    d.loadAt = events.find((e) => e.type === 'load')?.t ?? null;
    return d;
  }, [events]);
  const letter = side.toUpperCase();
  const name = agent?.name ?? run?.label?.replace(/^[AB] · /, '') ?? `Side ${letter}`;
  const otherActive = ACTIVE.has(otherStatus);
  const waitingOnA = side === 'b' && status === 'queued' && otherActive;
  const result = winner === 'tie' ? 'is-tie' : winner === side ? 'is-winner' : winner ? 'is-loser' : '';
  const streamRun = run ? { ...run, prompt: '' } : null; // the task is in the match header, not repeated per seat
  const phaseText = { fit: 'Checking it fits…', loading: 'Loading the model into memory…', swapping: `Swapping ${side === 'b' ? "A's" : 'the last'} model out…` }[status];

  return html`<section class=${`seat seat-${side} ${result}${reveal && winner ? ' is-reveal' : ''}`} aria-labelledby=${`seat-${side}-h`}>
    <header class="seat-head">
      <span class="seat-letter" aria-hidden="true">${letter}</span>
      <${AgentArt} seed=${agent?.avatar_seed ?? run?.id ?? side} class="avatar" />
      <div class="run-title">
        <h2 id=${`seat-${side}-h`}><span class="sr-only">Side ${letter}: </span>${name}</h2>
        <p class="meta">${run ? html`<code>${run.model}</code> · ${ctxK(run.num_ctx)} ctx` : '…'}</p>
      </div>
      ${winner ? html`<span class=${`stamp ${winner === 'tie' ? 'stamp-tie' : winner === side ? 'stamp-win' : 'stamp-lose'}`}>
        ${winner === 'tie' ? 'Tie · +1' : winner === side ? 'Winner · +2' : 'No points'}</span>`
        : html`<${SeatChip} status=${status} side=${side} otherActive=${otherActive} paused=${paused} />`}
    </header>
    <${SeatFacts} dg=${dg} status=${status} />
    <div class="seat-stream stream-wrap" aria-live="polite" aria-busy=${ACTIVE.has(status) ? 'true' : 'false'} aria-label=${`Side ${letter} output`}>
      ${waitingOnA || (status === 'queued' && !events.length) ? html`<div class="seat-wait">
          <span class="wait-pips" aria-hidden="true"><i></i><i></i><i></i></span>
          <h3>${paused ? 'The GPU is freed' : waitingOnA ? 'On deck, waiting for A' : 'On deck'}</h3>
          <p>${paused ? 'The queue is paused, so this side waits until you resume it.'
            : waitingOnA ? 'One GPU, one card at a time. B loads the moment A finishes, so neither side slows the other down.'
            : 'Waiting for the GPU queue to reach this turn.'}</p>
        </div>`
        : run ? html`<${RunStream} run=${streamRun} events=${events} streaming=${ACTIVE.has(status)} waiting=${phaseText}
            onRetry=${onRetry} onResume=${resumeQueue} onFree=${freeGpu} />` : null}
    </div>
  </section>`;
}

function JudgeBar({ match, statuses, names, onVote, voting, voteErr, revote, setRevote, onRematch }) {
  const [sa, sb] = statuses;
  const bothDone = sa === 'done' && sb === 'done';
  // Side states, not match.status: a match orphaned by an app restart stays 'running' in the table forever.
  const live = ACTIVE.has(sa) || ACTIVE.has(sb);
  const canVote = bothDone && (match.status === 'voting' || (match.status === 'decided' && revote));

  if (live) {
    const aOut = ENDED.has(sa) && sa !== 'done';
    return html`<div class="judge judge-wait">
      <p>${aOut ? html`<b>A didn't finish, so this match won't count.</b> B plays on so you can still read it.`
        : html`<b>Judging opens when both sides finish.</b> ${sa === 'done' ? 'A has played its hand; B is up.' : 'A plays first, then B gets the GPU.'}`}</p>
      <span class="judge-progress" aria-hidden="true">
        <i class=${sa === 'done' ? 'is-on' : ACTIVE.has(sa) && sa !== 'queued' ? 'is-live' : ''}></i>
        <i class=${sb === 'done' ? 'is-on' : ACTIVE.has(sb) && sb !== 'queued' ? 'is-live' : ''}></i>
      </span>
    </div>`;
  }

  if (!bothDone) {
    const bad = [['A', sa], ['B', sb]].filter(([, s]) => s !== 'done');
    const stopped = bad.every(([, s]) => s === 'stopped');
    return html`<div class="judge judge-void" role="status">
      <span class="err-icon"><${Icon} name="alert" /></span>
      <div>
        <h3>${stopped ? 'Stopped, so no vote' : 'No contest'}</h3>
        <p>${bad.map(([l, s]) => `${l} ${s === 'stopped' ? 'was stopped' : s === 'failed' ? 'failed' : `was ${s}`}`).join(' and ')} before finishing.
          A match only counts when both sides play their whole hand, so nobody gets points.</p>
      </div>
      <${Button} icon="retry" onClick=${onRematch}>Rematch</${Button}>
    </div>`;
  }

  if (!canVote) {
    const w = match.winner;
    const line = w === 'tie' ? 'A tie. One point each.'
      : `${w === 'a' ? names.a : names.b} takes it. Two points to the agent and its model.`;
    return html`<div class="judge judge-done" role="status">
      <p><b>${line}</b> Voted at ${clock(match.voted_at)}</p>
      <div class="row">
        <${Button} size="sm" variant="quiet" onClick=${() => setRevote(true)}>Change vote</${Button}>
        <${Button} size="sm" icon="retry" onClick=${onRematch}>Rematch</${Button}>
      </div>
    </div>`;
  }

  const choice = (winner, label, key, cls) => html`<button type="button" class=${`vote ${cls}`} aria-keyshortcuts=${key}
    disabled=${voting} aria-busy=${voting === winner ? 'true' : undefined} onClick=${() => onVote(winner)}>
    <kbd aria-hidden="true">${key}</kbd><span>${label}</span></button>`;
  return html`<div class="judge judge-vote" role="group" aria-labelledby="judge-h">
    <h3 id="judge-h">Both hands are played. Who won?</h3>
    <div class="votes">
      ${choice('a', html`A · <b>${names.a}</b>`, '1', 'vote-a')}
      ${choice('tie', 'Tie', '3', 'vote-tie')}
      ${choice('b', html`B · <b>${names.b}</b>`, '2', 'vote-b')}
    </div>
    ${revote ? html`<${Button} size="sm" variant="quiet" onClick=${() => setRevote(false)}>Keep my vote</${Button}>` : null}
    ${voteErr ? html`<${ErrorCard} error=${voteErr} compact live onRetry=${() => onVote(voteErr.winner)} />` : null}
  </div>`;
}

export function Match({ id, agentsById }) {
  const m = useMatch(id);
  const queue = useStore((s) => s.queue);
  const [voting, setVoting] = useState(null);
  const [voteErr, setVoteErr] = useState(null);
  const [revote, setRevote] = useState(false);
  const [reveal, setReveal] = useState(false);
  const [stopErr, setStopErr] = useState(null);
  const match = m.match;

  useEffect(() => { setVoting(null); setVoteErr(null); setRevote(false); setReveal(false); setStopErr(null); }, [id]);

  const dgA = useMemo(() => digest(m.a), [m.a]);
  const dgB = useMemo(() => digest(m.b), [m.b]);
  const runA = match?.a?.run, runB = match?.b?.run;
  const sa = sideStatus(runA, dgA, queue), sb = sideStatus(runB, dgB, queue);
  const agentA = agentsById.get(match?.a_agent_id), agentB = agentsById.get(match?.b_agent_id);
  const names = { a: agentA?.name ?? runA?.label?.replace(/^A · /, '') ?? 'Side A', b: agentB?.name ?? runB?.label?.replace(/^B · /, '') ?? 'Side B' };
  const live = ACTIVE.has(sa) || ACTIVE.has(sb);
  const canVote = match && sa === 'done' && sb === 'done' && (match.status === 'voting' || (match.status === 'decided' && revote));

  const vote = useCallback(async (winner) => {
    setVoting(winner); setVoteErr(null);
    try {
      await api.post(`/api/arena/vote?id=${encodeURIComponent(id)}`, { winner });
      play('cast');
      setRevote(false);
      setReveal(true);
      m.reload();
    } catch (e) {
      e.winner = winner;
      setVoteErr(e);
    } finally {
      setVoting(null);
    }
  }, [id]);

  // 1 / 2 / 3 vote. Captured on window so the shell's view-switch shortcuts (also digits) don't fire.
  useEffect(() => {
    if (!canVote || voting) return undefined;
    const onKey = (e) => {
      const w = VOTE_KEYS[e.key];
      if (!w || e.ctrlKey || e.metaKey || e.altKey || isField(e.target) || document.querySelector('dialog[open]')) return;
      e.preventDefault();
      e.stopPropagation();
      vote(w);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [canVote, voting, vote]);

  const stop = async () => {
    setStopErr(null);
    // B first, so the queue never hands B the GPU in the gap after A stops.
    const results = await Promise.allSettled([runB, runA].filter(Boolean).map((r) => api.post(`/api/runs/stop?id=${encodeURIComponent(r.id)}`)));
    const real = results.find((r) => r.status === 'rejected' && r.reason?.code !== 'NOT_RUNNING');
    if (real) setStopErr(real.reason);
  };

  const rematch = () => {
    if (!match) return;
    const spec = (agentId, run, agent) => ({
      agentId,
      model: run && agent && run.model !== agent.model ? run.model : '',
      numCtx: run && agent && run.num_ctx !== agent.num_ctx ? run.num_ctx : 0,
    });
    localStorage.setItem(SETUP_KEY, JSON.stringify({ task: match.task, a: spec(match.a_agent_id, runA, agentA), b: spec(match.b_agent_id, runB, agentB) }));
    navigate('/arena');
  };

  if (m.error && !match) {
    return html`<div class="arena-msg">
      <${ErrorCard} error=${m.error.code === 'NOT_FOUND' ? { ...m.error, message: "That match isn't in the record book. It may be from another data folder." } : m.error} onRetry=${m.reload} />
      <div class="row"><${Button} icon="plus" href="/arena">New match</${Button}></div>
    </div>`;
  }
  if (!match) return html`<p class="sys-note arena-msg" aria-busy="true">Dealing the match…</p>`;

  const winner = match.status === 'decided' && !revote ? match.winner : null;
  const paused = !!queue?.paused;
  return html`<div class="match">
    <header class="match-head">
      <div class="match-title">
        <h1 id="arena-h" class="match-task" title=${match.task}>${match.task}</h1>
        <p class="meta">Arena match · started ${clock(match.created_at)} · same task, one GPU, A then B</p>
      </div>
      ${live ? html`<${Button} variant="stop" icon="stop" onClick=${stop}>Stop match</${Button}>` : null}
      <${Button} icon="plus" href="/arena">New match</${Button}>
    </header>
    ${stopErr ? html`<div class="match-note"><${ErrorCard} error=${stopErr} compact live /></div>` : null}
    ${paused && live ? html`<div class="cast-note match-note">
      <p>The GPU is freed for gaming, so the match waits until you resume the queue.</p>
      <${Button} size="sm" icon="resume" onClick=${resumeQueue}>Resume queue</${Button}>
    </div>` : null}
    <div class="seats">
      <${Seat} side="a" run=${runA} agent=${agentA} events=${m.a} status=${sa} otherStatus=${sb} paused=${paused} winner=${winner} reveal=${reveal} onRetry=${rematch} />
      <span class="vs" aria-hidden="true"><b>vs</b></span>
      <${Seat} side="b" run=${runB} agent=${agentB} events=${m.b} status=${sb} otherStatus=${sa} paused=${paused} winner=${winner} reveal=${reveal} onRetry=${rematch} />
    </div>
    <${JudgeBar} match=${match} statuses=${[sa, sb]} names=${names} onVote=${vote} voting=${voting} voteErr=${voteErr}
      revote=${revote} setRevote=${setRevote} onRematch=${rematch} />
  </div>`;
}
