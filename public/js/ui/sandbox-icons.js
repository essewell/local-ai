// Sandbox-only glyphs, drawn on the same 24-unit grid, 1.75 stroke and round caps as ui/icons.js.
// shortcut: lives here because icons.js is shared; fold these into icons.js P when that file is open for edits.
import { html } from '../../vendor/preact-htm.js';

const P = {
  folder: () => html`<path d="M3.5 7a1.5 1.5 0 0 1 1.5-1.5h4.2l2 2.3H19a1.5 1.5 0 0 1 1.5 1.5v8.2A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5z" stroke-linejoin="round" />`,
  file: () => html`<path d="M6.5 3.5h7.2l4.3 4.3v12.7H6.5z" stroke-linejoin="round" /><path d="M13.5 3.5v4.5H18M9.5 12.5h5M9.5 16h5" />`,
  undo: () => html`<path d="M9 14.5L4.5 10 9 5.5" stroke-linejoin="round" /><path d="M4.5 10h10a5 5 0 0 1 0 10H11" />`,
  fence: () => html`<path d="M12 3.5l7 2.6v5.4c0 4.4-2.9 7.6-7 9-4.1-1.4-7-4.6-7-9V6.1z" stroke-linejoin="round" /><path d="M9 12l2.2 2.2L15.5 10" />`,
  ban: () => html`<circle cx="12" cy="12" r="7.5" /><path d="M6.8 17.2L17.2 6.8" />`,
};

export function SbIcon({ name, class: cls = '' }) {
  return html`<svg class=${`icon ${cls}`} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75"
    stroke-linecap="round" aria-hidden="true" focusable="false">${P[name]?.()}</svg>`;
}
