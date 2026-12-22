// Past runs and a player that re-streams recorded events with their original timing.
import { html, useState, useEffect, useCallback, useRef } from '../../vendor/preact-htm.js';
import { api } from '../api.js';
import { useEvent } from '../store.js';
import { Button } from '../ui/button.js';
import { AgentArt } from '../ui/art.js';
import { Meter } from '../ui/mana.js';
import { ErrorCard } from '../ui/error-card.js';
import { RunStream, useStickToBottom } from '../ui/run-stream.js';

const KINDS = [['', 'Everything'], ['run', 'Casts'], ['arena', 'Arena turns'], ['experiment', 'Experiment turns']];
const SPEEDS = [['1', '1×'], ['4', '4×'], ['inf', 'Instant']];
const MAX_GAP_MS = 3000; // long silences (model loads) are trimmed so replays don't sit idle
const MINUTE_MS = 60000;
const KIND_WORD = { run: 'Cast', arena: 'Arena turn', experiment: 'Experiment turn' };
// Short runs read in tenths of a second; anything a minute or longer as m:ss.
const mmss = (ms) => {
  if (ms < MINUTE_MS) return `${(ms / 1000).toFixed(1)} s`;
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
const when = (iso) => (iso ? new Date(/Z|\+/.test(iso) ? iso : `${iso}Z`).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');

function Player({ id, entry }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [idx, setIdx] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState('1');
  const wrap = useRef(null);
  const onScroll = useStickToBottom(wrap, idx);

  useEffect(() => {
    let alive = true;
    setData(null); setError(null); setIdx(0); setPlaying(false);
    api.get(`/api/run?id=${encodeURIComponent(id)}`).then((d) => { if (alive) { setData(d); setPlaying(true); } }, (e) => alive && setError(e));
    return () => { alive = false; };
  }, [id]);

  const events = data?.events ?? [];
  useEffect(() => {
    if (!playing || !data) return undefined;
    if (idx >= events.length) { setPlaying(false); return undefined; }
    if (speed === 'inf') { setIdx(events.length); setPlaying(false); return undefined; }
    const prevT = idx ? events[idx - 1].t : 0;
    const wait = Math.min(MAX_GAP_MS, Math.max(0, events[idx].t - prevT)) / Number(speed);
    const timer = setTimeout(() => {
      let j = idx + 1;
      while (j < events.length && events[j].t <= events[idx].t) j++;
      setIdx(j);
    }, wait);
    return () => clearTimeout(timer);
  }, [playing, idx, speed, data]);

  if (error) return html`<${ErrorCard} error=${error} />`;
  if (!data) return html`<p class="sys-note" aria-busy="true">Loading the tape…</p>`;
  const { run } = data;
  const total = events.length ? events[events.length - 1].t : 0;
  const now = idx ? events[idx - 1].t : 0;
  const ended = idx >= events.length;
  const toggle = () => { if (ended) setIdx(0); setPlaying(!playing || ended); };

  return html`<div class="player">
    <div class="player-head">
      <${AgentArt} seed=${entry?.avatar_seed ?? run.avatar_seed ?? run.id} class="avatar" />
      <div class="run-title">
        <h2>${entry?.agent_name ?? run.agent_name ?? run.label ?? 'Unnamed run'}</h2>
        <p class="meta"><code>${run.model}</code> · ${KIND_WORD[run.kind] ?? run.kind} · ${when(run.created_at)} · ${run.status}</p>
      </div>
    </div>
    <div class="player-controls">
      <${Button} variant="gold" icon=${playing ? 'pause' : 'play'} onClick=${toggle}>${playing ? 'Pause' : ended ? 'Play again' : 'Play'}</${Button}>
      <fieldset class="speed">
        <legend class="sr-only">Replay speed</legend>
        ${SPEEDS.map(([v, l]) => html`<label class=${speed === v ? 'is-on' : ''}>
          <input type="radio" name="speed" value=${v} checked=${speed === v} onChange=${() => setSpeed(v)} />${l}</label>`)}
      </fieldset>
      <div class="player-time">
        <${Meter} value=${now} max=${total || 1} label="Replay position" />
        <span>${mmss(now)} / ${mmss(total)}</span>
      </div>
    </div>
    <div class="stream-wrap" aria-live="polite" ref=${wrap} onScroll=${onScroll}>
      <${RunStream} run=${run} events=${events.slice(0, idx)} streaming=${playing && !ended} waiting="Rewinding…" />
    </div>
    <p class="note">Long pauses, like model loads, are trimmed to ${MAX_GAP_MS / 1000} s.</p>
  </div>`;
}

export default function Replays({ query }) {
  const [kind, setKind] = useState('');
  const [runs, setRuns] = useState(null);
  const [error, setError] = useState(null);
  const selected = query.get('run');

  const load = useCallback(() => {
    api.get(`/api/runs?limit=100${kind ? `&kind=${kind}` : ''}`).then((r) => { setRuns(r); setError(null); }, setError);
  }, [kind]);
  useEffect(() => { setRuns(null); load(); }, [kind]);
  useEvent('runs', load);

  return html`<div class="replays-grid">
    <section class="panel replay-list" aria-labelledby="replays-h" aria-busy=${runs ? 'false' : 'true'}>
      <div class="panel-head">
        <h1 id="replays-h">Replays</h1>
        <label class="select">
          <span class="sr-only">Show</span>
          <select value=${kind} onChange=${(e) => setKind(e.currentTarget.value)}>
            ${KINDS.map(([v, l]) => html`<option value=${v}>${l}</option>`)}
          </select>
        </label>
      </div>
      ${error ? html`<${ErrorCard} error=${error} onRetry=${load} />` : null}
      ${runs?.length ? html`<ul class="run-list">
        ${runs.map((r) => html`<li key=${r.id}>
          <a href=${`/replays?run=${encodeURIComponent(r.id)}`} aria-current=${r.id === selected ? 'true' : undefined}>
            <${AgentArt} seed=${r.avatar_seed ?? r.id} class="mini" />
            <span class="recent-what">
              <span>${r.agent_name ?? r.label ?? r.model}</span>
              <small>${r.prompt || KIND_WORD[r.kind] || r.kind}</small>
              <small>${when(r.created_at)} · ${r.status}${r.tok_per_s ? ` · ${r.tok_per_s.toFixed(1)} tok/s` : ''}</small>
            </span>
          </a>
        </li>`)}
      </ul>` : runs ? html`<p class="note">No runs yet. Cast a card on the table and it lands here.</p>` : html`<p class="note">Loading…</p>`}
    </section>
    <section class="panel replay-stage" aria-label="Replay player">
      ${selected ? html`<${Player} id=${selected} entry=${runs?.find((r) => r.id === selected)} />` : html`<div class="first-cast">
        <h2>Pick a run to replay</h2>
        <p>Each run plays back with its original pacing: thinking, tool calls, and every token.</p>
        ${runs?.[0] ? html`<div class="row"><${Button} icon="replay" href=${`/replays?run=${encodeURIComponent(runs[0].id)}`}>Replay the latest</${Button}></div>` : null}
      </div>`}
    </section>
  </div>`;
}
