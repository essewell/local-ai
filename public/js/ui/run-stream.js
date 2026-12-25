// Renders a run's recorded events. Model output is untrusted: it only ever becomes text nodes.
import { html, useMemo, useRef, useEffect } from '../../vendor/preact-htm.js';
import { Icon } from './icons.js';
import { ErrorCard } from './error-card.js';

const STICK_PX = 120; // keep following the output while the reader is within this distance of the bottom
const PROMPT_PREVIEW_CHARS = 600; // longer prompts collapse so a pasted file doesn't become a 300,000 px element

// Follow new output only while the reader hasn't scrolled away. Returns the onScroll handler for the scrolling element.
export function useStickToBottom(ref, dep) {
  const pinned = useRef(true);
  useEffect(() => {
    const el = ref.current;
    if (el && pinned.current) el.scrollTop = el.scrollHeight;
  }, [dep]);
  return (e) => { const el = e.currentTarget; pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < STICK_PX; };
}

function Task({ prompt }) {
  if (prompt.length <= PROMPT_PREVIEW_CHARS) return html`<p class="task"><span>You</span> <b>${prompt}</b></p>`;
  return html`<div class="task"><span>You</span>
    <details><summary>${prompt.slice(0, PROMPT_PREVIEW_CHARS)}… (${prompt.length.toLocaleString()} chars)</summary><pre>${prompt}</pre></details>
  </div>`;
}

// Fold the event list into display blocks plus the facts the run panel needs.
export function digest(events) {
  const blocks = [];
  let stats = null, final = null, load = null, done = null, error = null, truncated = false;
  const last = () => blocks[blocks.length - 1];
  for (const e of events) {
    const d = e.data ?? {};
    switch (e.type) {
      case 'thinking':
        if (last()?.kind === 'think') last().text += d.text; else blocks.push({ kind: 'think', text: d.text ?? '' });
        break;
      case 'token':
        if (last()?.kind === 'text') last().text += d.text; else blocks.push({ kind: 'text', text: d.text ?? '' });
        break;
      case 'tool_call':
        blocks.push({ kind: 'tool', call: d, result: null });
        break;
      case 'tool_result': {
        const open = [...blocks].reverse().find((b) => b.kind === 'tool' && !b.result && b.call.name === d.name)
          ?? [...blocks].reverse().find((b) => b.kind === 'tool' && !b.result);
        if (open) open.result = d; else blocks.push({ kind: 'tool', call: { name: d.name }, result: d });
        break;
      }
      case 'tool_error': blocks.push({ kind: 'toolerr', text: d.error }); break;
      case 'note': blocks.push({ kind: 'note', text: d.text }); break;
      case 'stats':
        stats = d;
        if (!d.live) { final = d; truncated ||= !!d.truncated; }
        break;
      case 'load': load = d; break;
      case 'error': error = d; break;
      case 'done': done = d; truncated ||= !!d.truncated; break;
      default: break;
    }
  }
  return { blocks, stats, final, load, done, error, truncated };
}

const words = (s) => (s.trim() ? s.trim().split(/\s+/).length : 0);

function argSummary(args) {
  if (args == null) return '';
  if (typeof args === 'string') return args.length > 60 ? `${args.slice(0, 60)}…` : args;
  return Object.entries(args).map(([k, v]) => {
    if (k === 'content' && typeof v === 'string') { const n = v.split('\n').length; return `${n} ${n === 1 ? 'line' : 'lines'}`; }
    const s = typeof v === 'string' ? v : JSON.stringify(v);
    return s.length > 48 ? `${s.slice(0, 48)}…` : s;
  }).join(' · ');
}

function resultSummary(name, r) {
  if (!r) return 'running';
  if (!r.ok) return 'failed';
  const v = r.result ?? {};
  if (name === 'write_file' || name === 'append_file') return `${v.op ?? 'ok'} · +${v.added ?? 0} −${v.removed ?? 0}`;
  if (name === 'read_file' && typeof v.content === 'string') return `ok · ${new TextEncoder().encode(v.content).length} B`;
  if (name === 'roll_dice' && Array.isArray(v.rolls)) return `${v.rolls.join(' + ')} = ${v.total}`;
  if (name === 'list_files') { const n = Array.isArray(v) ? v.length : v.entries?.length; return n != null ? `ok · ${n} entries` : 'ok'; }
  return 'ok';
}

