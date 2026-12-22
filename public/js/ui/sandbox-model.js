// Pure helpers for the Sandbox view: folder tree, diff hunks with collapsed context, change pips, authorship.
// No DOM and no Preact, so node can check them directly.

export const CONTEXT_LINES = 3; // unchanged lines kept around each change
export const MIN_GAP = 4;       // shorter unchanged runs stay visible; folding 2 lines saves nothing
export const CHANGE_PIPS = 5;
export const KB = 1024;

export const bytes = (n) => (n == null ? '' : n < KB ? `${n} B` : `${(n / KB).toFixed(n < 10 * KB ? 1 : 0)} KB`);
export const baseName = (p = '') => p.split('/').pop();
export const dirName = (p = '') => (p.includes('/') ? p.slice(0, p.lastIndexOf('/') + 1) : '');

// Text lines as shown: a trailing newline does not make an extra empty line.
export function linesOf(text) {
  if (!text) return [];
  const lines = text.split('\n');
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

// Flat { path, type, bytes } entries into nested folders, folders first, then files, each by name.
export function buildTree(entries = []) {
  const root = { name: '', path: '', type: 'dir', children: [] };
  const dirs = new Map([['', root]]);
  const ensureDir = (p) => {
    if (dirs.has(p)) return dirs.get(p);
    const parent = ensureDir(dirName(p).replace(/\/$/, ''));
    const node = { name: baseName(p), path: p, type: 'dir', children: [] };
    parent.children.push(node);
    dirs.set(p, node);
    return node;
  };
  for (const e of entries) {
    if (e.type === 'dir') ensureDir(e.path);
    else ensureDir(dirName(e.path).replace(/\/$/, '')).children.push({ name: baseName(e.path), path: e.path, type: 'file', bytes: e.bytes });
  }
  const sort = (n) => {
    n.children.sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === 'dir' ? -1 : 1));
    n.children.forEach((c) => c.type === 'dir' && sort(c));
    n.files = n.children.reduce((s, c) => s + (c.type === 'file' ? 1 : c.files), 0);
  };
  sort(root);
  return root;
}

// Diff ops ({ op: '=' | '+' | '-', t }) into numbered lines, with long unchanged runs folded into gaps.
// a = line number before the change, b = after. Gaps carry their lines so the view can unfold them.
export function hunks(ops = [], context = CONTEXT_LINES) {
  const lines = [];
  let a = 0, b = 0;
  for (const o of ops) {
    if (o.op === '=') lines.push({ op: '=', t: o.t, a: ++a, b: ++b });
    else if (o.op === '-') lines.push({ op: '-', t: o.t, a: ++a, b: null });
    else lines.push({ op: '+', t: o.t, a: null, b: ++b });
  }
  const out = [];
  let i = 0;
  while (i < lines.length) {
    if (lines[i].op !== '=') { out.push(lines[i++]); continue; }
    let j = i;
    while (j < lines.length && lines[j].op === '=') j++;
    const run = lines.slice(i, j);
    const keepHead = i === 0 ? 0 : context;          // after a change
    const keepTail = j === lines.length ? 0 : context; // before a change
    if (run.length - keepHead - keepTail >= MIN_GAP) {
      out.push(...run.slice(0, keepHead));
      out.push({ op: 'gap', at: i + keepHead, lines: run.slice(keepHead, run.length - keepTail) });
      out.push(...run.slice(run.length - keepTail));
    } else out.push(...run);
    i = j;
  }
  return out;
}

// Five pips that split like the change: added, removed, then untouched. Always at least one of each kind present.
export function changePips(added = 0, removed = 0, pips = CHANGE_PIPS) {
  const total = added + removed;
  if (!total) return Array(pips).fill('none');
  const scale = Math.min(pips, total);
  let add = Math.round((added / total) * scale);
  let del = scale - add;
  if (added && !add) { add = 1; del = Math.max(0, del - 1); }
  if (removed && !del) { del = 1; add = Math.max(0, add - 1); }
  return [...Array(add).fill('add'), ...Array(del).fill('del'), ...Array(pips - add - del).fill('none')];
}

const OP_VERB = { create: 'created', write: 'rewrote', append: 'appended to' };
export const opVerb = (op) => OP_VERB[op] ?? op;

// Who played a version: the agent behind its run, an arena or experiment turn, or no run at all.
export function author(v, runsById) {
  const run = v.run_id ? runsById.get(v.run_id) : null;
  if (run) {
    const name = run.agent_name ?? run.label ?? run.model;
    return { name, seed: run.avatar_seed ?? run.id, href: `/replays?run=${encodeURIComponent(run.id)}`, linkText: 'Replay the run', prompt: run.prompt, kind: run.kind };
  }
  if (v.run_id) return { name: `Run ${v.run_id.slice(0, 8)}`, seed: v.run_id, href: `/replays?run=${encodeURIComponent(v.run_id)}`, linkText: 'Replay the run' };
  if (v.path?.startsWith('cowrite/')) return { name: 'Co-write experiment', seed: v.path, href: '/experiments', linkText: 'See experiments' };
  return { name: 'Outside a run', seed: v.id, href: null };
}

// The newest change to a path that is still in effect (the only one undo can rewind cleanly).
export const newestLive = (history, path) => history?.find((h) => h.path === path && !h.undone_at) ?? null;
