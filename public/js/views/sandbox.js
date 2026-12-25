// The sandbox: the one folder agents can touch. Folder tree, the open file with line numbers, the change log with
// a line diff per version, undo with a confirm, and the house rules that fence agents in. Live from SSE 'file'.
import { html, useState, useEffect, useRef, useCallback, useMemo } from '../../vendor/preact-htm.js';
import { api } from '../api.js';
import { useEvent, toast } from '../store.js';
import { navigate } from '../router.js';
import { Icon } from '../ui/icons.js';
import { Button } from '../ui/button.js';
import { AgentArt } from '../ui/art.js';
import { ErrorCard } from '../ui/error-card.js';
import { toolsOf } from '../ui/card.js';
import { SbIcon } from '../ui/sandbox-icons.js';
import { FileLines, DiffLines } from '../ui/sandbox-code.js';
import { buildTree, changePips, author, opVerb, newestLive, linesOf, bytes, baseName, dirName, KB } from '../ui/sandbox-model.js';

const REFRESH_DEBOUNCE_MS = 250; // one SSE burst (a run writing several files) becomes one refresh
const RUNS_LOOKUP = 200;         // the server's /api/runs cap; older runs fall back to their short id
// Fallbacks for while /api/status loads; the server's config.historyLimit, maxListEntries and maxFileBytes win.
const FALLBACK_HISTORY_CAP = 100;
const FALLBACK_LIST_CAP = 400;
const FALLBACK_FILE_CAP_BYTES = 256 * KB;
const SELECTED_KEY = 'spuddeck:selected-agent'; // shortcut: same key as views/table.js; share it if a third view needs it
const FILE_TOOLS = ['list_files', 'read_file', 'write_file', 'append_file'];

