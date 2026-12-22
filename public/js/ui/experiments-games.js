// Experiment boards: the debate floor, the tic-tac-toe table and the co-write manuscript.
// Model text is untrusted: it only ever becomes text nodes, never markup.
import { html, useState } from '../../vendor/preact-htm.js';
import { AgentArt } from './art.js';
import { RunStream } from './run-stream.js';
import { Button } from './button.js';

const LINES = [[0, 1, 2], [3, 4, 5], [6, 7, 8], [0, 3, 6], [1, 4, 7], [2, 5, 8], [0, 4, 8], [2, 4, 6]];
const SEAT_TONES = ['gold', 'teal', 'bone', 'desk'];
const CELL = 100; // board SVG units per square
const WIN_OVERSHOOT = 0.32; // how far the win stroke runs past the end squares, in squares
const SQUARES = 9;

export const seatTone = (i) => SEAT_TONES[i % SEAT_TONES.length];
export const seatOfTurn = (n, seats) => (n - 1) % Math.max(1, seats);
const paras = (text) => String(text ?? '').trim().split(/\n{2,}/).filter(Boolean);

export const KINDS = {
  debate: { label: 'Debate', blurb: 'Two to four agents argue a motion, answering the last speaker each turn.' },
  tictactoe: { label: 'Tic-tac-toe', blurb: 'Two agents play X and O. The referee voids any move that is not a free square.' },
  cowrite: { label: 'Co-write', blurb: 'Agents trade paragraphs of one short story, saved to the Sandbox at the end.' },
};

// Drawn on the shared 24-unit icon grid, 1.75 stroke, round caps.
const GLYPHS = {
  debate: html`<path d="M4 4.5h9.5A1.5 1.5 0 0 1 15 6v4.5a1.5 1.5 0 0 1-1.5 1.5H8.5l-3 2.5V12H4a1.5 1.5 0 0 1-1.5-1.5V6A1.5 1.5 0 0 1 4 4.5z" stroke-linejoin="round" />
    <path d="M17.5 8.5H20A1.5 1.5 0 0 1 21.5 10v4.5A1.5 1.5 0 0 1 20 16h-1.5v2.5l-3-2.5H11a1.5 1.5 0 0 1-1.5-1.5v-.5" stroke-linejoin="round" />`,
  tictactoe: html`<path d="M9.5 3.5v17M14.5 3.5v17M3.5 9.5h17M3.5 14.5h17" /><path d="M4.8 4.8l3.2 3.2M8 4.8L4.8 8" /><circle cx="17.5" cy="17.5" r="1.9" />`,
  cowrite: html`<path d="M6 3.5h8.5l3.5 3.5v13.5H6z" stroke-linejoin="round" /><path d="M14 3.5V7.5h4" stroke-linejoin="round" /><path d="M9 11.5h6M9 14.5h6M9 17.5h3.5" />`,
};

export function GameGlyph({ kind, class: cls = '' }) {
  return html`<svg class=${`icon ${cls}`} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75"
    stroke-linecap="round" aria-hidden="true" focusable="false">${GLYPHS[kind]}</svg>`;
}

// Why it stopped, in plain words, with the chip tone that matches.
export function outcomeOf(x) {
  const r = x?.result ?? {};
  if (!x) return { label: '', tone: 'quiet' };
  if (x.status === 'running') return { label: 'Live', tone: 'teal', live: true };
  if (x.status === 'failed') return { label: 'Failed', tone: 'danger' };
  if (r.outcome === 'win') return { label: `${r.winner} wins as ${r.mark}`, tone: 'gold' };
  if (r.outcome === 'draw') return { label: "Draw: cat's game", tone: 'quiet' };
  if (x.status === 'stopped' || r.stopReason === 'stopped') return { label: 'You stopped it', tone: 'quiet' };
  if (r.stopReason === 'token cap') return { label: 'Hit the token cap', tone: 'teal' };
  if (r.stopReason === 'turn cap') return { label: 'Played to the turn cap', tone: 'teal' };
  return { label: x.status === 'done' ? 'Finished' : x.status, tone: 'quiet' };
}

export function TurnPips({ turns, max, live }) {
  return html`<span class="xp-pips" aria-hidden="true">
    ${Array.from({ length: max }, (_, i) => html`<i class=${`xp-pip${i < turns ? ' is-done' : ''}${live && i === turns ? ' is-now' : ''}`}
      style=${`transition-delay:${Math.max(0, i - turns + 1) * 30}ms`}></i>`)}
  </span>`;
}

function Speaker({ seat, n, name, seed, sub }) {
  return html`<div class="xp-speaker">
    <${AgentArt} seed=${seed} class="mini" />
    <span><b>${name}</b><small>Turn ${n}${sub ? ` · ${sub}` : ''}</small></span>
  </div>`;
}

