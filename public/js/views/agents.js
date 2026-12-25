// The deck builder: the roster of agent cards, and an editor that prices the card live against the 12 GB pool.
import { html, useState, useEffect, useMemo, useCallback, useRef } from '../../vendor/preact-htm.js';
import { api } from '../api.js';
import { useStore, useEvent, useFit, toast } from '../store.js';
import { navigate } from '../router.js';
import { Icon } from '../ui/icons.js';
import { Button } from '../ui/button.js';
import { Card, ctxK, toolsOf } from '../ui/card.js';
import { gb } from '../ui/mana.js';
import { ErrorCard } from '../ui/error-card.js';
import { FitPreview, CtxPicker } from '../ui/agents-fit.js';

const SELECTED_KEY = 'spuddeck:selected-agent'; // the Table reads this on mount to pick its card
const NEW = 'new';
const LIMITS = { name: 40, tagline: 80, personality: 1200 }; // mirrors src/agents.js
const FIELDS = new Set(['name', 'tagline', 'personality', 'model', 'tools', 'temperature']);
const DEFAULT_CTX = 8192;
const TEMP = { min: 0, max: 2, step: 0.05, resting: 0.8 };
const TEMP_MOODS = [[0.35, 'Precise'], [0.85, 'Balanced'], [1.3, 'Playful'], [Infinity, 'Chaotic']];
const FLIP_MS = 620; // --dur-3: the art swaps when the card is edge-on, halfway through
const SEED_LEN = 8;
const GHOST_CARDS = 6;
const TOOL_HELP = {
  list_files: 'See what is in the workspace',
  read_file: 'Read a workspace file',
  write_file: 'Create or overwrite a file. You can undo it.',
  append_file: 'Add to the end of a file',
  roll_dice: 'Roll real dice, up to 20 at a time',
  calculate: 'Do sums exactly',
  what_time: "Check today's date and time",
};

const newSeed = () => crypto.randomUUID().replaceAll('-', '').slice(0, SEED_LEN);
const toDraft = (a) => ({ name: a.name, tagline: a.tagline ?? '', personality: a.personality, model: a.model, num_ctx: a.num_ctx,
  tools: toolsOf(a), temperature: a.temperature ?? null, avatar_seed: a.avatar_seed });
const blank = (model = '') => ({ name: '', tagline: '', personality: '', model, num_ctx: DEFAULT_CTX, tools: [], temperature: null, avatar_seed: newSeed() });
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const capsOf = (m) => (m?.capabilities ?? []).filter((c) => c !== 'completion');
// Unknown capabilities (Ollama's show failed) don't block tools; only a known list without "tools" does.
const canUseTools = (m) => !m || !m.capabilities.length || m.capabilities.includes('tools');
const mood = (t) => TEMP_MOODS.find(([max]) => t < max)[1];
// Server validation messages start with the field name ("name can't be empty."); route them to that field.
const fieldOf = (e) => (e?.code === 'INVALID' ? e.message.match(/^(\w+)\b/)?.[1] : null);
const sentence = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const described = (id, error, hint) => (error ? `${id}-err` : hint ? `${id}-hint` : undefined);

// ---- roster ----
function RosterCard({ agent, selected, onGpu, onSelect }) {
  const fitEntry = useFit(agent.model, agent.num_ctx);
  return html`<${Card} agent=${agent} fitEntry=${fitEntry} selected=${selected} onGpu=${onGpu} onSelect=${onSelect} />`;
}

