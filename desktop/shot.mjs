// Drives the real desktop app (over its debugging port) for checks and screenshots: `node shot.mjs <script.mjs>` or `node shot.mjs` for a launch check.
// The script's default export gets { page, shots, data } and runs against a throwaway data folder.
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import electronPath from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const data = fs.mkdtempSync(join(os.tmpdir(), 'spuddeck-shot-'));
const exe = process.env.SPUDDECK_EXE; // set to the packaged SpudDeck.exe to check a real build
const shots = resolve(process.env.SHOTS ?? join(data, 'shots'));
fs.mkdirSync(shots, { recursive: true });

const CDP = 9333;
const child = spawn(exe ?? electronPath, [`--remote-debugging-port=${CDP}`, ...(exe ? [] : [here])], {
  stdio: 'inherit', env: { ...process.env, SPUDDECK_USER_DATA: data, SPUDDECK_PORT: process.env.SPUDDECK_PORT ?? '0' },
});
let browser;
try {
  for (let i = 0; !browser; i++) {
    try { browser = await chromium.connectOverCDP(`http://127.0.0.1:${CDP}`); } catch (e) { if (i > 60) throw e; await new Promise((r) => setTimeout(r, 500)); }
  }
  let page;
  for (let i = 0; !(page = browser.contexts()[0]?.pages().find((p) => p.url().startsWith('http://127.0.0.1'))); i++) {
    if (i > 60) throw new Error('No window appeared.');
    await new Promise((r) => setTimeout(r, 500));
  }
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.waitForSelector('.bar', { timeout: 30_000 });
  if (process.argv[2]) await (await import(pathToFileURL(resolve(process.argv[2])).href)).default({ page, shots, data });
  else await page.screenshot({ path: join(shots, 'launch.png') });
  if (errors.length) throw new Error(`Page errors: ${errors.join(' | ')}`);
  console.log(`ok, screenshots in ${shots}`);
} finally {
  await browser?.close().catch(() => {});
  child.kill();
}
