// History-API router: real links, intercepted clicks, back/forward.
import { useState, useEffect } from '../vendor/preact-htm.js';

const EVT = 'lai:route';
const here = () => ({ path: location.pathname, query: new URLSearchParams(location.search) });

export function navigate(to, { replace = false } = {}) {
  if (to === location.pathname + location.search) return;
  history[replace ? 'replaceState' : 'pushState'](null, '', to);
  window.dispatchEvent(new Event(EVT));
}

export function useRoute() {
  const [loc, setLoc] = useState(here);
  useEffect(() => {
    const update = () => setLoc(here());
    window.addEventListener('popstate', update);
    window.addEventListener(EVT, update);
    return () => { window.removeEventListener('popstate', update); window.removeEventListener(EVT, update); };
  }, []);
  return loc;
}

// Same-origin links become client navigations; modified clicks keep browser behaviour.
export function interceptLinks(root = document) {
  root.addEventListener('click', (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = e.target.closest?.('a[href]');
    if (!a || a.target || a.hasAttribute('download')) return;
    const href = a.getAttribute('href');
    if (!href.startsWith('/') || href.startsWith('//') || href.startsWith('/api/')) return;
    e.preventDefault();
    navigate(href);
  });
}
