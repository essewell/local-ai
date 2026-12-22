// Arena standings (by agent and by model) and the match history list. Data comes from GET /api/arena.
import { html, useState } from '../../vendor/preact-htm.js';
import { AgentArt } from './art.js';
import { ErrorCard } from './error-card.js';

const POINTS_WIN = 2;
const POINTS_TIE = 1;
const TASK_PREVIEW_CHARS = 90;
const VIEWS = [['agents', 'By agent'], ['models', 'By model']];

export const when = (iso) => (iso ? new Date(/Z|\+/.test(iso) ? iso : `${iso}Z`).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');
export const clip = (s, n) => (s && s.length > n ? `${s.slice(0, n).trimEnd()}…` : s ?? '');
const RUN_BAD = new Set(['failed', 'stopped', 'interrupted']);

// One plain-words result per match, used by the history list and the match header.
export function matchResult(m) {
  const aName = m.a_name ?? 'Side A', bName = m.b_name ?? 'Side B';
  if (m.status === 'failed') return { label: 'Failed', tone: 'danger' };
  if (m.status === 'stopped') return { label: 'Stopped', tone: 'quiet' };
  // A side that failed or was cut by a restart leaves no contest, whatever the match row still says.
  if ((m.status === 'running' || m.status === 'voting') && (RUN_BAD.has(m.a_status) || RUN_BAD.has(m.b_status))) return { label: 'No contest', tone: 'danger' };
  if (m.status === 'running') return { label: 'Live', tone: 'teal' };
  if (m.status === 'voting') return { label: 'Your vote', tone: 'gold' };
  if (m.winner === 'tie') return { label: 'Tie', tone: 'quiet' };
  if (m.winner === 'a') return { label: `${aName} won`, tone: 'quiet', side: 'a' };
  if (m.winner === 'b') return { label: `${bName} won`, tone: 'quiet', side: 'b' };
  return { label: m.status, tone: 'quiet' };
}

export function Standings({ standings, agentsById, error, onRetry }) {
  const [by, setBy] = useState('agents');
  const rows = standings?.[by] ?? [];
  const judged = standings ? Math.round(standings.agents.reduce((n, r) => n + r.gp, 0) / 2) : 0;
  const top = rows[0]?.pts ?? 0;
  return html`<section class="panel standings" aria-labelledby="standings-h" aria-busy=${standings || error ? 'false' : 'true'}>
    <div class="panel-head">
      <h2 id="standings-h">Standings</h2>
      <fieldset class="speed standings-by">
        <legend class="sr-only">Group the standings</legend>
        ${VIEWS.map(([v, l]) => html`<label class=${by === v ? 'is-on' : ''}>
          <input type="radio" name="standings-by" value=${v} checked=${by === v} onChange=${() => setBy(v)} />${l}</label>`)}
      </fieldset>
    </div>
    <p class="sub">${POINTS_WIN} points a win · ${POINTS_TIE} a tie${judged ? ` · ${judged} ${judged === 1 ? 'match' : 'matches'} judged` : ''}</p>
    ${error ? html`<${ErrorCard} error=${error} onRetry=${onRetry} compact />` : null}
    ${rows.length ? html`<div class="standings-scroll"><table class="score">
      <caption class="sr-only">Arena standings ${by === 'agents' ? 'by agent' : 'by model'}: wins, ties, losses and points</caption>
      <thead><tr>
        <th scope="col" class="num">#</th>
        <th scope="col">${by === 'agents' ? 'Agent' : 'Model'}</th>
        <th scope="col" class="num"><abbr title="Wins">W</abbr></th>
        <th scope="col" class="num"><abbr title="Ties">T</abbr></th>
        <th scope="col" class="num"><abbr title="Losses">L</abbr></th>
        <th scope="col" class="num">Pts</th>
      </tr></thead>
      <tbody>
        ${rows.map((r, i) => {
          const agent = by === 'agents' ? agentsById.get(r.key) : null;
          return html`<tr key=${`${by}-${r.key}`} class=${r.pts === top && top > 0 ? 'is-lead' : ''}>
            <td class="num rank">${i + 1}</td>
            <th scope="row" class="who"><span class="who-in">
              ${by === 'agents' ? html`<${AgentArt} seed=${agent?.avatar_seed ?? r.key ?? r.name} class="mini" />` : null}
              ${by === 'agents' ? html`<span>${r.name}</span>` : html`<code>${r.name}</code>`}
            </span></th>
            <td class="num">${r.w}</td><td class="num">${r.t}</td><td class="num">${r.l}</td>
            <td class="num pts">${r.pts}</td>
          </tr>`;
        })}
      </tbody>
    </table></div>`
      : standings ? html`<p class="note">No votes yet. Judge a match and the winner gets on the board.</p>`
      : error ? null : html`<p class="note">Tallying…</p>`}
  </section>`;
}

export function History({ matches, currentId, error }) {
  return html`<section class="panel history" aria-labelledby="history-h" aria-busy=${matches || error ? 'false' : 'true'}>
    <div class="panel-head"><h2 id="history-h">Matches</h2>${matches?.length ? html`<span class="count">${matches.length}</span>` : null}</div>
    ${matches?.length ? html`<ol class="match-list">
      ${matches.map((m) => {
        const res = matchResult(m);
        const chip = res.side ? `${res.side.toUpperCase()} won` : res.label;
        const name = (side) => html`<span class=${`contender${res.side === side ? ' is-won' : res.side ? ' is-out' : ''}`}>
          <${AgentArt} seed=${m[`${side}_seed`] ?? m[`${side}_agent_id`] ?? m.id} class="mini" />
          <i class="contender-side">${side.toUpperCase()}</i><span class="contender-name">${m[`${side}_name`] ?? 'Retired agent'}</span></span>`;
        return html`<li key=${m.id} class=${m.id === currentId ? 'is-current' : ''}>
          <a class="match-link" href=${`/arena?match=${encodeURIComponent(m.id)}`} aria-current=${m.id === currentId ? 'true' : undefined}
            aria-label=${`${m.a_name ?? 'Retired agent'} versus ${m.b_name ?? 'Retired agent'}, ${res.label}, ${when(m.created_at)}. ${clip(m.task, TASK_PREVIEW_CHARS)}`}>
            <span class="match-who" aria-hidden="true">${name('a')}${name('b')}</span>
            <span class=${`result result-${res.tone}`} aria-hidden="true">${chip}</span>
            <span class="match-what" aria-hidden="true">
              <small>${clip(m.task, TASK_PREVIEW_CHARS)}</small>
              <small>${when(m.created_at)}</small>
            </span>
          </a>
          <span class="match-replays">
            <a class="replay-link" href=${`/replays?run=${encodeURIComponent(m.a_run_id)}`} aria-label=${`Replay side A, ${m.a_name ?? 'agent'}`}>Replay A</a>
            <a class="replay-link" href=${`/replays?run=${encodeURIComponent(m.b_run_id)}`} aria-label=${`Replay side B, ${m.b_name ?? 'agent'}`}>Replay B</a>
          </span>
        </li>`;
      })}
    </ol>` : matches ? html`<p class="note">No matches yet. Every match lands here with a replay for each side.</p>`
      : error ? html`<p class="note">History is unavailable until the server answers.</p>` : html`<p class="note">Loading…</p>`}
  </section>`;
}
