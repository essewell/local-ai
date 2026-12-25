// The shell: top bar, router, global banners, toasts, keyboard shortcuts, sound toggle.
import './migrate.js';
import { html, render, useState, useEffect, useRef, useErrorBoundary } from '../vendor/preact-htm.js';
import { api } from './api.js';
import { connect, useStore } from './store.js';
import { useRoute, navigate, interceptLinks } from './router.js';
import { freeGpu, resumeQueue } from './actions.js';
import { soundEnabled, setSoundEnabled } from './sound.js';
import { Icon } from './ui/icons.js';
import { Button } from './ui/button.js';
import { Toasts } from './ui/toasts.js';
import { ErrorCard } from './ui/error-card.js';
import Table from './views/table.js';
import Agents from './views/agents.js';
import Arena from './views/arena.js';
import Experiments from './views/experiments.js';
import Bench from './views/bench.js';
import Sandbox from './views/sandbox.js';
import Replays from './views/replays.js';
import Setup from './views/setup.js';
import Pages from './views/pages.js';

export const ROUTES = [
  { path: '/', label: 'Table', View: Table },
  { path: '/agents', label: 'Agents', View: Agents },
  { path: '/pages', label: 'Page Maker', View: Pages },
  { path: '/arena', label: 'Arena', View: Arena },
  { path: '/experiments', label: 'Experiments', View: Experiments },
  { path: '/bench', label: 'Bench', View: Bench },
  { path: '/sandbox', label: 'Sandbox', View: Sandbox },
  { path: '/replays', label: 'Replays', View: Replays },
];
const SETUP = { path: '/setup', label: 'Setup', View: Setup };
const routeFor = (path) => (path === SETUP.path ? SETUP : ROUTES.find((r) => r.path === path) ?? (path === '/table' ? ROUTES[0] : null));

function Logo() {
  return html`<a class="logo" href="/" aria-label="SpudDeck, back to the table">
    <svg viewBox="0 0 28 28" aria-hidden="true" focusable="false">
      <rect x="9.5" y="2.5" width="14" height="19" rx="2.5" fill="none" stroke="var(--gold-d)" stroke-width="1.6" />
      <rect x="4.5" y="6.5" width="14" height="19" rx="2.5" fill="var(--s1)" stroke="var(--gold)" stroke-width="1.6" />
      <circle cx="11.5" cy="16" r="2.6" fill="var(--gold)" />
    </svg>
    <span>SpudDeck</span>
  </a>`;
}

function LiveModel() {
  const gpu = useStore((s) => s.gpu);
  const queue = useStore((s) => s.queue);
  const live = useStore((s) => s.live);
  const name = gpu?.budget?.models?.[0]?.name ?? gpu?.loaded?.[0]?.name;
  const running = queue?.current?.phase === 'running';
  const busy = queue?.current && !running;
  return html`<div class="live" aria-live="off">
    <span class=${`dot ${running ? 'is-live' : busy ? 'is-busy' : name ? 'is-loaded' : ''}`} aria-hidden="true"></span>
    ${name ? html`<code>${name}</code>` : html`<span>Nothing loaded</span>`}
    ${running && live?.tps ? html`<span class="live-tps"><b>${live.tps.toFixed(1)}</b> tok/s</span>`
      : busy ? html`<span>${queue.current.phase}…</span>` : name ? html`<span>idle</span>` : null}
  </div>`;
}

function GpuButton() {
  const ram = useStore((s) => s.gpu?.budget?.kind === 'ram');
  const paused = useStore((s) => s.queue?.paused);
  const [busy, setBusy] = useState(false);
  const run = async (fn) => { setBusy(true); await fn(); setBusy(false); };
  if (paused) {
    return html`<${Button} variant="gold-outline" icon="resume" busy=${busy} disabled=${busy} onClick=${() => run(resumeQueue)}>
      ${ram ? 'Memory freed' : 'GPU freed'} — Resume queue</${Button}>`;
  }
  return html`<${Button} variant="gold" icon="free" busy=${busy} disabled=${busy} onClick=${() => run(freeGpu)}>
    ${busy ? 'Freeing…' : ram ? 'Free up memory' : 'Free the GPU'}</${Button}>`;
}

function SoundToggle() {
  const [on, setOn] = useState(soundEnabled);
  return html`<button type="button" class="icon-btn" aria-pressed=${on ? 'true' : 'false'}
    aria-label=${on ? 'Sound on' : 'Sound off'} title=${on ? 'Sound on (click to mute)' : 'Sound off (click for cast and free clicks)'}
    onClick=${() => { setSoundEnabled(!on); setOn(!on); }}><${Icon} name=${on ? 'soundOn' : 'soundOff'} /></button>`;
}

function TopBar({ path, onHelp }) {
  // First run shows only the mark: every other control would lead somewhere that isn't ready yet.
  if (path === SETUP.path) return html`<header class="bar"><${Logo} /></header>`;
  return html`<header class="bar">
    <${Logo} />
    <nav class="tabs" aria-label="Sections">
      ${ROUTES.map((r, i) => html`<a href=${r.path} aria-current=${routeFor(path) === r ? 'page' : undefined}
        aria-keyshortcuts=${String(i + 1)}>${r.label}</a>`)}
    </nav>
    <${LiveModel} />
    <div class="bar-tools">
      <${SoundToggle} />
      <button type="button" class="icon-btn" aria-label="Keyboard shortcuts" aria-keyshortcuts="?" onClick=${onHelp}><${Icon} name="keys" /></button>
    </div>
    <${GpuButton} />
  </header>`;
}

