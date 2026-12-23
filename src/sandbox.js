// The workspace boundary, enforced in code. Agents get relative paths only; everything else is refused.
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { Err } from './errors.js';
import { newId, now } from './db.js';
import { lineDiff } from './diff.js';

const WIN_RESERVED = /^(con|prn|aux|nul|com\d|lpt\d|conin\$|conout\$)(\..*)?$/i;

// Returns the absolute path for a workspace-relative path, or throws PATH_REJECTED.
export function resolveInWorkspace(root, rel) {
  if (typeof rel !== 'string') throw Err.pathRejected('Path must be a string.');
  const p = rel.trim();
  if (p === '' || p === '.' || p === './') return root;
  if (p.includes('\0')) throw Err.pathRejected('Path contains a NUL byte.');
  if (/^[a-zA-Z]:/.test(p) || path.isAbsolute(p) || p.startsWith('\\\\') || p.startsWith('//') || /^[\\/]/.test(p)) {
    throw Err.pathRejected(`"${rel}" is absolute. Use a path inside the workspace, like "notes/idea.md".`);
  }
  if (p.includes(':')) throw Err.pathRejected('Colons are not allowed in paths (drive letters and alternate data streams).');
  const segs = p.split(/[\\/]+/);
  if (segs.some((s) => s === '..')) throw Err.pathRejected(`"${rel}" climbs out of the workspace with "..".`);
  if (segs.some((s) => WIN_RESERVED.test(s) || /[<>"|?*]/.test(s) || /[. ]$/.test(s) && s !== '.')) {
    throw Err.pathRejected(`"${rel}" uses a reserved Windows name or character.`);
  }
  // Files Explorer acts on by itself (icon fetches over SMB) would let a model reach the network; refuse them.
  if (SHELL_FILES.test(segs[segs.length - 1])) throw Err.pathRejected(`"${rel}" is a Windows shell file type the sandbox refuses.`);
  // Resolve the split segments, not the raw string: outside Windows "\" is a legal file name character.
  const abs = path.resolve(root, ...segs);
  const relCheck = path.relative(root, abs);
  if (relCheck.startsWith('..') || path.isAbsolute(relCheck)) throw Err.pathRejected(`"${rel}" is outside the workspace.`);

  // Defeat symlinks and junctions: the real path of the deepest existing ancestor must stay inside the real root.
  const realRoot = fs.realpathSync(root);
  let probe = abs;
  // lstat, not exists: a dangling link must count as present so its target gets checked (and refused).
  while (!fs.lstatSync(probe, { throwIfNoEntry: false })) probe = path.dirname(probe);
  const realProbe = fs.realpathSync(probe);
  const r = path.relative(realRoot, realProbe);
  if (r.startsWith('..') || path.isAbsolute(r)) throw Err.pathRejected(`"${rel}" resolves outside the workspace through a link.`);
  if (fs.lstatSync(abs, { throwIfNoEntry: false })?.isSymbolicLink()) throw Err.pathRejected(`"${rel}" is a link, which the sandbox refuses.`);
  return abs;
}

const SHELL_FILES = /\.(url|lnk|scf|library-ms|searchconnector-ms)$|^desktop\.ini$/i;
const UTF8 = new TextDecoder('utf-8', { fatal: true });

// Text only, size-capped: decoding binary as UTF-8 would corrupt it on undo, and big files bloat every version row.
function readText(abs, rel) {
  if (fs.statSync(abs).size > config.maxFileBytes) throw Err.invalid(`"${rel}" is larger than ${config.maxFileBytes / 1024} KB.`);
  try { return UTF8.decode(fs.readFileSync(abs)); } catch { throw Err.invalid(`"${rel}" is not a text file, so the sandbox won't touch it.`); }
}

export function createSandbox({ db, bus, root = config.workspaceDir }) {
  fs.mkdirSync(root, { recursive: true });
  const toRel = (abs) => path.relative(root, abs).split(path.sep).join('/');

  function list(rel = '.') {
    const base = resolveInWorkspace(root, rel);
    if (!fs.existsSync(base)) throw Err.notFound(`Folder "${rel}"`);
    const out = [];
    const walk = (dir, depth) => {
      for (const ent of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
        if (out.length >= config.maxListEntries) return;
        if (ent.isSymbolicLink()) continue;
        const abs = path.join(dir, ent.name);
        if (ent.isDirectory()) { out.push({ path: toRel(abs), type: 'dir' }); if (depth < config.sandboxMaxDepth) walk(abs, depth + 1); }
        else if (ent.isFile()) out.push({ path: toRel(abs), type: 'file', bytes: fs.statSync(abs).size });
      }
    };
    walk(base, 0);
    return { entries: out, truncated: out.length >= config.maxListEntries };
  }

  function read(rel) {
    const abs = resolveInWorkspace(root, rel);
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) throw Err.notFound(`File "${rel}"`);
    return readText(abs, rel);
  }

  // Every write is versioned so it can be diffed and undone.
  function write(rel, content, { runId = null, append = false } = {}) {
    if (typeof content !== 'string') throw Err.invalid('content must be text.');
    const abs = resolveInWorkspace(root, rel);
    if (abs === root) throw Err.pathRejected('Give a file name, not the workspace itself.');
    const existed = fs.existsSync(abs);
    if (existed && !fs.statSync(abs).isFile()) throw Err.invalid(`"${rel}" is a folder.`);
    const before = existed ? readText(abs, rel) : null;
    const after = append && before != null ? before + content : content;
    if (Buffer.byteLength(after) > config.maxFileBytes) throw Err.invalid(`Files are capped at ${config.maxFileBytes / 1024} KB.`);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, after, 'utf8');
    const version = { id: newId(), path: toRel(abs), op: existed ? (append ? 'append' : 'write') : 'create', run_id: runId, created_at: now() };
    const diff = lineDiff(before ?? '', after);
    db.run('INSERT INTO file_versions (id, path, before, after, op, run_id, created_at, added, removed) VALUES (?,?,?,?,?,?,?,?,?)',
      version.id, version.path, before, after, version.op, runId, version.created_at, diff.stats.added, diff.stats.removed);
    bus?.emit('file', { ...version, stats: diff.stats });
    return { ...version, diff };
  }

  function history(rel) {
    const p = rel ? toRel(resolveInWorkspace(root, rel)) : null;
    // Only rows written before the counts existed carry their text out for a fallback diff.
    const rows = db.all(`SELECT id, path, op, run_id, undone_at, created_at, added, removed,
        CASE WHEN added IS NULL THEN before END AS before, CASE WHEN added IS NULL THEN after END AS after
      FROM file_versions WHERE (? IS NULL OR path = ?) ORDER BY created_at DESC LIMIT ?`, p, p, config.historyLimit);
    return rows.map(({ before, after, added, removed, ...r }) => ({
      ...r, stats: added == null ? lineDiff(before ?? '', after ?? '').stats : { added, removed },
    }));
  }

  function version(id) {
    const v = db.get('SELECT * FROM file_versions WHERE id = ?', id);
    if (!v) throw Err.notFound('Version');
    return { ...v, diff: lineDiff(v.before ?? '', v.after ?? '') };
  }

  // Undo restores the "before" of a version. Refuses if the file changed since, so undo never clobbers newer work.
  function undo(id) {
    const v = db.get('SELECT * FROM file_versions WHERE id = ?', id);
    if (!v) throw Err.notFound('Version');
    if (v.undone_at) throw Err.invalid('That change was already undone.');
    // Same text isn't enough: a newer live write to this path means this undo would erase it.
    const newer = db.get('SELECT id FROM file_versions WHERE path = ? AND created_at > ? AND undone_at IS NULL AND id != ? LIMIT 1', v.path, v.created_at, v.id);
    if (newer) throw Err.invalid(`"${v.path}" has a newer change. Undo the newer change first.`);
    const abs = resolveInWorkspace(root, v.path);
    const current = fs.existsSync(abs) ? readText(abs, v.path) : null;
    if (current !== v.after) throw Err.invalid(`"${v.path}" changed after this edit. Undo the newer change first.`);
    if (v.before == null) fs.rmSync(abs);
    else fs.writeFileSync(abs, v.before, 'utf8');
    db.run('UPDATE file_versions SET undone_at = ? WHERE id = ?', now(), id);
    bus?.emit('file', { id, path: v.path, op: 'undo' });
    return { id, path: v.path, restored: v.before == null ? 'deleted' : 'previous' };
  }

  return { root, list, read, write, history, version, undo };
}