function Roster({ agents, error, onRetry, selectedId, draft, loadedNames, onSelect, onNew }) {
  const n = agents?.length ?? 0;
  const drafting = selectedId === NEW;
  return html`<section class="panel roster" aria-labelledby="roster-h" aria-busy=${agents ? 'false' : 'true'}>
    <div class="panel-head roster-head">
      <h1 id="roster-h">Your deck</h1>
      <span class="sub">${n ? `${n} ${n === 1 ? 'card' : 'cards'} · cost in GB of memory · ~ means estimated` : ''}</span>
      <${Button} icon="plus" onClick=${onNew} disabled=${drafting}>New agent</${Button}>
    </div>
    ${error ? html`<${ErrorCard} error=${error} onRetry=${onRetry} />` : null}
    ${!agents && !error ? html`<ul class="deck-grid">${Array.from({ length: GHOST_CARDS }, () => html`<li class="card card-ghost" aria-hidden="true"></li>`)}</ul>`
      : html`<ul class="deck-grid">
        ${(agents ?? []).map((a) => html`<${RosterCard} key=${a.id} agent=${a} selected=${a.id === selectedId}
          onGpu=${loadedNames.has(a.model)} onSelect=${() => onSelect(a.id)} />`)}
        ${drafting ? html`<li class="card card-draft is-selected" key="draft">
          <span class="draft-mark" aria-hidden="true"><${Icon} name="plus" /></span>
          <h3 class="card-name">${draft?.name || 'New card'}</h3>
          <p class="card-flavor">Unsaved draft. Add it to your deck to play it.</p>
        </li>` : null}
      </ul>`}
    ${agents && !n && !error ? html`<div class="hand-empty roster-empty">
      <h3>An empty deck</h3>
      <p class="note">Every agent is a card: a personality, a model and a context size, priced in memory before you keep it.
        Fill in the draft beside this to deal your first one.</p>
    </div>` : null}
  </section>`;
}

// ---- editor pieces ----
function Field({ id, label, error, hint, count, max, children }) {
  return html`<div class=${`field${error ? ' has-error' : ''}`}>
    <div class="field-top">
      <label for=${id}>${label}</label>
      ${max ? html`<span class=${`field-count${count >= max ? ' is-full' : ''}`} aria-hidden="true">${count} / ${max}</span>` : null}
    </div>
    ${children}
    ${error ? html`<p class="field-err" id=${`${id}-err`}><${Icon} name="alert" />${error}</p>`
      : hint ? html`<p class="field-hint" id=${`${id}-hint`}>${hint}</p>` : null}
  </div>`;
}

function ModelField({ draft, set, models, error, modelsErr, onRetry, meta, chat }) {
  const id = 'agent-model';
  const missing = !!(models && draft.model && !meta);
  const caps = capsOf(meta);
  const hint = meta
    ? [meta.params, meta.quant, `${gb(meta.sizeMiB)} GB on disk`, meta.contextMax ? `up to ${ctxK(meta.contextMax)} context` : null].filter(Boolean).join(' · ')
    : null;
  return html`<${Field} id=${id} label="Model" error=${error} hint=${hint}>
    <div class="model-row">
      <select id=${id} value=${draft.model} disabled=${!chat.length && !missing}
        aria-invalid=${error ? 'true' : undefined} aria-describedby=${described(id, error, hint)}
        onChange=${(e) => set({ model: e.currentTarget.value })}>
        ${missing ? html`<option value=${draft.model}>${draft.model} (not installed)</option>` : null}
        ${!chat.length && !missing ? html`<option value="">${models ? 'No chat models installed' : 'Reading models…'}</option>` : null}
        ${chat.map((m) => html`<option value=${m.name}>${m.name} · ${gb(m.sizeMiB)} GB${capsOf(m).length ? ` · ${capsOf(m).join(', ')}` : ''}</option>`)}
      </select>
      ${caps.length ? html`<ul class="chips model-caps" aria-label="Capabilities">${caps.map((c) => html`<li class="chip"><code>${c}</code></li>`)}</ul>` : null}
    </div>
    ${modelsErr ? html`<${ErrorCard} error=${modelsErr} compact onRetry=${onRetry} />` : null}
    ${missing && !modelsErr ? html`<${ErrorCard} compact error=${{ code: 'MODEL_MISSING', detail: { model: draft.model },
      message: `${draft.model} isn't installed, so this card can't be cast. Get it on the setup page, or pick another model above.` }} />` : null}
    ${models && !chat.length && !modelsErr ? html`<p class="field-hint">There is no model to chat with yet. <a href="/setup">Get a model</a>, then come back.</p>` : null}
  </${Field}>`;
}