function LiveText({ live }) {
  return html`<${RunStream} run=${null} events=${live.events} streaming=${true} waiting=${live.waiting} />`;
}

// ---- debate: speech turns in one column ----
export function Debate({ x, seats, live }) {
  const transcript = x.result?.transcript ?? [];
  const n = seats.length;
  const item = (t, seat, body, isLive) => html`<li key=${isLive ? 'live' : t.n}
    class=${`xp-say tone-${seatTone(seat)}${isLive ? ' is-live' : ''}`}>
    <${Speaker} seat=${seat} n=${t.n} name=${t.name} seed=${seats[seat]?.seed ?? t.agentId} sub=${isLive ? 'speaking' : null} />
    <div class="xp-bubble">${body}</div>
  </li>`;
  return html`<ol class="xp-floor" aria-label="Debate transcript">
    ${transcript.map((t) => {
      const seat = seatOfTurn(t.n, n);
      return item(t, seat, paras(t.text).map((p) => html`<p class="xp-text">${p}</p>`), false);
    })}
    ${live ? item({ n: live.n, name: seats[live.seat]?.name ?? 'Next speaker' }, live.seat, html`<${LiveText} live=${live} />`, true) : null}
    ${!transcript.length && !live ? html`<li class="xp-quiet">The floor is open. Nobody has spoken.</li>` : null}
  </ol>`;
}

// ---- tic-tac-toe: a real 3x3 board that follows the referee's snapshots ----
function winLine(board) {
  return LINES.find(([a, b, c]) => board[a] && board[a] === board[b] && board[a] === board[c]) ?? null;
}

function MarkGlyph({ mark }) {
  return mark === 'X'
    ? html`<g><path d="M23 23l18 18M41 23L23 41" class="xp-ink" />
      <path d="M23 23l18 18" class="xp-stroke" pathLength="1" /><path d="M41 23L23 41" class="xp-stroke xp-stroke-2" pathLength="1" /></g>`
    : html`<g><circle cx="32" cy="32" r="10.5" class="xp-ink" /><circle cx="32" cy="32" r="10.5" class="xp-stroke" pathLength="1" transform="rotate(-90 32 32)" /></g>`;
}

// A mark is a counter: a coin with the double inner rule cards wear, and the glyph stamped on it.
export function Mark({ mark, small = false }) {
  return html`<svg class=${`xp-mark xp-mark-${mark === 'X' ? 'x' : 'o'}${small ? ' is-small' : ''}`} viewBox="0 0 64 64" aria-hidden="true" focusable="false">
    <circle cx="32" cy="32" r="27" class="xp-coin" />
    <circle cx="32" cy="32" r="22.5" class="xp-coin-rule" />
    <${MarkGlyph} mark=${mark} />
  </svg>`;
}

function WinStroke({ line }) {
  const at = (i) => [((i % 3) + 0.5) * CELL, (Math.floor(i / 3) + 0.5) * CELL];
  const [x1, y1] = at(line[0]);
  const [x2, y2] = at(line[2]);
  const len = Math.hypot(x2 - x1, y2 - y1);
  const dx = ((x2 - x1) / len) * CELL * WIN_OVERSHOOT, dy = ((y2 - y1) / len) * CELL * WIN_OVERSHOOT;
  const d = `M${x1 - dx} ${y1 - dy}L${x2 + dx} ${y2 + dy}`;
  return html`<svg class="xp-winline" viewBox=${`0 0 ${CELL * 3} ${CELL * 3}`} aria-hidden="true" focusable="false">
    <path d=${d} class="xp-win-ink" /><path d=${d} class="xp-win-gold" pathLength="1" />
  </svg>`;
}

const talkOf = (text) => String(text ?? '').replace(/MOVE:\s*\S*/gi, '').trim();

