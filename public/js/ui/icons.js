// One icon set, drawn here: 24-unit grid, 1.75 stroke, round caps. Decorative by default (aria-hidden).
import { html } from '../../vendor/preact-htm.js';

const P = {
  stop: () => html`<rect x="6.5" y="6.5" width="11" height="11" rx="1.5" fill="currentColor" stroke="none" />`,
  play: () => html`<path d="M8 5.5v13l10.5-6.5z" fill="currentColor" stroke-linejoin="round" />`,
  pause: () => html`<path d="M8.5 5.5v13M15.5 5.5v13" stroke-width="2.6" />`,
  cast: () => html`<path d="M12 19V5M6 11l6-6 6 6" /><path d="M5 21h14" />`,
  free: () => html`<path d="M12 3v8M7.2 6.4a7.5 7.5 0 1 0 9.6 0" />`,
  resume: () => html`<path d="M7 5.5v13l11-6.5z" stroke-linejoin="round" />`,
  soundOn: () => html`<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" stroke-linejoin="round" /><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11" />`,
  soundOff: () => html`<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" stroke-linejoin="round" /><path d="M16 9.5l5 5M21 9.5l-5 5" />`,
  close: () => html`<path d="M6 6l12 12M18 6L6 18" />`,
  retry: () => html`<path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3" /><path d="M19.5 4.5v4h-4" />`,
  copy: () => html`<rect x="8.5" y="8.5" width="11" height="11" rx="2" /><path d="M15.5 8.5V6a1.5 1.5 0 0 0-1.5-1.5H6A1.5 1.5 0 0 0 4.5 6v8A1.5 1.5 0 0 0 6 15.5h2.5" />`,
  check: () => html`<path d="M5 12.5l4.5 4.5L19 7.5" />`,
  alert: () => html`<path d="M12 4.5l8.5 15h-17z" stroke-linejoin="round" /><path d="M12 10v4.5M12 17.2v.3" />`,
  keys: () => html`<rect x="3" y="6.5" width="18" height="11" rx="2" /><path d="M7 10.5h.01M11 10.5h.01M15 10.5h.01M8 14h8" />`,
  plus: () => html`<path d="M12 5v14M5 12h14" />`,
  tool: () => html`<path d="M14.5 5.5a4 4 0 0 0-4.9 5.3l-5.1 5.1a1.8 1.8 0 0 0 2.6 2.6l5.1-5.1a4 4 0 0 0 5.3-4.9l-2.4 2.4-2.3-.6-.6-2.3z" stroke-linejoin="round" />`,
  replay: () => html`<path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3" /><path d="M4.5 4.5v4h4" /><path d="M10.5 9.5v5l4-2.5z" fill="currentColor" stroke-linejoin="round" />`,
  chevron: () => html`<path d="M9 6l6 6-6 6" />`,
  lock: () => html`<rect x="5.5" y="10.5" width="13" height="9" rx="2" /><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" />`,
  spark: () => html`<path d="M12 3.5v4M12 16.5v4M3.5 12h4M16.5 12h4M6 6l2.5 2.5M15.5 15.5L18 18M18 6l-2.5 2.5M8.5 15.5L6 18" />`,
};

export function Icon({ name, label, class: cls = '' }) {
  return html`<svg class=${`icon ${cls}`} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75"
    stroke-linecap="round" aria-hidden=${label ? undefined : 'true'} role=${label ? 'img' : undefined} aria-label=${label}
    focusable="false">${P[name]?.()}</svg>`;
}
