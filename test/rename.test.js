import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { openDb } from '../src/db.js';
import { migrateKeys } from '../public/js/migrate.js';

test('a database made under the old name keeps being used, with its rows', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'spuddeck-old-'));
  try {
    openDb(dir).close();
    fs.renameSync(path.join(dir, 'spuddeck.db'), path.join(dir, 'local-ai.db'));
    const old = openDb(dir);
    old.run("INSERT INTO settings (key, value) VALUES ('kept', '1')");
    old.close();
    const again = openDb(dir);
    assert.equal(again.get("SELECT value FROM settings WHERE key = 'kept'").value, '1');
    again.close();
    assert.equal(fs.existsSync(path.join(dir, 'spuddeck.db')), false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('old environment variables still work, and new ones win', () => {
  const read = (env) => execFileSync(process.execPath, ['--input-type=module', '-e',
    "const { config } = await import('./src/config.js'); process.stdout.write(String(config.port))"],
    { env: { ...process.env, SPUDDECK_PORT: undefined, LOCAL_AI_PORT: undefined, ...env }, encoding: 'utf8' });
  assert.equal(read({ LOCAL_AI_PORT: '5001' }), '5001');
  assert.equal(read({ LOCAL_AI_PORT: '5001', SPUDDECK_PORT: '5002' }), '5002');
});

test('saved browser settings move to the new keys without overwriting newer ones', () => {
  const store = Object.create({
    getItem(k) { return Object.hasOwn(this, k) ? this[k] : null; },
    setItem(k, v) { this[k] = String(v); },
    removeItem(k) { delete this[k]; },
  });
  Object.assign(store, { 'local-ai:sound': 'on', 'local-ai:selected-agent': 'old', 'spuddeck:selected-agent': 'new', other: 'x' });
  migrateKeys(store);
  assert.deepEqual({ ...store }, { 'spuddeck:selected-agent': 'new', 'spuddeck:sound': 'on', other: 'x' });
});