function Diff({ diff }) {
  const ops = diff?.ops ?? [];
  return html`<details class="diff">
    <summary><${Icon} name="chevron" class="chev" />Diff · <span class="add">+${diff?.stats?.added ?? 0}</span> <span class="del">−${diff?.stats?.removed ?? 0}</span></summary>
    <pre>${ops.map((o) => html`<span class=${o.op === '+' ? 'add' : o.op === '-' ? 'del' : 'same'}>${o.op === '=' ? ' ' : o.op} ${o.t}\n</span>`)}</pre>
  </details>`;
}

function ToolRow({ call, result }) {
  const state = !result ? 'pending' : result.ok ? 'ok' : 'bad';
  return html`<div class=${`tool tool-${state}`}>
    <div class="tool-line">
      <span class="tool-ico"><${Icon} name="tool" /></span>
      <code class="tool-name">${call.name ?? '?'}</code>
      <code class="tool-args">${argSummary(call.args)}</code>
      <span class="tool-state">${call.invalid && !result ? 'invalid' : resultSummary(call.name, result)}</span>
    </div>
    ${result && !result.ok && result.error ? html`<p class="tool-err">${result.error}</p>` : null}
    ${result?.diff ? html`<${Diff} diff=${result.diff} />` : null}
  </div>`;
}

function TextBlock({ text, cursor }) {
  const paras = text.replace(/^\n+/, '').split(/\n{2,}/);
  return paras.map((p, i) => html`<p class="out">${p}${cursor && i === paras.length - 1 ? html`<span class="cursor" aria-hidden="true"></span>` : null}</p>`);
}

export function RunStream({ run, events, history = [], streaming, onRetry, onCastAnyway, onResume, onFree, waiting }) {
  const dg = useMemo(() => digest(events), [events]);
  const lastIdx = dg.blocks.length - 1;
  return html`<div class="stream">
    ${history.map((t) => html`<div class="turn" key=${t.id}><${Task} prompt=${t.prompt} />${t.output ? html`<${TextBlock} text=${t.output} />` : null}</div>`)}
    ${run?.prompt ? html`<${Task} prompt=${run.prompt} />` : null}
    ${dg.blocks.map((b, i) => {
      const isLast = i === lastIdx;
      if (b.kind === 'think') {
        return html`<details class="think">
          <summary><${Icon} name="chevron" class="chev" />${streaming && isLast ? 'Thinking…' : `Thought it over · ${words(b.text)} words`}</summary>
          <p>${b.text.trim()}</p>
        </details>`;
      }
      if (b.kind === 'text') return html`<${TextBlock} text=${b.text} cursor=${streaming && isLast} />`;
      if (b.kind === 'tool') return html`<${ToolRow} call=${b.call} result=${b.result} />`;
      if (b.kind === 'toolerr') return html`<div class="tool tool-bad"><div class="tool-line"><span class="tool-ico"><${Icon} name="alert" /></span><span class="tool-name">Malformed tool call</span><span class="tool-args">${b.text}</span></div></div>`;
      return html`<p class="sys-note">${b.text}</p>`;
    })}
    ${streaming && lastIdx < 0 ? html`<p class="sys-note">${waiting ?? 'Waiting for the first token…'}</p>` : null}
    ${dg.truncated ? html`<p class="sys-note sys-warn">It hit the length limit and stopped there. Reply "go on" for the rest.</p>` : null}
    ${dg.error && dg.error.code === 'STOPPED' ? html`<p class="sys-note">Stopped. Everything it said before the stop is kept.</p>` : null}
    ${dg.error && dg.error.code !== 'STOPPED' ? html`<${ErrorCard} error=${dg.error} onRetry=${onRetry} onCastAnyway=${onCastAnyway} onResume=${onResume} onFree=${onFree} />` : null}
  </div>`;
}