export function TicTacToe({ x, seats, live }) {
  const moves = x.result?.transcript ?? [];
  const [view, setView] = useState(null); // null follows the latest move
  const shown = view == null || view >= moves.length ? moves.length - 1 : view;
  const at = moves[shown];
  const board = at?.board ?? Array(SQUARES).fill(null);
  const line = winLine(board);
  const markOf = (seat) => (seat === 0 ? 'X' : 'O');
  const boardLabel = at
    ? `Board after turn ${at.n}${at.foul ? `, which ${at.name} forfeited` : `, ${at.name} took square ${at.move}`}${line ? `. Three in a row for ${board[line[0]]}.` : '.'}`
    : 'Empty board.';

  return html`<div class="xp-ttt">
    <div class="xp-table">
      <div class="xp-board-wrap">
        <ol class="xp-board" aria-label=${boardLabel}>
          ${board.map((c, i) => html`<li class=${`xp-sq${c ? ` has-${c.toLowerCase()}` : ''}${at?.move === i + 1 ? ' is-last' : ''}${line?.includes(i) ? ' is-win' : ''}`}
            aria-label=${`Square ${i + 1}: ${c ?? 'free'}`}>
            ${c ? html`<${Mark} key=${`${c}${i}`} mark=${c} />` : html`<span class="xp-sq-n" aria-hidden="true">${i + 1}</span>`}
          </li>`)}
        </ol>
        ${line ? html`<${WinStroke} key=${line.join('')} line=${line} />` : null}
      </div>
      <div class="xp-board-foot">
        ${at?.foul ? html`<p class="xp-foul-note">Turn ${at.n}: ${at.name} named no free square, so the referee voided it.</p>`
          : at ? html`<p class="note">Turn ${at.n}: ${at.name} took square ${at.move}.</p>`
          : html`<p class="note">Squares are numbered 1 to 9, the way the players see them.</p>`}
        ${view != null && view < moves.length - 1 ? html`<${Button} size="sm" variant="gold-outline" onClick=${() => setView(null)}>Back to the latest move</${Button}>` : null}
      </div>
    </div>
    <div class="xp-log">
      <h2 class="xp-log-h">Moves</h2>
      <ol class="xp-moves" aria-label="Moves, oldest first. Pick one to see the board after it.">
        ${moves.map((m, i) => {
          const seat = seatOfTurn(m.n, seats.length);
          const talk = talkOf(m.text);
          return html`<li key=${m.n}>
            <button type="button" class=${`xp-move tone-${seatTone(seat)}${m.foul ? ' is-foul' : ''}`} aria-pressed=${i === shown ? 'true' : 'false'}
              onClick=${() => setView(i === moves.length - 1 ? null : i)}>
              <${Mark} mark=${m.mark ?? markOf(seat)} small />
              <span class="xp-move-what">
                <span class="xp-move-line"><b>${m.name}</b>${m.foul
                  ? html` <span class="xp-foul">forfeits</span>` : html` takes <b class="xp-sqnum">${m.move}</b>`}<small>turn ${m.n}</small></span>
                ${talk ? html`<span class="xp-talk">${talk}</span>` : null}
              </span>
            </button>
          </li>`;
        })}
        ${live ? html`<li key="live" class=${`xp-move xp-move-live tone-${seatTone(live.seat)}`}>
          <${Mark} mark=${markOf(live.seat)} small />
          <span class="xp-move-what">
            <span class="xp-move-line"><b>${seats[live.seat]?.name ?? 'Next player'}</b> is thinking<small>turn ${live.n}</small></span>
            <span class="xp-talk"><${LiveText} live=${live} /></span>
          </span>
        </li>` : null}
        ${!moves.length && !live ? html`<li class="xp-quiet">No moves yet. X goes first.</li>` : null}
      </ol>
    </div>
  </div>`;
}

// ---- co-write: the story grows paragraph by paragraph, signed in the margin ----
export function CoWrite({ x, seats, live }) {
  const transcript = x.result?.transcript ?? [];
  const docPath = x.result?.docPath;
  const ended = x.status === 'done' || x.status === 'stopped';
  // Paths stay readable in the address bar; each segment is still escaped.
  const href = docPath ? `/sandbox?path=${docPath.split('/').map(encodeURIComponent).join('/')}` : null;
  const saveFailed = ended && x.error_message;
  return html`<article class="xp-ms" aria-label="The story">
    <h2 class="xp-ms-title">${x.config?.topic ?? x.title}</h2>
    ${transcript.map((t) => {
      const seat = seatOfTurn(t.n, seats.length);
      return html`<div key=${t.n} class=${`xp-para tone-${seatTone(seat)}`}>
        <${Speaker} seat=${seat} n=${t.n} name=${t.name} seed=${seats[seat]?.seed ?? t.agentId} />
        <div class="xp-para-body">${paras(t.text).map((p) => html`<p class="xp-text">${p}</p>`)}</div>
      </div>`;
    })}
    ${live ? html`<div key="live" class=${`xp-para is-live tone-${seatTone(live.seat)}`}>
      <${Speaker} seat=${live.seat} n=${live.n} name=${seats[live.seat]?.name ?? 'Next writer'} seed=${seats[live.seat]?.seed} sub="writing" />
      <div class="xp-para-body"><${LiveText} live=${live} /></div>
    </div>` : null}
    ${!transcript.length && !live ? html`<p class="xp-quiet">A blank page. The first writer is up.</p>` : null}
    ${ended && transcript.length ? html`<footer class="xp-saved">
      ${saveFailed ? html`<p class="danger-text">${x.error_message}</p>` : html`<p><b>The End.</b> ${transcript.length} ${transcript.length === 1 ? 'paragraph' : 'paragraphs'}, saved as <code>${docPath}</code>.</p>`}
      ${href && !saveFailed ? html`<${Button} variant="gold-outline" size="sm" href=${href}>Open it in the Sandbox</${Button}>` : null}
    </footer>` : null}
  </article>`;
}
