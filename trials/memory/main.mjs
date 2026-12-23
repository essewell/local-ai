// Bare Electron window around the unchanged server. Server runs in the main process; renderer is sandboxed.
import { app, BrowserWindow } from 'electron';
import fs from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const base = app.isPackaged ? join(process.resourcesPath, 'srv') : fileURLToPath(new URL('../../', import.meta.url));
process.env.LOCAL_AI_DATA_DIR ??= join(app.getPath('userData'), 'data');
process.env.LOCAL_AI_WORKSPACE ??= join(app.getPath('userData'), 'workspace');

if (!app.requestSingleInstanceLock()) app.quit();
else app.whenReady().then(async () => { // no top-level await: ESM main would block 'ready'
  const { createApp } = await import(pathToFileURL(join(base, 'src/app.js')).href);
  const server = createApp();
  const port = await server.listen(Number(process.env.LOCAL_AI_PORT ?? 0));
  const win = new BrowserWindow({ width: 1280, height: 800, autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false } });
  await win.loadURL(`http://127.0.0.1:${port}/`);

  // Only the MSIX trial build ships this file (see ../msix/builder.json).
  const extra = join(process.resourcesPath ?? '', 'get-ollama.mjs');
  if (app.isPackaged && fs.existsSync(extra)) (await import(pathToFileURL(extra).href)).trialWindow(app);
});
app.on('window-all-closed', () => app.quit());