function ToolsField({ draft, set, tools, hasTools, meta, error }) {
  const toggle = (t) => set({ tools: draft.tools.includes(t) ? draft.tools.filter((x) => x !== t) : [...draft.tools, t] });
  const reason = hasTools ? null
    : `${meta?.name ?? 'This model'} can't call tools (Ollama doesn't list the tools capability for it), so this card plays without them. Pick a model with tools to turn them on.`;
  return html`<fieldset class=${`field tools-field${error ? ' has-error' : ''}`} aria-describedby=${error ? 'agent-tools-err' : reason ? 'agent-tools-why' : undefined}>
    <legend>Tools <span class="legend-sub">${hasTools ? `${draft.tools.length} of ${tools.length} on` : 'off for this model'}</span></legend>
    ${tools.length ? html`<ul class="tool-toggles">
      ${tools.map((t, i) => html`<li>
        <label class=${`toggle${hasTools ? '' : ' is-off'}`}>
          <input type="checkbox" role="switch" id=${i === 0 ? 'agent-tools' : undefined} checked=${hasTools && draft.tools.includes(t)}
            disabled=${!hasTools} onChange=${() => toggle(t)} />
          <span class="toggle-text"><code>${t}</code><small>${TOOL_HELP[t] ?? ''}</small></span>
        </label>
      </li>`)}
    </ul>` : html`<p class="field-hint">Reading the tool list…</p>`}
    <ul class="chips tools-locked" aria-label="Never available">
      <li class="chip chip-off"><${Icon} name="lock" /><code>shell · off</code></li>
      <li class="chip chip-off"><${Icon} name="lock" /><code>network · off</code></li>
    </ul>
    ${error ? html`<p class="field-err" id="agent-tools-err"><${Icon} name="alert" />${error}</p>`
      : reason ? html`<p class="field-hint" id="agent-tools-why">${reason}</p>` : null}
  </fieldset>`;
}

function TempField({ draft, set, error }) {
  const id = 'agent-temperature';
  const t = draft.temperature;
  const hint = t == null ? "Using the model's own default." : `${mood(t)}. Low keeps it on script, high lets it improvise.`;
  return html`<${Field} id=${id} label="Temperature" error=${error} hint=${hint}>
    <div class="temp-row">
      <input type="range" id=${id} class=${t == null ? 'is-default' : ''} min=${TEMP.min} max=${TEMP.max} step=${TEMP.step}
        value=${t ?? TEMP.resting} aria-valuetext=${t == null ? 'Model default' : `${t.toFixed(2)}, ${mood(t)}`}
        aria-invalid=${error ? 'true' : undefined} aria-describedby=${described(id, error, hint)}
        onInput=${(e) => set({ temperature: Number(e.currentTarget.value) })} />
      <output for=${id} class="temp-val">${t == null ? 'Default' : t.toFixed(2)}</output>
      <${Button} size="sm" variant="quiet" disabled=${t == null} onClick=${() => set({ temperature: null })}>Use default</${Button}>
    </div>
  </${Field}>`;
}

