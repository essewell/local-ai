// Experiment setup: pick the game, seat the players in order, set the topic and the caps, deal them in.
import { html, useState, useMemo } from '../../vendor/preact-htm.js';
import { api } from '../api.js';
import { useStore, useFit } from '../store.js';
import { resumeQueue } from '../actions.js';
import { play } from '../sound.js';
import { AgentArt } from './art.js';
import { CostPips, gb } from './mana.js';
import { Button } from './button.js';
import { ErrorCard } from './error-card.js';
import { Icon } from './icons.js';
import { GameGlyph, KINDS, seatTone } from './experiments-games.js';

// Mirrors the server's clamps in src/experiments.js and config.js (not exposed over the API yet).
export const CAPS = {
  turns: { min: 2, max: 40, def: 12, defTtt: 9 },
  tokens: { min: 500, max: 60_000, def: 12_000, step: 500 },
};
const MIN_SEATS = 2;
const MAX_SEATS = 4;
const TTT_SEATS = 2;
const fmt = new Intl.NumberFormat();
const clamp = (v, { min, max }, d) => { const n = Math.round(Number(v)); return Number.isFinite(n) && String(v).trim() !== '' ? Math.min(Math.max(n, min), max) : d; };

const TOPICS = {
  debate: [
    'Is a hot dog a sandwich?',
    'Pineapple belongs on pizza.',
    'A 12 GB card is all anyone needs.',
    'The Zamboni driver is the most important person at the rink.',
    'Cats would make better goalies than dogs.',
  ],
  cowrite: [
    'The Last Zamboni',
    'The Model Who Ran Out of Context',
    'A Dragon Rents the Spare Room',
    'Night Shift at the Lighthouse',
    'The Overclocked Toaster',
  ],
};

function SeatCard({ agent, seat, full, kind, onToggle }) {
  const fitEntry = useFit(agent.model, agent.num_ctx);
  const fit = fitEntry?.fit;
  const missing = fitEntry?.error?.code === 'MODEL_MISSING';
  const chosen = seat >= 0;
  const disabled = missing || (!chosen && full);
  const badge = kind === 'tictactoe' ? (seat === 0 ? 'X' : 'O') : String(seat + 1);
  const state = missing ? 'not installed' : fit?.fits === false ? `spills ${gb(fit.spillMiB)} GB` : fit ? `${fit.source === 'measured' ? '' : '~'}${gb(fit.needMiB)} GB` : 'checking cost';
  return html`<li class=${`xp-seat${chosen ? ` is-chosen tone-${seatTone(seat)}` : ''}${fit?.fits === false ? ' is-unaffordable' : ''}`}>
    <button type="button" class="xp-seat-btn" aria-pressed=${chosen ? 'true' : 'false'} disabled=${disabled}
      aria-label=${`${agent.name}, ${agent.model}, ${state}${chosen ? `, seat ${seat + 1}` : ''}`} onClick=${() => onToggle(agent.id)}>
      <${AgentArt} seed=${agent.avatar_seed} class="xp-seat-art" />
      <span class="xp-seat-what">
        <b>${agent.name}</b>
        <code>${agent.model}</code>
        <span class="xp-seat-cost">${fit ? html`<${CostPips} needMiB=${fit.needMiB} availableMiB=${fit.availableMiB} />` : null}<small class=${fit?.fits === false || missing ? 'danger-text' : ''}>${state}</small></span>
      </span>
      ${chosen ? html`<span class="xp-seat-badge" aria-hidden="true">${badge}</span>` : null}
    </button>
  </li>`;
}

function CapField({ id, label, unit, cap, value, setValue, note, setNote }) {
  const settle = () => {
    const n = clamp(value, cap, null);
    if (n == null) { setValue(String(cap.def)); setNote(`Empty, so back to ${fmt.format(cap.def)}.`); return; }
    if (String(n) !== String(value).trim()) setNote(`Clamped to ${fmt.format(n)}, the ${n === cap.max ? 'hard ceiling' : 'floor'}.`);
    else setNote(null);
    setValue(String(n));
  };
  return html`<div class="xp-cap">
    <label for=${id}>${label}</label>
    <div class="xp-cap-in">
      <input id=${id} type="number" inputmode="numeric" min=${cap.min} max=${cap.max} step=${cap.step ?? 1} value=${value}
        aria-describedby=${`${id}-range`} onInput=${(e) => { setValue(e.currentTarget.value); setNote(null); }} onBlur=${settle} />
      <span>${unit}</span>
    </div>
    <small id=${`${id}-range`} class=${note ? 'xp-cap-note' : ''}>${note ?? `${fmt.format(cap.min)} to ${fmt.format(cap.max)}`}</small>
  </div>`;
}