const asDate = (iso) => new Date(/Z|\+/.test(iso) ? iso : `${iso}Z`);
function when(iso) {
  if (!iso) return '';
  const d = asDate(iso);
  const today = d.toDateString() === new Date().toDateString();
  return d.toLocaleString([], today ? { hour: '2-digit', minute: '2-digit' } : { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}
const fileHref = (p, v) => `/sandbox?path=${encodeURIComponent(p)}${v ? `&v=${encodeURIComponent(v)}` : ''}`;
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// Fetch keyed by `key`; a stale answer for an old key never lands. A null key means "nothing to load".
function useLoad(key, fetcher) {
  const [st, setSt] = useState({ key: undefined, data: null, error: null });
  const seq = useRef(0);
  const reload = useCallback(async () => {
    const n = ++seq.current;
    if (key == null) return;
    try {
      const data = await fetcher();
      if (n === seq.current) setSt({ key, data, error: null });
    } catch (error) {
      if (n === seq.current) setSt({ key, data: null, error });
    }
  }, [key]);
  useEffect(() => { reload(); }, [reload]);
  if (key == null) return { data: null, error: null, loading: false, reload };
  const fresh = st.key === key;
  return { data: fresh ? st.data : null, error: fresh ? st.error : null, loading: !fresh, reload };
}

// ---- small parts ----
function Pips({ added, removed }) {
  return html`<span class="sb-pips" aria-hidden="true">
    ${changePips(added, removed).map((k, i) => html`<i class=${`sb-pip sb-pip-${k}`}></i>`)}
  </span>`;
}

function Delta({ stats }) {
  const a = stats?.added ?? 0, r = stats?.removed ?? 0;
  return html`<span class="sb-delta"><span class="sb-add" aria-hidden="true">+${a}</span> <span class="sb-del" aria-hidden="true">−${r}</span><span class="sr-only">${plural(a, 'line')} added, ${plural(r, 'line')} removed</span></span>`;
}

function Seg({ legend, name, options, value, onChange }) {
  return html`<fieldset class="speed sb-seg">
    <legend class="sr-only">${legend}</legend>
    ${options.map(([v, l]) => html`<label class=${value === v ? 'is-on' : ''}>
      <input type="radio" name=${name} value=${v} checked=${value === v} onChange=${() => onChange(v)} />${l}</label>`)}
  </fieldset>`;
}

// Error cards for the sandbox's own refusals; anything else goes to the shared ErrorCard.
const SB_TITLES = { NOT_FOUND: 'Not in the folder', PATH_REJECTED: 'Outside the fence' };
function SbError({ error, onRetry, note, children }) {
  if (!SB_TITLES[error.code]) return html`<${ErrorCard} error=${error} onRetry=${onRetry} />`;
  return html`<div class="err-card">
    <span class="err-icon"><${SbIcon} name=${error.code === 'PATH_REJECTED' ? 'ban' : 'file'} /></span>
    <div class="err-body">
      <h3>${SB_TITLES[error.code]} <code class="err-code">${error.code}</code></h3>
      <p>${error.message}</p>
      ${note ? html`<p class="err-note">${note}</p>` : null}
      ${children ? html`<div class="row">${children}</div>` : null}
    </div>
  </div>`;
}

// ---- left: folder tree and house rules ----
function TreeNode({ node, current, depth }) {
  const pad = `--depth:${depth}`;
  if (node.type === 'dir') {
    return html`<li>
      <details class="sb-dir" open>
        <summary class="sb-row" style=${pad}>
          <${Icon} name="chevron" class="chev" /><${SbIcon} name="folder" class="sb-row-ico" />
          <span class="sb-row-name">${node.name}</span><span class="sb-row-size">${node.files ? plural(node.files, 'file') : 'empty'}</span>
        </summary>
        ${node.children.length ? html`<ul>${node.children.map((c) => html`<${TreeNode} key=${c.path} node=${c} current=${current} depth=${depth + 1} />`)}</ul>` : null}
      </details>
    </li>`;
  }
  const on = node.path === current;
  return html`<li>
    <a class="sb-row" href=${fileHref(node.path)} style=${pad} aria-current=${on ? 'true' : undefined}>
      <span class="sb-row-gap" aria-hidden="true"></span><${SbIcon} name="file" class="sb-row-ico" />
      <span class="sb-row-name">${node.name}</span><span class="sb-row-size">${bytes(node.bytes)}</span>
    </a>
  </li>`;
}

function EmptyFolder() {
  const [writer, setWriter] = useState(undefined);
  useEffect(() => {
    api.get('/api/agents').then((as) => setWriter(as.find((a) => toolsOf(a).includes('write_file')) ?? null), () => setWriter(null));
  }, []);
  const deal = () => { localStorage.setItem(SELECTED_KEY, writer.id); navigate('/'); };
  return html`<div class="sb-empty">
    <h3>The folder's empty</h3>
    <p class="note">Nothing here until an agent with <code>write_file</code> plays a card. Every file it writes lands here with a diff and an undo.</p>
    ${writer ? html`<${Button} size="sm" variant="gold-outline" icon="cast" onClick=${deal}>Deal ${writer.name} on the table</${Button}>`
      : writer === null ? html`<${Button} size="sm" icon="plus" href="/agents">Give an agent write_file</${Button}>` : null}
  </div>`;
}

// Text files only; the server's size cap and path rules apply to these the same as to anything a card writes.
function AddFile() {
  const add = async (e) => {
    const input = e.currentTarget;
    for (const file of input.files) {
      try {
        const content = await file.text();
        if (/[\u0000\uFFFD]/.test(content)) throw new Error('Only plain text files work, like .txt, .md or .csv.');
        const { path } = await api.post('/api/file/add', { name: file.name, content });
        toast({ tone: 'ok', title: `Added ${path}`, body: 'The Archivist, or any card that reads files, can open it now.' });
      } catch (err) {
        toast({ title: `Couldn't add ${file.name}`, body: err.message });
      }
    }
    input.value = '';
  };
  return html`<label class="btn btn-ghost btn-sm sb-add-file">Add a text file
    <input type="file" class="sr-only" multiple accept=".txt,.md,.csv,.json,.log,text/*" onChange=${add} /></label>`;
}

function Tree({ tree, current, listCap }) {
  const root = useMemo(() => (tree.data ? buildTree(tree.data.entries) : null), [tree.data]);
  return html`<section class="panel sb-tree" aria-labelledby="sb-tree-h" aria-busy=${tree.loading ? 'true' : 'false'}>
    <div class="panel-head">
      <h1 id="sb-tree-h">Workspace</h1>
      ${root?.files ? html`<span class="count">${plural(root.files, 'file')}</span>` : null}
    </div>
    <${AddFile} />
    ${tree.error ? html`<${ErrorCard} error=${tree.error} onRetry=${tree.reload} compact />`
      : !root ? html`<p class="sys-note">Reading the folder…</p>`
      : !root.children.length ? html`<${EmptyFolder} />`
      : html`<nav class="sb-tree-scroll" aria-label="Files in the workspace">
          <ul class="sb-tree-list">${root.children.map((c) => html`<${TreeNode} key=${c.path} node=${c} current=${current} depth=${0} />`)}</ul>
        </nav>`}
    ${tree.data?.truncated ? html`<p class="note sb-foot">Showing the first ${listCap} entries. Deeper files are still there.</p>` : null}
  </section>`;
}

function HouseRules({ status }) {
  const root = status?.config?.workspaceDir ?? null;
  const offered = status?.config?.tools?.filter((t) => FILE_TOOLS.includes(t)) ?? FILE_TOOLS;
  return html`<section class="panel sb-rules" aria-labelledby="sb-rules-h">
    <div class="panel-head"><${SbIcon} name="fence" class="sb-rules-ico" /><h2 id="sb-rules-h">House rules</h2></div>
    <p class="sub">Agents play inside this one folder. The fence is checked in code on every path.</p>
    <div class="sb-root"><code>${root ?? 'workspace/'}</code></div>
    ${root ? null : html`<p class="sb-fine">The folder set by <code>SPUDDECK_WORKSPACE</code>, or the app's <code>workspace</code> folder by default.</p>`}
    <dl class="sb-rules-list">
      <div><dt>Tools</dt><dd><ul class="chips">${offered.map((t) => html`<li class="chip"><code>${t}</code></li>`)}</ul></dd></div>
      <div><dt>Off</dt><dd><ul class="chips">
        <li class="chip chip-off"><${Icon} name="lock" /><code>shell · off</code></li>
        <li class="chip chip-off"><${Icon} name="lock" /><code>network · off</code></li>
      </ul></dd></div>
      <div><dt>Refused</dt><dd><ul class="sb-refused">
        <li>Climbing out with <code>..</code></li>
        <li>Absolute paths like <code>C:\\</code> or <code>/etc</code></li>
        <li>UNC paths like <code>\\\\server\\share</code></li>
        <li>Links and junctions, even ones pointing inside</li>
        <li>Reserved names like <code>CON</code> and <code>NUL</code></li>
      </ul></dd></div>
      <div><dt>Caps</dt><dd>${(status?.config?.maxFileBytes ?? FALLBACK_FILE_CAP_BYTES) / KB} KB a file. Every write is versioned and can be undone.</dd></div>
    </dl>
  </section>`;
}

// ---- right: change log ----
function LogRow({ v, runsById, showPath, selected, index }) {
  const who = author(v, runsById);
  const undone = !!v.undone_at;
  return html`<li>
    <a class=${`sb-v${undone ? ' is-undone' : ''}`} href=${fileHref(v.path, v.id)} aria-current=${selected ? 'true' : undefined}>
      <${AgentArt} seed=${who.seed} class="mini" />
      <span class="sb-v-what">
        <span class="sb-v-who">${who.name}</span>
        <small>${showPath ? html`<code>${v.path}</code> · ` : null}${opVerb(v.op)} · ${when(v.created_at)}</small>
      </span>
      <span class="sb-v-side">
        ${undone ? html`<span class="chip sb-chip-undone">undone</span>` : html`<${Delta} stats=${v.stats} />`}
        <${Pips} added=${v.stats?.added ?? 0} removed=${v.stats?.removed ?? 0} />
      </span>
    </a>
  </li>`;
}

function ChangeLog({ historyCap, history, runsById, path, scope, setScope, vId }) {
  const rows = history.data ?? [];
  const undone = rows.filter((v) => v.undone_at).length;
  const err = history.error;
  return html`<section class="panel sb-log" aria-labelledby="sb-log-h" aria-busy=${history.loading ? 'true' : 'false'}>
    <div class="panel-head">
      <h2 id="sb-log-h">Change log</h2>
      ${rows.length ? html`<span class="count">${plural(rows.length, 'change')}${undone ? ` · ${undone} undone` : ''}</span>` : null}
    </div>
    ${path ? html`<${Seg} legend="Show changes for" name="sb-scope" value=${scope} onChange=${setScope}
      options=${[['file', 'This file'], ['all', 'Whole folder']]} />` : html`<p class="sub">Every write in the folder, newest first.</p>`}
    ${err ? (['PATH_REJECTED', 'NOT_FOUND'].includes(err.code)
        ? html`<p class="note">No change log for a path outside the folder.</p>`
        : html`<${ErrorCard} error=${err} onRetry=${history.reload} compact />`)
      : history.loading ? html`<p class="sys-note">Reading the log…</p>`
      : rows.length ? html`<ol class="sb-log-list">
          ${rows.map((v, i) => html`<${LogRow} key=${v.id} v=${v} runsById=${runsById} showPath=${scope === 'all' || !path} selected=${v.id === vId} index=${i} />`)}
        </ol>`
      : html`<p class="note">${scope === 'file' && path ? 'No agent has written this file. It was put here by hand, so there is nothing to undo.' : 'No changes yet. When an agent writes a file, the change lands here with its diff.'}</p>`}
    ${rows.length >= historyCap ? html`<p class="note sb-foot">Showing the last ${historyCap} changes.</p>` : null}
  </section>`;
}

// ---- center: the file, or one change with its undo ----
function UndoZone({ v, who, history, runsById, onDone }) {
  const [st, setSt] = useState({ phase: 'idle' }); // idle | confirm | busy | refused
  const zone = useRef(null);
  const acted = useRef(false); // move focus only after the user acts here, never when a change merely opens
  const go = (next) => { acted.current = true; setSt(next); };
  useEffect(() => { acted.current = false; setSt({ phase: 'idle' }); }, [v.id]);
  useEffect(() => { if (acted.current && st.phase !== 'busy') zone.current?.querySelector('button, a, [tabindex]')?.focus(); }, [st.phase, v.undone_at]);

  const newest = newestLive(history, v.path);
  const blocked = newest && newest.id !== v.id ? newest : null;
  const doUndo = async () => {
    go({ phase: 'busy' });
    try {
      const r = await api.post(`/api/file/undo?id=${encodeURIComponent(v.id)}`);
      toast({ tone: 'ok', title: 'Taken back', body: r.restored === 'deleted' ? `${r.path} is gone again, since this change created it.` : `${r.path} is back the way it was before ${who.name} ${opVerb(v.op)} it.` });
      go({ phase: 'idle' });
      onDone();
    } catch (error) {
      go({ phase: 'refused', error });
    }
  };

  let body;
  if (v.undone_at) {
    body = html`<p class="sb-undone-note" tabindex="-1"><${SbIcon} name="undo" />Undone ${when(v.undone_at)}. The file went back to how it was before this change.</p>`;
  } else if (st.phase === 'refused') {
    const changed = /changed after/i.test(st.error.message);
    body = html`<div class="err-card" role="alert">
      <span class="err-icon"><${Icon} name="alert" /></span>
      <div class="err-body">
        <h3>${changed ? "Can't undo this one yet" : "Couldn't undo"} <code class="err-code">${st.error.code}</code></h3>
        <p>${st.error.message}</p>
        ${changed ? html`<p class="err-note">Undo only rewinds a file that still matches what this change left behind, so it never wipes newer work.
          ${blocked ? ' Undo from the top of the log down.' : ' Nothing newer is in the log, so the file was edited outside an agent run. Edit it back by hand, or keep it.'}</p>` : null}
        <div class="row">
          ${blocked ? html`<${Button} size="sm" href=${fileHref(blocked.path, blocked.id)}>Show the newest change</${Button}>` : null}
          <${Button} size="sm" variant="quiet" onClick=${() => go({ phase: 'idle' })}>OK</${Button}>
        </div>
      </div>
    </div>`;
  } else if (st.phase === 'confirm' || st.phase === 'busy') {
    const busy = st.phase === 'busy';
    const s = v.diff?.stats ?? {};
    const what = v.op === 'create'
      ? html`Undo deletes <code>${v.path}</code>, because this change created it.`
      : html`Undo puts <code>${v.path}</code> back the way it was before ${who.name} ${opVerb(v.op)} it: ${plural(s.removed ?? 0, 'line')} come back, ${plural(s.added ?? 0, 'line')} go away.`;
    body = html`<div class="sb-confirm" role="group" aria-labelledby="sb-confirm-h"
      onKeyDown=${(e) => { if (e.key === 'Escape' && !busy) { e.stopPropagation(); go({ phase: 'idle' }); } }}>
      <h3 id="sb-confirm-h">Take this change back?</h3>
      <p>${what}</p>
      ${blocked ? html`<p class="sb-confirm-warn">${author(blocked, runsById).name} changed this file again at ${when(blocked.created_at)}, so undo that newer change first. Rewinding this one now could wipe its work.</p>` : null}
      <div class="row">
        ${blocked
          // Out-of-order undo is refused here, not left to the server: it only compares file text, so a newer change that
          // left the same text would be silently rewound past.
          ? html`<${Button} size="sm" variant="gold-outline" href=${fileHref(blocked.path, blocked.id)}>Show the newest change</${Button}>`
          : html`<${Button} size="sm" variant="danger" busy=${busy} disabled=${busy} onClick=${doUndo}>${busy ? 'Undoing…' : 'Undo it'}</${Button}>`}
        <${Button} size="sm" disabled=${busy} onClick=${() => go({ phase: 'idle' })}>Keep it</${Button}>
      </div>
    </div>`;
  } else {
    body = html`<${Button} variant="gold-outline" size="sm" onClick=${() => go({ phase: 'confirm' })}><${SbIcon} name="undo" />Undo this change</${Button}>`;
  }
  return html`<div class="sb-undo" ref=${zone}>${body}</div>`;
}

function ChangeView({ version, runsById, history, onUndone }) {
  if (version.error) {
    return html`<div class="sb-pad"><${SbError} error=${version.error} onRetry=${version.reload}
      note=${version.error.code === 'NOT_FOUND' ? 'That version is not in the log. The link may come from another data folder.' : null}>
      <${Button} size="sm" href="/sandbox">Back to the folder</${Button}></${SbError}></div>`;
  }
  const v = version.data;
  if (!v) return html`<p class="sys-note sb-pad">Turning the card over…</p>`;
  const who = author(v, runsById);
  return html`<div class="sb-change" key=${v.id}>
    <div class="sb-change-head">
      <${AgentArt} seed=${who.seed} class="avatar" />
      <div class="sb-change-title">
        <h3>${who.name} <span class="sb-verb">${opVerb(v.op)}</span> <code>${baseName(v.path)}</code></h3>
        <p class="meta">${when(v.created_at)} · <${Delta} stats=${v.diff?.stats} />${who.href ? html` · <a href=${who.href}>${who.linkText}</a>` : null}</p>
        ${who.prompt ? html`<p class="task sb-task"><span>Task</span> <b>${who.prompt}</b></p>` : null}
      </div>
      <${UndoZone} v=${v} who=${who} history=${history} runsById=${runsById} onDone=${onUndone} />
    </div>
    <p class="sb-diff-legend"><span><b class="sb-add">+</b> added line</span><span><b class="sb-del">−</b> removed line</span><span>Numbers: before, after</span></p>
    <${DiffLines} key=${v.id} ops=${v.diff?.ops} label=${`Line changes to ${v.path}`} />
  </div>`;
}

function FileView({ path, file, history }) {
  if (file.error) {
    const last = history.data?.find((v) => v.path === path);
    const goneByUndo = file.error.code === 'NOT_FOUND' && last?.op === 'create' && last.undone_at;
    return html`<div class="sb-pad"><${SbError} error=${file.error} onRetry=${file.reload}
      note=${goneByUndo ? 'Its creation was undone, so the folder no longer has it. The change log still keeps every version.'
        : file.error.code === 'PATH_REJECTED' ? 'This is the same rule that stops agents. Pick a file from the folder instead.' : null}>
      ${goneByUndo ? html`<${Button} size="sm" href=${fileHref(path, last.id)}>See the undone change</${Button}>` : null}
      <${Button} size="sm" href="/sandbox">Back to the folder</${Button}>
    </${SbError}></div>`;
  }
  if (!file.data) return html`<p class="sys-note sb-pad">Opening ${baseName(path)}…</p>`;
  return html`<${FileLines} text=${file.data.content} label=${`Contents of ${path}`} />`;
}

function Viewer({ path, file, version, vId, history, runsById, tab, setTab, onUndone, folderEmpty, latestPlay }) {
  const bodyRef = useRef(null);
  useEffect(() => { bodyRef.current?.scrollTo?.(0, 0); }, [path, vId, tab]);
  if (!path) {
    const latest = history.data?.find((v) => !v.undone_at) ?? history.data?.[0];
    const showLatest = !vId && latestPlay.data;
    return html`<section class=${`panel sb-viewer${showLatest ? ' has-latest' : ''}`} aria-labelledby="sb-pick-h">
      <div class="first-cast sb-pad sb-pick">
        <h2 id="sb-pick-h">${folderEmpty ? 'Nothing to read yet' : vId && version.loading ? 'Finding that change…' : 'Pick a file'}</h2>
        <p>${folderEmpty ? 'Files agents write land in the folder on the left, and every version is kept in the log.'
          : 'Open a file from the folder to read it with line numbers, or pick a change from the log to see exactly what an agent did.'}</p>
        ${version.error ? html`<${ChangeView} version=${version} runsById=${runsById} history=${history.data} onUndone=${onUndone} />` : null}
        ${latest ? html`<div class="row"><${Button} icon="replay" href=${fileHref(latest.path, latest.id)}>Open the latest change</${Button}></div>` : null}
      </div>
      ${showLatest ? html`<div class="sb-body sb-latest" tabindex="0" aria-labelledby="sb-latest-h">
        <h2 class="sb-latest-h" id="sb-latest-h">Latest play</h2>
        <${ChangeView} version=${latestPlay} runsById=${runsById} history=${history.data} onUndone=${onUndone} />
      </div>` : null}
    </section>`;
  }
  const text = file.data?.content;
  const lines = text != null ? linesOf(text).length : null;
  const size = text != null ? new TextEncoder().encode(text).length : null;
  const last = history.data?.find((v) => v.path === path);
  const lastWho = last ? author(last, runsById) : null;
  const showChange = vId && tab === 'change';
  return html`<section class="panel sb-viewer" aria-labelledby="sb-file-h">
    <header class="run-head sb-head">
      <span class="sb-tile" aria-hidden="true"><${SbIcon} name="file" /></span>
      <div class="run-title">
        <h2 id="sb-file-h">${baseName(path)}</h2>
        <p class="meta"><code><span class="sb-dir-part">${dirName(path)}</span>${baseName(path)}</code>${lines != null ? ` · ${plural(lines, 'line')} · ${bytes(size)}` : ''}${lastWho
          ? ` · last ${opVerb(last.op)} by ${lastWho.name}, ${when(last.created_at)}` : ''}</p>
      </div>
      ${vId ? html`<${Seg} legend="Show" name="sb-tab" value=${tab} onChange=${setTab} options=${[['change', 'The change'], ['file', 'File now']]} />` : null}
    </header>
    <div class="sb-body" ref=${bodyRef} tabindex="0" aria-label=${showChange ? `Change to ${path}` : `Contents of ${path}`}>
      ${showChange
        ? html`<${ChangeView} version=${version} runsById=${runsById} history=${history.data} onUndone=${onUndone} />`
        : html`<${FileView} path=${path} file=${file} history=${history} />`}
    </div>
  </section>`;
}

export default function Sandbox({ query }) {
  const qPath = query.get('path') || null;
  const vId = query.get('v') || null;
  const [tab, setTab] = useState('change');
  const [scope, setScope] = useState('file');
  useEffect(() => { setTab('change'); }, [vId]);
  useEffect(() => { setScope('file'); }, [qPath]);

  const version = useLoad(vId, () => api.get(`/api/file/version?id=${encodeURIComponent(vId)}`));
  const path = qPath ?? version.data?.path ?? null; // a bare ?v= link still opens its file
  const tree = useLoad('tree', () => api.get('/api/files'));
  const file = useLoad(path, () => api.get(`/api/file?path=${encodeURIComponent(path)}`));
  const histKey = path && scope === 'file' ? path : '*';
  const history = useLoad(histKey, () => api.get(histKey === '*' ? '/api/file/history' : `/api/file/history?path=${encodeURIComponent(histKey)}`));
  // With nothing open, the stage previews the newest live change in the folder.
  const latestId = !path && !vId && histKey === '*' ? ((history.data ?? []).find((v) => !v.undone_at)?.id ?? null) : null;
  const latestPlay = useLoad(latestId, () => api.get(`/api/file/version?id=${encodeURIComponent(latestId)}`));
  const runs = useLoad('runs', () => api.get(`/api/runs?limit=${RUNS_LOOKUP}`));
  const status = useLoad('status', () => api.get('/api/status'));
  const runsById = useMemo(() => new Map((runs.data ?? []).map((r) => [r.id, r])), [runs.data]);

  const refreshAll = useCallback(() => {
    tree.reload(); history.reload(); runs.reload(); file.reload(); version.reload(); latestPlay.reload();
  }, [tree.reload, history.reload, runs.reload, file.reload, version.reload, latestPlay.reload]);

  const timer = useRef(null);
  const refreshRef = useRef(refreshAll);
  refreshRef.current = refreshAll;
  useEffect(() => () => clearTimeout(timer.current), []);
  const soon = () => { clearTimeout(timer.current); timer.current = setTimeout(() => refreshRef.current(), REFRESH_DEBOUNCE_MS); };
  useEvent('file', soon);
  useEvent('reconnected', soon);

  const folderEmpty = !!tree.data && !tree.data.entries.length;
  return html`<div class="sb-grid">
    <div class="sb-left">
      <${Tree} tree=${tree} current=${path} listCap=${status.data?.config?.maxListEntries ?? FALLBACK_LIST_CAP} />
      <${HouseRules} status=${status.data} />
    </div>
    <${Viewer} path=${path} file=${file} version=${version} vId=${vId} history=${history} runsById=${runsById}
      tab=${tab} setTab=${setTab} onUndone=${refreshAll} folderEmpty=${folderEmpty} latestPlay=${latestPlay} />
    <${ChangeLog} historyCap=${status.data?.config?.historyLimit ?? FALLBACK_HISTORY_CAP} history=${history} runsById=${runsById} path=${path} scope=${scope} setScope=${setScope} vId=${vId} />
  </div>`;
}