// ---- the editor ----
function Editor({ draft, set, isNew, saved, dirty, models, modelsErr, onRetryModels, status, statusErr, onRetryStatus,
  fieldErrors, saveErr, busy, onSave, onCast, onDelete, hold, onHold }) {
  const fits = useStore((s) => s.fits);
  const chat = useMemo(() => (models ?? []).filter((m) => !m.embedOnly), [models]);
  const meta = (models ?? []).find((m) => m.name === draft.model);
  const hasTools = canUseTools(meta);
  const choices = status?.config?.ctxChoices ?? [];
  const fitEntry = useFit(draft.model || null, draft.num_ctx);
  const lighter = [...choices].reverse().find((c) => c < draft.num_ctx && fits[`${draft.model}@${c}`]?.fit?.fits === true);
  const [confirming, setConfirming] = useState(false);
  const [flipping, setFlipping] = useState(false);
  const timers = useRef([]);
  useEffect(() => () => timers.current.forEach(clearTimeout), []);
  useEffect(() => { setConfirming(false); }, [saved?.id, isNew]);
  useEffect(() => { if (confirming) document.getElementById('agent-keep')?.focus(); }, [confirming]);

  const reroll = () => {
    const half = reducedMotion() ? 0 : FLIP_MS / 2;
    setFlipping(true);
    timers.current.push(setTimeout(() => set({ avatar_seed: newSeed() }), half), setTimeout(() => setFlipping(false), half * 2));
  };
  const onKey = (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); onSave(); }
  };
  const preview = { id: 'preview', ...draft, name: draft.name || 'Unnamed card', personality: draft.personality || 'No personality yet.',
    tools: JSON.stringify(hasTools ? draft.tools : []) };
  const title = isNew ? (draft.name ? `New card: ${draft.name}` : 'Draft a new card') : saved.name;
  const err = (k) => fieldErrors[k];

  return html`<section class="panel editor" aria-labelledby="editor-h">
    <header class="editor-head">
      <div class="run-title">
        <h2 id="editor-h">${title}</h2>
        <p class="meta">${isNew ? 'Not in your deck until you add it' : html`<code>${saved.model}</code> · ${ctxK(saved.num_ctx)} ctx · in your deck`}</p>
      </div>
      <span class=${`chip-state ${isNew || dirty ? 'chip-gold' : 'chip-quiet'}`}>${isNew ? 'Draft' : dirty ? 'Unsaved changes' : 'Saved'}</span>
    </header>

    ${hold ? html`<div class="agent-hold" role="alert">
      <p><b>${isNew ? 'This draft is not in your deck yet.' : `Unsaved changes to ${saved.name}.`}</b> Keep them before you switch cards?</p>
      <div class="row">
        <${Button} size="sm" variant="gold" busy=${busy === 'save'} disabled=${!!busy} onClick=${() => onHold('save')}>${isNew ? 'Add and switch' : 'Save and switch'}</${Button}>
        <${Button} size="sm" onClick=${() => onHold('discard')}>Discard ${isNew ? 'draft' : 'changes'}</${Button}>
        <${Button} size="sm" variant="quiet" onClick=${() => onHold('stay')}>Keep editing</${Button}>
      </div>
    </div>` : null}

    <form class="editor-body" id="agent-form" onSubmit=${(e) => { e.preventDefault(); onSave(); }} onKeyDown=${onKey} novalidate>
      <div class="editor-form">
        <div class="field-pair">
          <${Field} id="agent-name" label="Name" error=${err('name')} count=${draft.name.length} max=${LIMITS.name}>
            <input id="agent-name" type="text" value=${draft.name} maxlength=${LIMITS.name} placeholder="Grumble the Critic" autocomplete="off"
              aria-invalid=${err('name') ? 'true' : undefined} aria-describedby=${described('agent-name', err('name'))}
              onInput=${(e) => set({ name: e.currentTarget.value })} />
          </${Field}>
          <${Field} id="agent-tagline" label="Flavor line" error=${err('tagline')} count=${draft.tagline.length} max=${LIMITS.tagline}>
            <input id="agent-tagline" type="text" value=${draft.tagline} maxlength=${LIMITS.tagline} placeholder="Hates everything. Explains why, beautifully." autocomplete="off"
              aria-invalid=${err('tagline') ? 'true' : undefined} aria-describedby=${described('agent-tagline', err('tagline'))}
              onInput=${(e) => set({ tagline: e.currentTarget.value })} />
          </${Field}>
        </div>
        <${Field} id="agent-personality" label="Personality" error=${err('personality')} count=${draft.personality.length} max=${LIMITS.personality}
          hint="This is the system prompt. Say who it is, how it talks, and when to reach for its tools.">
          <textarea id="agent-personality" rows="6" value=${draft.personality} maxlength=${LIMITS.personality}
            placeholder="A theatrically grumpy critic who reviews anything with withering, specific, funny detail, then grudgingly names one thing that works."
            aria-invalid=${err('personality') ? 'true' : undefined} aria-describedby=${described('agent-personality', err('personality'), true)}
            onInput=${(e) => set({ personality: e.currentTarget.value })}></textarea>
        </${Field}>
        <${ModelField} draft=${draft} set=${set} models=${models} error=${err('model')} modelsErr=${modelsErr} onRetry=${onRetryModels} meta=${meta} chat=${chat} />
        <div class="field">
          <div class="field-top"><span class="field-label" aria-hidden="true">Context size</span><span class="field-count" aria-hidden="true">price in GB</span></div>
          ${statusErr ? html`<${ErrorCard} error=${statusErr} compact onRetry=${onRetryStatus} />`
            : choices.length && draft.model ? html`<${CtxPicker} id="agent-ctx" model=${draft.model} value=${draft.num_ctx} choices=${choices}
                contextMax=${meta?.contextMax} onChange=${(c) => set({ num_ctx: c })} />`
            : html`<p class="field-hint">${draft.model ? 'Reading the sizes…' : 'Pick a model to see the sizes and what each costs.'}</p>`}
          <p class="field-hint" id="agent-ctx-hint">${meta?.contextMax && draft.num_ctx > meta.contextMax
            ? html`<span class="warn-text">${ctxK(draft.num_ctx)} is past ${meta.name}'s ${ctxK(meta.contextMax)} limit, so Ollama will cut it down.</span>`
            : 'How much conversation it can hold. Bigger costs more memory.'}</p>
        </div>
        <${ToolsField} draft=${draft} set=${set} tools=${status?.config?.tools ?? []} hasTools=${hasTools} meta=${meta} error=${err('tools')} />
        <${TempField} draft=${draft} set=${set} error=${err('temperature')} />
      </div>

      <aside class="editor-aside" aria-label="Card preview and cost">
        <div class=${`agent-preview${flipping ? ' is-flipping' : ''}`} inert aria-hidden="true">
          <ul><${Card} agent=${preview} fitEntry=${fitEntry} selected=${false} /></ul>
        </div>
        <${Button} size="sm" icon="retry" class="reroll" disabled=${flipping} onClick=${reroll}>Reroll the art</${Button}>
        ${draft.model ? html`<${FitPreview} entry=${fitEntry} model=${draft.model} numCtx=${draft.num_ctx}
          safetyMiB=${status?.config?.safetyMarginMiB ?? 0} lighter=${lighter} onLighter=${(c) => set({ num_ctx: c })} />` : null}
      </aside>
    </form>

    ${saveErr ? html`<div class="editor-err"><${ErrorCard} error=${saveErr} live compact onRetry=${onSave} /></div>` : null}

    <footer class="editor-foot">
      ${confirming ? html`<div class="confirm" role="group" aria-label="Confirm discard">
          <p>Discard <b>${saved.name}</b> from your deck? Its replays stay.</p>
          <${Button} size="sm" variant="danger" busy=${busy === 'delete'} disabled=${busy === 'delete'} onClick=${onDelete}>Discard card</${Button}>
          <${Button} size="sm" id="agent-keep" onClick=${() => setConfirming(false)}>Keep it</${Button}>
        </div>`
        : !isNew ? html`<${Button} variant="stop" onClick=${() => setConfirming(true)}>Delete</${Button}>` : null}
      <div class="foot-go">
        <span class="hint"><kbd>Ctrl</kbd> + <kbd>S</kbd> saves</span>
        <${Button} icon="cast" busy=${busy === 'cast'} disabled=${!!busy || !draft.model} onClick=${onCast}>${dirty || isNew ? 'Save and cast' : 'Cast at the table'}</${Button}>
        <${Button} type="submit" form="agent-form" variant="gold" busy=${busy === 'save'} disabled=${!!busy || (!dirty && !isNew)}>
          ${busy === 'save' ? 'Saving…' : isNew ? 'Add to deck' : 'Save'}</${Button}>
      </div>
    </footer>
  </section>`;
}

export default function Agents({ query }) {
  const gpu = useStore((s) => s.gpu);
  const [agents, setAgents] = useState(null);
  const [agentsErr, setAgentsErr] = useState(null);
  const [models, setModels] = useState(null);
  const [modelsErr, setModelsErr] = useState(null);
  const [status, setStatus] = useState(null);
  const [statusErr, setStatusErr] = useState(null);
  const [selectedId, setSelectedId] = useState(() => query.get('id'));
  const [draft, setDraft] = useState(null);
  const [fieldErrors, setFieldErrors] = useState({});
  const [saveErr, setSaveErr] = useState(null);
  const [busy, setBusy] = useState(null);
  const [hold, setHold] = useState(null); // the card waiting while unsaved changes are resolved

  const loadAgents = useCallback(() => api.get('/api/agents').then((a) => { setAgents(a); setAgentsErr(null); }, setAgentsErr), []);
  const loadModels = useCallback(() => api.get('/api/models').then((m) => { setModels(m); setModelsErr(null); }, (e) => { setModels((cur) => cur ?? []); setModelsErr(e); }), []);
  const loadStatus = useCallback(() => api.get('/api/status').then((s) => { setStatus(s); setStatusErr(null); }, setStatusErr), []);
  useEffect(() => { loadAgents(); loadModels(); loadStatus(); }, []);
  useEvent('reconnected', () => { loadAgents(); loadModels(); if (!status) loadStatus(); });
  const ollamaUp = gpu?.ollamaOk;
  useEffect(() => { if (ollamaUp && modelsErr) loadModels(); }, [ollamaUp]);

  const byId = useMemo(() => new Map((agents ?? []).map((a) => [a.id, a])), [agents]);
  const firstChat = (models ?? []).find((m) => !m.embedOnly)?.name ?? '';
  const isNew = selectedId === NEW;
  const saved = isNew ? null : byId.get(selectedId) ?? null;
  const dirty = !!draft && (isNew ? !!(draft.name || draft.tagline || draft.personality) : !!saved && !same(draft, toDraft(saved)));
  const loadedNames = useMemo(() => new Set((gpu?.loaded ?? []).map((m) => m.name)), [gpu?.loaded]);

  const select = (id, list = agents) => {
    const a = id === NEW ? null : (list ?? []).find((x) => x.id === id);
    setSelectedId(id);
    setDraft(id === NEW ? blank(firstChat) : a ? toDraft(a) : null);
    setFieldErrors({}); setSaveErr(null); setHold(null);
    navigate(`/agents?id=${encodeURIComponent(id)}`, { replace: true });
  };

  // First load: keep the linked card if it exists, else the first one, else a fresh draft for an empty deck.
  useEffect(() => {
    if (!agents || draft) return;
    if (selectedId === NEW || !agents.length) select(NEW);
    else select(byId.has(selectedId) ? selectedId : agents[0].id);
  }, [agents, draft]);
  useEffect(() => { if (draft && !draft.model && firstChat) setDraft((d) => ({ ...d, model: firstChat })); }, [firstChat, draft?.model]);
  // The card vanished under us (deleted in another tab, then a reconnect reload): fall back to the first-load pick.
  useEffect(() => { if (draft && !isNew && agents && !saved) setDraft(null); }, [agents]);

  const set = useCallback((patch) => {
    setDraft((d) => ({ ...d, ...patch }));
    setFieldErrors((f) => { const k = Object.keys(patch)[0]; return f[k] ? { ...f, [k]: undefined } : f; });
  }, []);

  const pick = (id) => { if (id === selectedId) return; if (dirty) setHold(id); else select(id); };

  const save = async () => {
    if (!draft || busy) return null;
    setBusy('save'); setFieldErrors({}); setSaveErr(null);
    const body = { ...draft, tools: canUseTools((models ?? []).find((m) => m.name === draft.model)) ? draft.tools : [] };
    try {
      const out = isNew ? await api.post('/api/agents', body) : await api.post(`/api/agents/update?id=${encodeURIComponent(selectedId)}`, body);
      const list = isNew ? [...(agents ?? []), out] : (agents ?? []).map((a) => (a.id === out.id ? out : a));
      setAgents(list);
      setSelectedId(out.id);
      setDraft(toDraft(out));
      navigate(`/agents?id=${encodeURIComponent(out.id)}`, { replace: true });
      toast({ tone: 'ok', title: isNew ? `${out.name} joins your deck` : `Saved ${out.name}`, body: `${out.model} at ${ctxK(out.num_ctx)} context.` });
      return { out, list };
    } catch (e) {
      const f = fieldOf(e);
      if (f && FIELDS.has(f)) {
        setFieldErrors({ [f]: sentence(e.message) });
        setTimeout(() => document.getElementById(`agent-${f}`)?.focus(), 0);
      } else setSaveErr(e);
      return null;
    } finally {
      setBusy(null);
    }
  };

  const onHold = async (choice) => {
    const target = hold;
    if (choice === 'stay') { setHold(null); return; }
    if (choice === 'save') {
      const r = await save();
      if (r) select(target, r.list); else setHold(null);
      return;
    }
    select(target);
  };

  const cast = async () => {
    let id = selectedId;
    if (dirty || isNew) {
      const r = await save();
      if (!r) return;
      id = r.out.id;
    }
    localStorage.setItem(SELECTED_KEY, id);
    navigate('/');
  };

  const remove = async () => {
    if (!saved || busy) return;
    setBusy('delete');
    try {
      await api.post(`/api/agents/delete?id=${encodeURIComponent(saved.id)}`);
      const i = agents.findIndex((a) => a.id === saved.id);
      const list = agents.filter((a) => a.id !== saved.id);
      setAgents(list);
      if (localStorage.getItem(SELECTED_KEY) === saved.id) localStorage.removeItem(SELECTED_KEY);
      toast({ tone: 'ok', title: `${saved.name} left the deck`, body: 'Its replays are still on the shelf.' });
      select(list.length ? list[Math.min(i, list.length - 1)].id : NEW, list);
    } catch (e) {
      setSaveErr(e);
    } finally {
      setBusy(null);
    }
  };

  return html`<div class="agents-grid">
    <${Roster} agents=${agents} error=${agentsErr} onRetry=${loadAgents} selectedId=${selectedId} draft=${isNew ? draft : null}
      loadedNames=${loadedNames} onSelect=${pick} onNew=${() => pick(NEW)} />
    ${draft && (isNew || saved) ? html`<${Editor} draft=${draft} set=${set} isNew=${isNew} saved=${saved} dirty=${dirty}
        models=${models} modelsErr=${modelsErr} onRetryModels=${loadModels} status=${status} statusErr=${statusErr} onRetryStatus=${loadStatus}
        fieldErrors=${fieldErrors} saveErr=${saveErr} busy=${busy} onSave=${save} onCast=${cast} onDelete=${remove}
        hold=${hold} onHold=${onHold} />`
      : html`<section class="panel editor editor-wait" aria-busy=${agentsErr ? 'false' : 'true'}>
        <p class="sys-note">${agentsErr ? "The deck didn't load, so there's nothing to edit yet. Retry from the deck." : 'Shuffling the deck…'}</p>
      </section>`}
  </div>`;
}
