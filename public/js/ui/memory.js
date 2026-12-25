// "What Bard remembers": lines the person typed or ticked, each one removable.
import { html, useState, useEffect, useCallback, useRef } from '../../vendor/preact-htm.js';
import { api } from '../api.js';
import { useEvent } from '../store.js';
import { Button } from './button.js';
import { ErrorCard } from './error-card.js';

export function MemoryPanel({ agent, chatRunId }) {
  const [lines, setLines] = useState([]);
  const [draft, setDraft] = useState('');
  const [offers, setOffers] = useState(null); // null | 'looking' | string[]
  const [error, setError] = useState(null);

  const asking = useRef(null); // the card and chat that suggestions are wanted for
  asking.current = `${agent.id}:${chatRunId}`;
  const load = useCallback(() => api.get(`/api/memories?agent=${encodeURIComponent(agent.id)}`).then(setLines, setError), [agent.id]);
  useEffect(() => { setLines([]); setDraft(''); setOffers(null); setError(null); load(); }, [agent.id]);
  useEffect(() => { setOffers(null); }, [chatRunId]);
  useEvent('reconnected', load);

  const attempt = async (fn) => {
    setError(null);
    try { await fn(); await load(); } catch (e) { setError(e); }
  };
  const keep = (text) => attempt(async () => {
    await api.post('/api/memories', { agentId: agent.id, text });
    setOffers((o) => (Array.isArray(o) ? o.filter((t) => t !== text) : o));
  });
  const add = (e) => {
    e.preventDefault();
    if (draft.trim()) attempt(async () => { await api.post('/api/memories', { agentId: agent.id, text: draft }); setDraft(''); });
  };
  const look = async () => {
    setOffers('looking'); setError(null);
    const mine = asking.current;
    try {
      const { facts } = await api.post('/api/memories/suggest', { runId: chatRunId });
      if (asking.current === mine) setOffers(facts);
    } catch (e) {
      if (asking.current === mine) { setOffers(null); setError(e); }
    }
  };

  return html`<section class="panel memory" aria-labelledby="memory-h">
    <div class="panel-head"><h2 id="memory-h">What ${agent.name} remembers</h2></div>
    ${lines.length ? html`<ul class="memory-lines">
      ${lines.map((m) => html`<li key=${m.id}><span>${m.text}</span>
        <${Button} size="sm" variant="quiet" aria-label=${`Forget: ${m.text}`} onClick=${() => attempt(() => api.post(`/api/memories/delete?id=${encodeURIComponent(m.id)}`))}>Forget</${Button}></li>`)}
    </ul>` : html`<p class="note">Nothing yet. It only remembers what you save here.</p>`}
    <form class="memory-add" onSubmit=${add}>
      <label class="sr-only" for="memory-new">Something to remember</label>
      <input id="memory-new" value=${draft} maxlength="200" placeholder="You like short answers." onInput=${(e) => setDraft(e.currentTarget.value)} />
      <${Button} size="sm" type="submit" disabled=${!draft.trim()}>Save</${Button}>
    </form>
    ${offers === 'looking' ? html`<p class="note" role="status"><span class="spinner" aria-hidden="true"></span> Reading the chat…</p>`
      : Array.isArray(offers) ? (offers.length ? html`<div class="memory-offers" role="status">
          <p class="note">Keep any of these?</p>
          <ul class="memory-lines">${offers.map((t) => html`<li key=${t}><span>${t}</span><${Button} size="sm" variant="gold-outline" onClick=${() => keep(t)}>Keep</${Button}></li>`)}</ul>
        </div>` : html`<p class="note" role="status">Nothing new worth keeping in that chat.</p>`)
      : chatRunId ? html`<button type="button" class="linkish" onClick=${look}>Suggest some from this chat</button>` : null}
    ${error ? html`<${ErrorCard} error=${error} compact live />` : null}
  </section>`;
}
