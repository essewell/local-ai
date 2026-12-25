// First run: check the computer, get Ollama, get a Gemma 4 that fits, deal the cards. Safe to close and come back:
// every step is read from what is actually on the computer.
import { html, useState, useEffect, useCallback } from '../../vendor/preact-htm.js';
import { api } from '../api.js';
import { useEvent, toast } from '../store.js';
import { navigate } from '../router.js';
import { resumeQueue } from '../actions.js';
import { Button } from '../ui/button.js';
import { Icon } from '../ui/icons.js';
import { AgentArt } from '../ui/art.js';
import { ErrorCard } from '../ui/error-card.js';
import { play } from '../sound.js';

const gbOf = (mib) => (mib / 1024).toFixed(mib < 10_240 ? 1 : 0);
const bytesGB = (b) => (b / 1e9).toFixed(1);
const WORDS_PER_TOKEN = 0.75;
const SLOW_TOKENS_PER_S = 5;
const SMALLER = { '12b': 'e4b', e4b: 'e2b' };

const busy = (job) => job && !job.error && !['done', 'cancelled'].includes(job.phase);
const percent = (job) => (job?.total ? Math.min(100, Math.floor((job.done / job.total) * 100)) : 0);

function useSetup() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const load = useCallback(() => api.get('/api/setup').then((d) => { setData(d); setError(null); }, setError), []);
  useEffect(() => { load(); }, []);
  // Ollama can appear or vanish outside this page (its own installer, its tray icon), so keep looking.
  useEffect(() => { const t = setInterval(load, 4000); return () => clearInterval(t); }, []);
  useEvent('setup', (job) => {
    setData((d) => (d ? { ...d, job: job.phase === 'cancelled' ? null : job } : d));
    if (job.phase === 'done' || job.error) load();
  });
  useEvent('reconnected', load);
  return { data, error, load };
}

function Step({ n, title, state, children }) {
  return html`<li class=${`step step-${state}`} aria-current=${state === 'now' ? 'step' : undefined}>
    <span class="step-mark" aria-hidden="true">${state === 'done' ? html`<${Icon} name="check" />` : n}</span>
    <div class="step-body">
      <h2>${title}${state === 'done' ? html`<span class="sr-only"> (done)</span>` : null}</h2>
      ${children}
    </div>
  </li>`;
}

function Progress({ job, label, onCancel }) {
  const pct = percent(job);
  return html`<div class="setup-progress">
    <div class="meter meter-gold" role="progressbar" aria-label=${label} aria-valuemin="0" aria-valuemax="100" aria-valuenow=${job.total ? pct : undefined}>
      <i style=${`transform:scaleX(${job.total ? pct / 100 : 0.04})`}></i>
    </div>
    <div class="setup-progress-line">
      <span>${label}${job.total ? ` · ${bytesGB(job.done)} of ${bytesGB(job.total)} GB` : '…'}</span>
      ${job.total ? html`<b>${pct}%</b>` : null}
      ${onCancel ? html`<${Button} size="sm" variant="quiet" onClick=${onCancel}>Cancel</${Button}>` : null}
    </div>
  </div>`;
}

// The model as a card, charging with gold from the bottom as it arrives.
function BoosterCard({ model, fill, note }) {
  return html`<figure class=${`booster${fill >= 100 ? ' is-full' : ''}`}>
    <div class="booster-charge" style=${`transform:scaleY(${fill / 100})`} aria-hidden="true"></div>
    <div class="booster-face">
      <span class="booster-size">${model.downloadGB} GB</span>
      <div class="card-art booster-art"><${AgentArt} seed=${`gemma-${model.key}`} /></div>
      <h3>${model.name}</h3>
      <code class="card-model">${model.installedAs ?? model.tag}</code>
      <figcaption>${note}</figcaption>
    </div>
  </figure>`;
}

