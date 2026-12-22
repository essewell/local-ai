// Button variants: gold (the one primary action), ghost (default), stop (danger), quiet (text-weight).
import { html } from '../../vendor/preact-htm.js';
import { Icon } from './icons.js';

export function Button({ variant = 'ghost', size, icon, href, busy, children, class: cls = '', type = 'button', ...rest }) {
  const className = `btn btn-${variant}${size ? ` btn-${size}` : ''}${cls ? ` ${cls}` : ''}`;
  const inner = html`${icon ? html`<${Icon} name=${icon} />` : null}${children}`;
  if (href) return html`<a class=${className} href=${href} ...${rest}>${inner}</a>`;
  return html`<button type=${type} class=${className} aria-busy=${busy ? 'true' : undefined} ...${rest}>${inner}</button>`;
}
