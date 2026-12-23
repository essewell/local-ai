// Bare Electron window around the unchanged server. Server runs in the main process; renderer is sandboxed.
import { app, BrowserWindow, powerMonitor } from 'electron';
import fs from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const base = app.isPackaged ? join(process.resourcesPath, 'srv') : fileURLToPath(new URL('../../', import.meta.url));
process.env.LOCAL_AI_DATA_DIR ??= join(app.getPath('userData'), 'data');
process.env.LOCAL_AI_WORKSPACE ??= join(app.getPath('userData'), 'workspace');

// Why did it stop? The packaged app once stopped answering mid-test and left no trace; this file is the trace.
const trace = (...what) => {
  try { fs.mkdirSync(app.getPath('userData'), { recursive: true }); fs.appendFileSync(join(app.getPath('userData'), 'spuddeck-trial.log'), `${new Date().toISOString()} ${process.pid} ${what.join(' ')}\n`); } catch {}
};
trace('start');
process.on('uncaughtExceptionMonitor', (e) => trace('uncaught', e.stack));
app.on('before-quit', () => trace('before-quit'));
app.on('quit', (_e, code) => trace('quit', code));
app.on('render-process-gone', (_e, _w, d) => trace('render-process-gone', d.reason, d.exitCode));
app.on('child-process-gone', (_e, d) => trace('child-process-gone', d.type, d.reason, d.exitCode));

if (!app.requestSingleInstanceLock()) app.quit();
else app.whenReady().then(async () => { // no top-level await: ESM main would block 'ready'
  const { createApp } = await import(pathToFileURL(join(base, 'src/app.js')).href);
  const server = createApp();
  const port = await server.listen(Number(process.env.LOCAL_AI_PORT ?? 0));
  const win = new BrowserWindow({ width: 1280, height: 800, autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false } });
  // idle seconds near 0 means somebody was at the keyboard or mouse when it closed
  win.on('close', () => trace('window closed', `focused=${win.isFocused()}`, `inputIdle=${powerMonitor.getSystemIdleTime()}s`));
  win.on('session-end', () => trace('windows session ending'));
  await win.loadURL(`http://127.0.0.1:${port}/`);

  // Only the MSIX trial build ships this file (see ../msix/builder.json).
  const extra = join(process.resourcesPath ?? '', 'get-ollama.mjs');
  if (app.isPackaged && fs.existsSync(extra)) (await import(pathToFileURL(extra).href)).trialWindow(app);
});
app.on('window-all-closed', () => app.quit());
