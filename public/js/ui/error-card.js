// Errors say what happened and what to do next, with the recovery as a real control.
import { html, useState } from '../../vendor/preact-htm.js';
import { Icon } from './icons.js';
import { Button } from './button.js';
import { toast } from '../store.js';

const TITLES = {
  OLLAMA_DOWN: "Ollama isn't answering",
  WOULD_SPILL: "Overcast: this won't fit",
  MODEL_MISSING: 'Model not installed',
  OUT_OF_MEMORY: 'Out of VRAM',
  STREAM_CUT: 'Stream cut off',
  BAD_TOOL_CALLS: 'Fumbled the tools',
  GPU_PAUSED: 'The GPU is freed',
  APP_DOWN: "Can't reach local-ai",
  INTERRUPTED: 'Interrupted',
  APP_CLOSED: 'Interrupted',
  INVALID: 'Not quite',
  NOT_RUNNING: 'Already finished',
};

function CopyCommand({ cmd }) {
  const [done, setDone] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(cmd);
      setDone(true);
      setTimeout(() => setDone(false), 1600);
    } catch {
      toast({ tone: 'danger', title: "Couldn't copy", body: 'Select the command and copy it by hand.' });
    }
  };
  return html`<div class="cmd">
    <code>${cmd}</code>
    <button type="button" class="btn btn-quiet btn-sm" onClick=${copy}>
      <${Icon} name=${done ? 'check' : 'copy'} />${done ? 'Copied' : 'Copy'}
    </button>
  </div>`;
}

export function ErrorCard({ error, onRetry, onCastAnyway, onResume, onFree, live = false, compact = false }) {
  if (!error) return null;
  const code = error.code ?? 'INTERNAL';
  const title = TITLES[code] ?? 'Something went wrong';
  const model = error.detail?.model;
  let extra = null;
  let actions = [];

  switch (code) {
    case 'OLLAMA_DOWN':
    case 'APP_DOWN':
      if (onRetry) actions.push(html`<${Button} size="sm" icon="retry" onClick=${onRetry}>Retry</${Button}>`);
      break;
    case 'WOULD_SPILL':
      if (onCastAnyway) actions.push(html`<${Button} size="sm" variant="danger" onClick=${onCastAnyway}>Cast anyway</${Button}>`);
      break;
    case 'MODEL_MISSING':
      extra = html`<${CopyCommand} cmd=${`ollama pull ${model ?? '<model>'}`} />`;
      actions.push(html`<${Button} size="sm" href="/agents">Pick another model</${Button}>`);
      break;
    case 'OUT_OF_MEMORY':
      if (onFree) actions.push(html`<${Button} size="sm" icon="free" onClick=${onFree}>Free the GPU</${Button}>`);
      actions.push(html`<${Button} size="sm" href="/agents">Lower the context</${Button}>`);
      if (onRetry) actions.push(html`<${Button} size="sm" icon="retry" onClick=${onRetry}>Try again</${Button}>`);
      break;
    case 'STREAM_CUT':
      extra = html`<p class="err-note">What it said before the cut is kept above.</p>`;
      if (onRetry) actions.push(html`<${Button} size="sm" icon="retry" onClick=${onRetry}>Cast again</${Button}>`);
      break;
    case 'BAD_TOOL_CALLS':
      extra = html`<p class="err-note">Small models often fumble tool JSON. Try again, or take the tools off this agent.</p>`;
      if (onRetry) actions.push(html`<${Button} size="sm" icon="retry" onClick=${onRetry}>Cast again</${Button}>`);
      break;
    case 'GPU_PAUSED':
      if (onResume) actions.push(html`<${Button} size="sm" icon="resume" onClick=${onResume}>Resume queue</${Button}>`);
      break;
    default:
      if (onRetry) actions.push(html`<${Button} size="sm" icon="retry" onClick=${onRetry}>Try again</${Button}>`);
  }

  return html`<div class=${`err-card${compact ? ' err-compact' : ''}`} role=${live ? 'alert' : undefined}>
    <span class="err-icon"><${Icon} name="alert" /></span>
    <div class="err-body">
      <h3>${title} <code class="err-code">${code}</code></h3>
      <p>${error.message}</p>
      ${extra}
      ${actions.length ? html`<div class="row">${actions}</div>` : null}
    </div>
  </div>`;
}
