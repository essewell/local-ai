// File text with line numbers, and a line diff with folded context. Content is untrusted: text nodes only.
import { html, useState, useMemo } from '../../vendor/preact-htm.js';
import { Icon } from './icons.js';
import { hunks, linesOf } from './sandbox-model.js';

const MIN_GUTTER_CH = 2;
const gutter = (n) => `${Math.max(MIN_GUTTER_CH, String(n).length)}ch`;

export function FileLines({ text, label }) {
  const lines = useMemo(() => linesOf(text), [text]);
  if (!lines.length) return html`<p class="sys-note sb-pad">This file is empty. 0 lines, 0 bytes.</p>`;
  // Line numbers come from a CSS counter, so copying the text never picks them up.
  return html`<ol class="sb-lines" style=${`--gutter:${gutter(lines.length)}`} aria-label=${label}>
    ${lines.map((t) => html`<li><span>${t}</span></li>`)}
  </ol>`;
}

const MARK = { '+': '+', '-': '−', '=': ' ' };
const SAY = { '+': 'Added: ', '-': 'Removed: ', '=': '' };

function Row({ l }) {
  const cls = l.op === '+' ? 'sb-d-add' : l.op === '-' ? 'sb-d-del' : 'sb-d-same';
  return html`<li class=${cls}>
    <span class="sb-ln" data-ln=${l.a ?? ''} aria-hidden="true"></span>
    <span class="sb-ln" data-ln=${l.b ?? ''} aria-hidden="true"></span>
    <span class="sb-mark" aria-hidden="true">${MARK[l.op]}</span>
    <span class="sb-t">${SAY[l.op] ? html`<span class="sr-only">${SAY[l.op]}</span>` : null}${l.t}</span>
  </li>`;
}

export function DiffLines({ ops, label }) {
  const items = useMemo(() => hunks(ops), [ops]);
  const [open, setOpen] = useState(() => new Set());
  const width = useMemo(() => gutter(ops?.length ?? 0), [ops]);
  if (!items.length) return html`<p class="sys-note sb-pad">No lines changed. The write left the file exactly as it was.</p>`;
  return html`<ol class="sb-diff" style=${`--gutter:${width}`} aria-label=${label}>
    ${items.map((it) => {
      if (it.op !== 'gap') return html`<${Row} l=${it} />`;
      if (open.has(it.at)) return it.lines.map((l) => html`<${Row} l=${l} />`);
      const n = it.lines.length;
      return html`<li class="sb-gap">
        <button type="button" onClick=${() => setOpen(new Set(open).add(it.at))}>
          <${Icon} name="chevron" class="sb-gap-chev" />Show ${n} unchanged lines <span class="sb-gap-at">${it.lines[0].b}–${it.lines[n - 1].b}</span>
        </button>
      </li>`;
    })}
  </ol>`;
}
