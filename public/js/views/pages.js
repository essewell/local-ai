// Page Maker: say what you want, watch it get written, play with it in a locked preview, ask for changes.
import { html, useState, useEffect, useCallback, useRef } from '../../vendor/preact-htm.js';
import { api } from '../api.js';
import { useEvent } from '../store.js';
import { Button } from '../ui/button.js';
import { ErrorCard } from '../ui/error-card.js';
import { digest } from '../ui/run-stream.js';

const IDEAS = ['A birthday card for Sam with confetti when you click', 'A tiny game where you catch falling potatoes', 'A recipe page for my famous pancakes', 'A countdown to New Year with fireworks'];
const ACTIVE = new Set(['queued', 'running']);
const lines = (text) => (text ? text.split('\n').length : 0);

export default function Pages() {
  const [list, setList] = useState([]);
  const [current, setCurrent] = useState(null); // { id, title, status, text, error }
  const [ask, setAsk] = useState('');
  const [change, setChange] = useState(false);
  const [error, setError] = useState(null);
  const [sending, setSending] = useState(false);
  const [reloads, setReloads] = useState(0);
  const shown = useRef(null);

  const loadList = useCallback(() => api.get('/api/pages').then(setList, setError), []);
  const open = useCallback(async (id) => {
    shown.current = id;
    try {
      const { run, events } = await api.get(`/api/run?id=${encodeURIComponent(id)}`);
      if (shown.current !== id) return;
      const d = digest(events);
      setCurrent({ id, title: run.label, status: run.status, text: run.output || d.blocks.filter((b) => b.kind === 'text').map((b) => b.text).join(''), error: d.error, truncated: d.truncated });
    } catch (e) { setError(e); }
  }, []);

  useEffect(() => { loadList(); }, []);
  useEvent('run', (ev) => {
    if (ev.runId !== shown.current || ev.type !== 'token') return;
    setCurrent((c) => (c?.id === ev.runId ? { ...c, status: 'running', text: c.text + ev.data.text } : c));
  });
  useEvent('runs', (ev) => {
    if (ev.runId === shown.current && !ACTIVE.has(ev.status)) open(ev.runId);
    if (!ACTIVE.has(ev.status)) loadList();
  });
  useEvent('reconnected', () => { loadList(); if (shown.current) open(shown.current); });

  const busy = current && ACTIVE.has(current.status);
  const make = async (e) => {
    e?.preventDefault();
    const prompt = ask.trim();
    if (!prompt || sending || busy) return;
    setSending(true); setError(null);
    try {
      const { runId } = await api.post('/api/pages', { prompt, from: change ? current.id : undefined });
      setAsk(''); setChange(false);
      await open(runId);
    } catch (err) { setError(err); }
    setSending(false);
  };
  const stop = () => api.post(`/api/runs/stop?id=${encodeURIComponent(current.id)}`).catch(setError);
  const fresh = () => { shown.current = null; setCurrent(null); setChange(false); setAsk(''); setError(null); };

  const ready = current && !busy && /<!doctype html|<html[\s>]|<(style|body|div|main|h1)[\s>]/i.test(current.text); // as src/pages.js
  // A page that reloads itself asks from inside its box, which the server refuses; load it again from out here.
  const onFrameLoad = (e) => { if (e.currentTarget.dataset.loaded) setReloads((n) => n + 1); else e.currentTarget.dataset.loaded = '1'; };

  return html`<div class="maker">
    <section class="panel maker-side" aria-labelledby="maker-h">
      <h1 id="maker-h">Page Maker</h1>
      <p class="note">${change ? `What should change about “${current.title}”?` : 'Say what you want and a model on your computer writes you a little web page.'}</p>
      <form class="maker-form" onSubmit=${make}>
        <label class="sr-only" for="page-ask">${change ? 'What should change' : 'What page should it make'}</label>
        <textarea id="page-ask" rows="3" value=${ask} placeholder=${change ? 'Make the background dark and the title bigger' : IDEAS[0]}
          onInput=${(e) => setAsk(e.currentTarget.value)} onKeyDown=${(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) make(e); }}></textarea>
        <div class="row">
          <${Button} type="submit" variant="gold" icon="cast" busy=${sending} disabled=${sending || busy || !ask.trim()}>${change ? 'Change it' : 'Make it'}</${Button}>
          ${change ? html`<${Button} variant="quiet" onClick=${() => setChange(false)}>Never mind</${Button}>` : null}
        </div>
      </form>
      ${error ? html`<${ErrorCard} error=${error} compact live />` : null}
      ${!current ? html`<ul class="maker-ideas" aria-label="Ideas">${IDEAS.map((i) => html`<li><button type="button" onClick=${() => { setAsk(i); document.getElementById('page-ask').focus(); }}>${i}</button></li>`)}</ul>` : null}
      ${list.length ? html`<h2>Your pages</h2>
        <ul class="maker-list">${list.map((p) => html`<li key=${p.id}><button type="button" aria-current=${p.id === current?.id ? 'true' : undefined}
          onClick=${() => { setChange(false); setError(null); open(p.id); }}>${p.title}${p.status !== 'done' ? html`<small>${p.status}</small>` : null}</button></li>`)}</ul>` : null}
    </section>

    <section class="panel maker-stage" aria-label="Preview">
      ${current ? html`<header class="maker-bar">
        <h2>${current.title}</h2>
        ${busy ? html`<${Button} variant="stop" icon="stop" onClick=${stop}>Stop</${Button}>`
          : html`${ready ? html`<${Button} size="sm" onClick=${() => { setChange(true); document.getElementById('page-ask').focus(); }}>Change it</${Button}>` : null}
            <${Button} size="sm" variant="quiet" icon="plus" onClick=${fresh}>New page</${Button}>`}
      </header>` : null}
      ${!current ? html`<div class="maker-empty"><h2>Nothing on the easel</h2><p>Your page appears here. It runs locked in this box: it can't see your files or the app, and web requests from it are blocked.</p></div>`
        : busy ? html`<div class="maker-writing" role="status">
            <p><span class="spinner" aria-hidden="true"></span>${current.text ? `Writing your page, ${lines(current.text)} lines so far…` : 'Getting the model ready…'}</p>
            <pre aria-hidden="true">${current.text.slice(-1200)}</pre>
          </div>`
        : ready ? html`${current.truncated ? html`<p class="sys-note sys-warn">It ran out of room, so the end may be missing. Ask for something simpler.</p>` : null}
            <iframe class="maker-frame" key=${`${current.id}-${reloads}`} onLoad=${onFrameLoad} title=${current.title} sandbox="allow-scripts" referrerpolicy="no-referrer" src=${`/api/page?id=${encodeURIComponent(current.id)}`}></iframe>`
        : current.error && current.error.code !== 'STOPPED' ? html`<${ErrorCard} error=${current.error} />`
        : html`<div class="maker-empty"><p>No page came out of that one. Try asking again.</p></div>`}
    </section>
  </div>`;
}
