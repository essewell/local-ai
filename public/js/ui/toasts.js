// Transient results and SSE warnings, bottom-right, announced politely.
import { html } from '../../vendor/preact-htm.js';
import { useStore, dismissToast } from '../store.js';
import { Icon } from './icons.js';

export function Toasts() {
  const toasts = useStore((s) => s.toasts);
  return html`<div class="toasts" role="status" aria-live="polite">
    ${toasts.map((t) => html`<div key=${t.id} class=${`toast toast-${t.tone}`}>
      <span class="toast-ico"><${Icon} name=${t.tone === 'danger' ? 'alert' : t.tone === 'ok' ? 'check' : 'spark'} /></span>
      <div class="toast-body"><strong>${t.title}</strong>${t.body ? html`<p>${t.body}</p>` : null}</div>
      <button type="button" class="icon-btn" aria-label="Dismiss" onClick=${() => dismissToast(t.id)}><${Icon} name="close" /></button>
    </div>`)}
  </div>`;
}