function Banners({ path }) {
  const conn = useStore((s) => s.conn);
  const gpu = useStore((s) => s.gpu);
  const down = gpu?.ollamaOk === false && path !== SETUP.path; // setup has its own Ollama step

  return html`<div class="banners">
    ${conn === 'reconnecting' ? html`<div class="banner banner-teal" role="status">
      <span class="spinner" aria-hidden="true"></span>
      <p><b>Reconnecting to SpudDeck…</b> Live numbers are paused until the server answers again.</p>
    </div>` : null}
    ${down ? html`<div class="banner banner-danger" role="alert">
      <${Icon} name="alert" />
      <p><b>Ollama isn't running.</b> It's the program that runs your models, so nothing can answer until it's open.</p>
      <${Button} size="sm" href="/setup">Fix it</${Button}>
    </div>` : null}
    ${gpu?.gpu && gpu.gpu.ok === false ? html`<div class="banner banner-desk" role="status">
      <${Icon} name="alert" />
      <p><b>No VRAM reading.</b> ${gpu.gpu.error}. The mana pool is blank and fit checks can't warn before a spill.</p>
    </div>` : null}
  </div>`;
}

const SHORTCUTS = [
  ['1 – 7', 'Switch view (Table, Agents, Arena, Experiments, Bench, Sandbox, Replays)'],
  ['/', 'Jump to the prompt'],
  ['Ctrl + Enter', 'Cast the selected card (outside a field, jumps to the prompt first)'],
  ['Esc', 'On the Table, dismiss the overcast prompt or cast error'],
  ['?', 'Show this sheet'],
  ['Esc', 'Close this sheet'],
];

function ShortcutSheet({ dialogRef }) {
  return html`<dialog class="sheet" ref=${dialogRef} aria-labelledby="sheet-h">
    <div class="sheet-head">
      <h2 id="sheet-h">Keyboard</h2>
      <form method="dialog"><button class="icon-btn" aria-label="Close"><${Icon} name="close" /></button></form>
    </div>
    <dl class="keys">
      ${SHORTCUTS.map(([k, v]) => html`<div><dt><kbd>${k}</kbd></dt><dd>${v}</dd></div>`)}
    </dl>
    <p class="note">Everything else is a Tab away. Shortcuts wait while you're typing in a field.</p>
  </dialog>`;
}

function ViewFrame({ route, query }) {
  const [error, reset] = useErrorBoundary((e) => console.error(e));
  if (error) {
    return html`<section class="panel view-crash"><${ErrorCard} error=${{ code: 'INTERNAL', message: `This view crashed: ${error.message}` }} onRetry=${reset} /></section>`;
  }
  const { View } = route;
  return html`<${View} query=${query} />`;
}

function NotFound() {
  return html`<section class="panel stub"><h1>No table here</h1><p class="note">That address isn't a view. <a href="/">Back to the table</a>.</p></section>`;
}

const isField = (el) => el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));

function App() {
  const { path, query } = useRoute();
  const route = routeFor(path);
  const sheet = useRef(null);
  const main = useRef(null);
  const first = useRef(true);

  // A computer that has never been set up starts at setup instead of an empty table.
  useEffect(() => { api.get('/api/setup').then((s) => { if (s.needed && location.pathname !== '/setup') navigate('/setup'); }, () => {}); }, []);

  useEffect(() => {
    document.title = route && route.path !== '/' ? `${route.label} · SpudDeck` : 'SpudDeck';
    if (first.current) { first.current = false; return; }
    main.current?.focus({ preventScroll: true });
  }, [path]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.altKey && !isField(e.target) && !sheet.current?.open) {
        const prompt = document.getElementById('prompt');
        if (!prompt) return;
        e.preventDefault();
        prompt.focus();
        if (prompt.value.trim()) prompt.form?.requestSubmit();
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey || isField(e.target) || sheet.current?.open) return;
      if (location.pathname === SETUP.path) return;
      if (e.key >= '1' && e.key <= String(ROUTES.length)) { e.preventDefault(); navigate(ROUTES[Number(e.key) - 1].path); }
      else if (e.key === '/') {
        e.preventDefault();
        if (location.pathname !== '/') navigate('/');
        setTimeout(() => document.getElementById('prompt')?.focus(), 30);
      } else if (e.key === '?') { e.preventDefault(); sheet.current?.showModal(); }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  return html`<div class="app">
    <a class="skip" href="#main">Skip to the table</a>
    <${TopBar} path=${path} onHelp=${() => sheet.current?.showModal()} />
    <${Banners} path=${path} />
    <main id="main" class="view" tabindex="-1" ref=${main}>
      ${route ? html`<${ViewFrame} key=${route.path} route=${route} query=${query} />` : html`<${NotFound} />`}
    </main>
    <${Toasts} />
    <${ShortcutSheet} dialogRef=${sheet} />
  </div>`;
}

// Decorative animation pauses while the tab is hidden.
const syncHidden = () => document.documentElement.toggleAttribute('data-hidden', document.hidden);
document.addEventListener('visibilitychange', syncHidden);
syncHidden();

interceptLinks();
connect();
render(html`<${App} />`, document.getElementById('root'));