export default function Setup() {
  const { data, error, load } = useSetup();
  const [choice, setChoice] = useState(null);
  const [speeds, setSpeeds] = useState({}); // model -> { tokPerS, waitSeconds } | { running } | { error }
  const [actionError, setActionError] = useState(null);
  const [dealing, setDealing] = useState(false);

  const models = data?.models ?? [];
  const model = models.find((m) => m.key === choice) ?? models.find((m) => m.suggested && m.installedAs)
    ?? models.find((m) => m.installedAs) ?? models.find((m) => m.suggested);
  const job = data?.job;
  const running = data?.ollama.state === 'running';
  const have = running && model?.installedAs;
  const pulling = job?.kind === 'model' && busy(job);

  const act = async (path, body) => {
    setActionError(null);
    try { await api.post(path, body); await load(); } catch (e) { setActionError(e); }
  };

  const check = async (tag) => {
    const put = (result) => setSpeeds((all) => ({ ...all, [tag]: result }));
    put({ running: true });
    try { put(await api.post('/api/setup/speed', { model: tag })); } catch (e) { put({ error: e }); }
  };
  useEffect(() => {
    const tag = have ? model.installedAs : null;
    if (tag && !speeds[tag]) check(tag);
  }, [have, model?.installedAs]);

  // The last step lands below the fold; bring its button into view once there is something to press.
  const sp = speeds[model?.installedAs] ?? null;
  const answered = !!sp && !sp.running;
  useEffect(() => { if (answered) document.querySelector('.steps .step:last-child')?.scrollIntoView({ block: 'nearest' }); }, [answered]);

  const finish = async (tag) => {
    setDealing(true);
    try {
      await api.post('/api/setup/finish', tag ? { model: tag } : {});
      play('cast');
      navigate('/');
    } catch (e) { setActionError(e); setDealing(false); }
  };

  if (error && !data) return html`<section class="panel view-crash"><${ErrorCard} error=${error} onRetry=${load} /></section>`;
  if (!data) return html`<p class="sys-note setup-loading">Looking at your computer…</p>`;

  const hw = data.hardware;
  const slow = sp?.tokPerS != null && sp.tokPerS < SLOW_TOKENS_PER_S;
  const smaller = model && models.find((m) => m.key === SMALLER[model.key]);
  const ready = have && sp && !sp.running;
  const ollamaJob = job?.kind === 'ollama' ? job : null;

  return html`<div class="setup">
    <header class="setup-head">
      <h1>Deal yourself in</h1>
      <p>Chat with AI that runs on this computer. What you type stays on it.</p>
    </header>

    <ol class="steps">
      <${Step} n="1" title="Your computer" state="done">
        <dl class="hw">
          <div><dt>Memory</dt><dd>${gbOf(hw.ramMiB)} GB</dd></div>
          <div><dt>Graphics card</dt><dd>${hw.gpu ? `${hw.gpu.name.replace(/^NVIDIA\s+(GeForce\s+)?/i, '')}, ${gbOf(hw.gpu.vramMiB)} GB` : 'None SpudDeck can use. It will run on the processor.'}</dd></div>
          ${hw.diskFreeMiB != null ? html`<div><dt>Free disk</dt><dd>${gbOf(hw.diskFreeMiB)} GB</dd></div>` : null}
        </dl>
        ${data.suggestion.tight ? html`<p class="setup-warn">This computer has less than 8 GB of memory. It may be very slow or not work at all. You can still try.</p>` : null}
      </${Step}>

      <${Step} n="2" title="Ollama" state=${running ? 'done' : 'now'}>
        ${running ? html`<p class="note">Running. It's the free program that runs the model.</p>`
          : html`<p class="note">SpudDeck needs Ollama, a free program that runs the model on your computer.</p>
            ${ollamaJob && busy(ollamaJob) ? (
              ollamaJob.phase === 'downloading' ? html`<${Progress} job=${ollamaJob} label="Downloading Ollama" onCancel=${() => act('/api/setup/cancel')} />`
              : html`<p class="setup-wait" role="status"><span class="spinner" aria-hidden="true"></span>
                  ${ollamaJob.phase === 'installing' ? "Ollama's installer is open. Click Install there; this page moves on by itself."
                    : ollamaJob.phase === 'opening' ? 'Starting Ollama…' : 'Checking the download is really from Ollama…'}</p>
                  ${ollamaJob.phase !== 'checking' ? html`<p class="fine">Closed it by mistake? <button type="button" class="linkish" onClick=${() => act('/api/setup/cancel')}>Start this step again</button></p>` : null}`
            ) : data.platform !== 'win32' ? html`<p class="note">Get it from <a href="https://ollama.com/download" target="_blank" rel="noreferrer">ollama.com/download</a>, open it, then come back.</p>`
            : html`<div class="row">
                <${Button} variant="gold" onClick=${() => act('/api/setup/ollama')}>${data.ollama.state === 'installed' ? 'Start Ollama' : 'Get Ollama'}</${Button}>
              </div>
              ${data.ollama.state === 'missing' ? html`<p class="fine">Downloads Ollama's own installer from ollama.com (about 2 GB) and checks its signature before opening it.</p>` : null}`}
            ${ollamaJob?.error ? html`<${ErrorCard} error=${{ code: 'SETUP', message: ollamaJob.error }} compact live />` : null}`}
      </${Step}>

      <${Step} n="3" title="A model" state=${have ? 'done' : running ? 'now' : 'next'}>
        <p class="note">The model is the AI itself. SpudDeck picked the one that suits this computer.</p>
        <fieldset class="picks" disabled=${pulling}>
          <legend class="sr-only">Which model</legend>
          ${models.map((m) => html`<label class=${`pick${m.key === model?.key ? ' is-on' : ''}`}>
            <input type="radio" name="model" checked=${m.key === model?.key} onChange=${() => { setChoice(m.key); setActionError(null); }} />
            <span class="pick-name">${m.name}${m.suggested ? html`<span class="pick-tag">Suggested</span>` : null}</span>
            <span class="pick-size">${m.installedAs ? 'On this computer' : `${m.downloadGB} GB download`}</span>
            <span class="pick-blurb">${m.blurb}</span>
          </label>`)}
        </fieldset>
        ${pulling ? html`<${Progress} job=${job} label=${job.phase === 'checking' ? 'Checking the download' : 'Downloading'} onCancel=${() => act('/api/setup/cancel')} />
            <p class="fine">You can close SpudDeck; the download picks up where it left off.</p>`
          : running && !have ? html`<div class="row"><${Button} variant="gold" onClick=${() => act('/api/setup/pull', { model: model.tag })}>Download ${model.name} (${model.downloadGB} GB)</${Button}></div>` : null}
        ${job?.kind === 'model' && job.error ? html`<${ErrorCard} error=${{ code: 'SETUP', message: job.error }} compact live />` : null}
        <p class="fine">Gemma is made by Google and free to use under the Apache 2.0 licence.</p>
      </${Step}>

      <${Step} n="4" title="First deal" state=${ready ? 'now' : 'next'}>
        ${!have ? html`<p class="note">A quick speed check, then your first cards.</p>`
          : sp?.running || !sp ? html`<p class="setup-wait" role="status"><span class="spinner" aria-hidden="true"></span>Trying a short reply. The first one takes longest, while the model loads.</p>`
          : sp.error ? html`<${ErrorCard} error=${sp.error} compact onRetry=${() => check(model.installedAs)}
              onResume=${async () => { if (await resumeQueue()) check(model.installedAs); }} />`
          : html`<p class="note" role="status">${sp.tokPerS == null ? 'It answered.'
              : html`It writes about <b>${Math.max(1, Math.round(sp.tokPerS * WORDS_PER_TOKEN))} words a second</b>${slow ? ', which will feel slow.' : '. That works.'}`}</p>`}
        ${slow && smaller ? html`<p class="setup-warn">${smaller.name} is smaller and will answer faster.
          <button type="button" class="linkish" onClick=${() => setChoice(smaller.key)}>Choose it instead</button></p>` : null}
        ${actionError ? html`<${ErrorCard} error=${actionError} compact live />` : null}
        ${have ? html`<div class="row">
          <${Button} variant=${ready ? 'gold' : undefined} busy=${dealing} disabled=${dealing || !ready}
            onClick=${() => finish(model.installedAs)}>${data.needed ? 'Deal my cards' : 'Back to the table'}</${Button}>
        </div>` : null}
      </${Step}>
    </ol>

    <aside class="setup-side">
      ${model ? html`<${BoosterCard} model=${model} fill=${have ? 100 : pulling ? percent(job) : 0}
        note=${have ? 'Ready to play' : pulling ? `Charging, ${percent(job)}%` : 'Not downloaded yet'} />` : null}
      ${data.needed ? html`<button type="button" class="linkish setup-skip" disabled=${dealing}
        onClick=${() => { finish(null); toast({ title: 'Setup skipped', body: 'Cards use whatever models Ollama already has.' }); }}>Skip setup, I'll sort it out myself</button>` : null}
    </aside>
  </div>`;
}
