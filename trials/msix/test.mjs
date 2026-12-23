// Signature gate: the real installer passes; unsigned, altered and other-publisher files are rejected. `node test.mjs`
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import { DOWNLOADS, verify } from './get-ollama.mjs';

const real = join(DOWNLOADS, 'OllamaSetup.exe');
const dir = fs.mkdtempSync(join(os.tmpdir(), 'spud-sig-'));
const unsigned = join(dir, 'unsigned.exe'), altered = join(dir, 'altered.exe');
try {
  fs.writeFileSync(unsigned, 'MZ not a real program');
  fs.copyFileSync(real, altered);
  const fd = fs.openSync(altered, 'r+');
  const b = Buffer.alloc(1), at = Math.floor(fs.statSync(altered).size / 2);
  fs.readSync(fd, b, 0, 1, at); b[0] ^= 0xff; fs.writeSync(fd, b, 0, 1, at); fs.closeSync(fd);

  for (const [label, file, expect] of [['official installer', real, true], ['unsigned file', unsigned, false], ['official installer with one byte changed', altered, false], ['validly signed by someone else (node.exe)', process.execPath, false]]) {
    const r = await verify(file);
    console.log(`${r.ok ? 'accepted' : 'rejected'}: ${label} (status ${r.status}, signer ${r.name ?? 'none'})`);
    assert.equal(r.ok, expect, label);
  }
} finally { fs.rmSync(dir, { recursive: true, force: true }); }