export function Setup({ agents, agentsErr, onRetryAgents, onStarted }) {
  const paused = useStore((s) => s.queue?.paused);
  const fits = useStore((s) => s.fits);
  const [kind, setKind] = useState('debate');
  const [seats, setSeats] = useState([]);
  const [topics, setTopics] = useState({ debate: '', cowrite: '' });
  const [turns, setTurns] = useState(String(CAPS.turns.def));
  const [turnsTouched, setTurnsTouched] = useState(false);
  const [tokens, setTokens] = useState(String(CAPS.tokens.def));
  const [turnsNote, setTurnsNote] = useState(null);
  const [tokensNote, setTokensNote] = useState(null);
  const [allowSpill, setAllowSpill] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [dealt, setDealt] = useState(0);

  const maxSeats = kind === 'tictactoe' ? TTT_SEATS : MAX_SEATS;
  const byId = useMemo(() => new Map((agents ?? []).map((a) => [a.id, a])), [agents]);
  const chosen = seats.map((id) => byId.get(id)).filter(Boolean);
  const models = new Set(chosen.map((a) => a.model));
  const spills = chosen.filter((a) => fits[`${a.model}@${a.num_ctx}`]?.fit?.fits === false);
  const topic = topics[kind] ?? '';

  const pickKind = (k) => {
    setKind(k); setError(null);
    if (k === 'tictactoe') setSeats((s) => s.slice(0, TTT_SEATS));
    if (!turnsTouched) setTurns(String(k === 'tictactoe' ? CAPS.turns.defTtt : CAPS.turns.def));
  };
  const toggle = (id) => {
    setError(null);
    setSeats((s) => (s.includes(id) ? s.filter((x) => x !== id) : s.length < maxSeats ? [...s, id] : s));
  };
  const deal = () => {
    const list = TOPICS[kind];
    const next = list[(dealt + 1) % list.length];
    setDealt(dealt + 1);
    setTopics((t) => ({ ...t, [kind]: next }));
    setError(null);
  };

  const reason = seats.length < MIN_SEATS ? (kind === 'tictactoe' ? 'Seat two players.' : 'Seat at least two agents.') : null;

  const start = async () => {
    const ttt = kind === 'tictactoe';
    let msg = null;
    if (seats.length < MIN_SEATS) msg = ttt ? 'Seat two players: X goes first, O second.' : 'Seat at least two players. Click their cards in speaking order.';
    else if (!ttt && !topic.trim()) msg = kind === 'debate' ? 'Give them a motion to argue, or deal one.' : 'Give the story a title, or deal one.';
    if (msg) { setError({ code: 'INVALID', message: msg }); return; }
    const maxTurns = clamp(turns, CAPS.turns, CAPS.turns.def);
    const maxTokens = clamp(tokens, CAPS.tokens, CAPS.tokens.def);
    setTurns(String(maxTurns)); setTokens(String(maxTokens));
    setBusy(true); setError(null);
    try {
      const { id } = await api.post('/api/experiments', {
        kind, agentIds: seats, topic: ttt ? undefined : topic.trim(), maxTurns, maxTokens, allowSpill: allowSpill && spills.length > 0,
      });
      play('cast');
      onStarted(id);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  const onSubmit = (e) => { e.preventDefault(); start(); };
  const onKey = (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); start(); } };
  const label = { debate: 'Start the debate', tictactoe: 'Start the match', cowrite: 'Start writing' }[kind];

  return html`<form class="panel xp-setup" aria-labelledby="xp-setup-h" onSubmit=${onSubmit} onKeyDown=${onKey} novalidate>
    <div class="panel-head"><h2 id="xp-setup-h">Deal a game</h2></div>

    <fieldset class="xp-kinds">
      <legend class="xp-legend">Game</legend>
      ${Object.entries(KINDS).map(([k, m]) => html`<label class=${`xp-kind${kind === k ? ' is-on' : ''}`}>
        <input type="radio" name="xp-kind" value=${k} checked=${kind === k} onChange=${() => pickKind(k)} />
        <${GameGlyph} kind=${k} />
        <b>${m.label}</b>
      </label>`)}
      <p class="xp-kind-blurb">${KINDS[kind].blurb}</p>
    </fieldset>

    <fieldset class="xp-seats">
      <legend class="xp-legend">Players <small>${kind === 'tictactoe'
        ? `${seats.length} of 2 seated · first pick plays X`
        : `${seats.length} of ${MIN_SEATS} to ${MAX_SEATS} seated · picked order is turn order`}</small></legend>
      ${agentsErr ? html`<${ErrorCard} error=${agentsErr} compact onRetry=${onRetryAgents} />`
        : !agents ? html`<ul class="xp-seat-list">${[0, 1, 2, 3].map(() => html`<li class="xp-seat xp-seat-ghost" aria-hidden="true"></li>`)}</ul>`
        : !agents.length ? html`<div class="xp-empty-seats">
            <p class="note">No agents to seat yet. Make two and come back to pit them against each other.</p>
            <${Button} size="sm" icon="plus" href="/agents">Make an agent</${Button}>
          </div>`
        : html`<ul class="xp-seat-list">
            ${agents.map((a) => html`<${SeatCard} key=${a.id} agent=${a} seat=${seats.indexOf(a.id)} full=${seats.length >= maxSeats} kind=${kind} onToggle=${toggle} />`)}
          </ul>`}
      ${models.size > 1 ? html`<p class="xp-hint-line"><${Icon} name="spark" />Mixed models: the GPU swaps between turns, so each turn waits for a load.</p>` : null}
      ${spills.length ? html`<div class="xp-spill">
        <p><b class="danger-text">${spills.map((a) => a.name).join(' and ')} ${spills.length === 1 ? "doesn't" : "don't"} fit in the pool.</b> Without permission the first such turn fails.</p>
        <label class="xp-check"><input type="checkbox" checked=${allowSpill} onChange=${(e) => setAllowSpill(e.currentTarget.checked)} />Let them spill to system RAM (slow)</label>
      </div>` : null}
    </fieldset>

    ${kind !== 'tictactoe' ? html`<div class="xp-topic">
      <div class="xp-topic-head">
        <label class="xp-legend" for="xp-topic">${kind === 'debate' ? 'Motion' : 'Story title'}</label>
        <${Button} size="sm" variant="quiet" icon="spark" onClick=${deal}>Deal one</${Button}>
      </div>
      <textarea id="xp-topic" rows="2" maxlength="400" value=${topic} placeholder=${`e.g. ${TOPICS[kind][0]}`}
        onInput=${(e) => { const v = e.currentTarget.value; setTopics((t) => ({ ...t, [kind]: v })); if (error) setError(null); }}></textarea>
    </div>` : null}

    <div class="xp-caps">
      <${CapField} id="xp-turns" label="Turn cap" unit="turns" cap=${CAPS.turns} value=${turns}
        setValue=${(v) => { setTurns(v); setTurnsTouched(true); }} note=${turnsNote} setNote=${setTurnsNote} />
      <${CapField} id="xp-tokens" label="Token cap" unit="tokens" cap=${CAPS.tokens} value=${tokens}
        setValue=${setTokens} note=${tokensNote} setNote=${setTokensNote} />
    </div>
    <p class="xp-fine">Whichever cap is hit first ends it. Each turn writes at most about 320 tokens.</p>

    ${paused && !error ? html`<div class="cast-note">
      <p>The GPU is freed for gaming. A new game waits until you resume the queue.</p>
      <${Button} size="sm" icon="resume" onClick=${resumeQueue}>Resume queue</${Button}>
    </div>` : null}
    ${error ? html`<${ErrorCard} error=${error} live compact onRetry=${error.code === 'INVALID' ? undefined : start}
      onResume=${async () => { if (await resumeQueue()) start(); }} />` : null}

    <div class="xp-go">
      ${reason ? html`<p class="xp-why" id="xp-why">${reason}</p>` : null}
      <${Button} type="submit" variant="gold" icon="cast" busy=${busy} disabled=${busy || !!reason} aria-describedby=${reason ? 'xp-why' : undefined}>${busy ? 'Dealing…' : label}</${Button}>
      <span class="hint"><kbd>Ctrl</kbd> + <kbd>Enter</kbd></span>
    </div>
  </form>`;
}
