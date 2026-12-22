import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { resolveInWorkspace, createSandbox } from '../src/sandbox.js';
import { openDb } from '../src/db.js';
import { lineDiff } from '../src/diff.js';
import { validateCall } from '../src/tools.js';

const mk = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws-'));
  const root = path.join(dir, 'ws');
  fs.mkdirSync(root);
  return { dir, root };
};

test('rejects every way out of the workspace', () => {
  const { root } = mk();
  const bad = ['../x', '..\\x', 'a/../../x', 'C:\\Windows\\win.ini', 'c:x', '/etc/passwd', '\\\\server\\share\\x', '//server/share',
    '\\\\?\\C:\\x', 'notes.txt:secret', 'CON', 'nul.txt', 'aux', 'a\0b', 'trail.', 'a/b /c', 'q?.md', 'COM1.log'];
  for (const p of bad) assert.throws(() => resolveInWorkspace(root, p), { code: 'PATH_REJECTED' }, p);
  assert.equal(resolveInWorkspace(root, 'notes/idea.md'), path.join(root, 'notes', 'idea.md'));
  assert.equal(resolveInWorkspace(root, './a\\b.txt'), path.join(root, 'a', 'b.txt'));
});

test('refuses links that point outside (junction on Windows, symlink elsewhere)', () => {
  const { dir, root } = mk();
  const outside = path.join(dir, 'outside');
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, 'secret.txt'), 'nope');
  const link = path.join(root, 'escape');
  try {
    if (process.platform === 'win32') execFileSync('cmd', ['/c', 'mklink', '/J', link, outside], { stdio: 'ignore' });
    else fs.symlinkSync(outside, link);
  } catch { return; } // cannot create links here; covered on machines that can
  assert.throws(() => resolveInWorkspace(root, 'escape/secret.txt'), { code: 'PATH_REJECTED' });
  assert.throws(() => resolveInWorkspace(root, 'escape/new.txt'), { code: 'PATH_REJECTED' });
});

test('writes are versioned; undo refuses to clobber newer work', () => {
  const { root } = mk();
  const sb = createSandbox({ db: openDb(':memory:'), root });
  const v1 = sb.write('a.md', 'one\n');
  const v2 = sb.write('a.md', 'one\ntwo\n');
  assert.equal(v2.diff.stats.added, 1);
  assert.throws(() => sb.undo(v1.id), /newer change|changed after/);
  sb.undo(v2.id);
  assert.equal(sb.read('a.md'), 'one\n');
  sb.undo(v1.id);
  assert.throws(() => sb.read('a.md'), { code: 'NOT_FOUND' });
  assert.throws(() => sb.write('big.txt', 'x'.repeat(300 * 1024)), /capped/);
});

test('line diff keeps order and counts', () => {
  const d = lineDiff('a\nb\nc', 'a\nB\nc\nd');
  assert.deepEqual(d.stats, { added: 2, removed: 1 });
  assert.deepEqual(d.ops.map((o) => o.op), ['=', '-', '+', '=', '+']);
});

test('tool-call validation treats model output as untrusted', () => {
  const ok = validateCall({ function: { name: 'read_file', arguments: '{"path":"a.md"}' } }, ['read_file']);
  assert.deepEqual(ok, { name: 'read_file', args: { path: 'a.md' } });
  assert.match(validateCall({ function: { name: 'read_file', arguments: '{bad' } }, ['read_file']).error, /valid JSON/);
  assert.match(validateCall({ function: { name: 'shell', arguments: {} } }, ['read_file']).error, /Unknown tool/);
  assert.match(validateCall({ function: { name: 'write_file', arguments: { path: 'a' } } }, ['write_file']).error, /content/);
  assert.match(validateCall({ function: { name: 'read_file', arguments: { path: 'a' } } }, []).error, /not enabled/);
  assert.match(validateCall({ function: { name: 'read_file', arguments: { path: 1 } } }, ['read_file']).error, /string/);
});
