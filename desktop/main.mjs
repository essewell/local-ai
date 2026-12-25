// The desktop window: runs the same local server inside the app and shows it in a locked-down browser window.
import { app, BrowserWindow, Menu, session, shell, dialog } from 'electron';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// A steady port keeps the page's saved choices between launches; any free one if something else has it.
const PREFERRED_PORT = 47831;
const base = app.isPackaged ? join(process.resourcesPath, 'srv') : fileURLToPath(new URL('../', import.meta.url));
app.setName('SpudDeck');
if (process.env.SPUDDECK_USER_DATA) app.setPath('userData', process.env.SPUDDECK_USER_DATA); // test runs
process.env.SPUDDECK_DATA_DIR ??= join(app.getPath('userData'), 'data');
process.env.SPUDDECK_WORKSPACE ??= join(app.getPath('userData'), 'workspace');

function log(...what) {
  try { fs.appendFileSync(join(app.getPath('userData'), 'spuddeck.log'), `${new Date().toISOString()} ${what.join(' ')}\n`); } catch { /* logging never stops the app */ }
}
process.on('uncaughtExceptionMonitor', (e) => log('uncaught', e.stack));

let win = null;
let server = null;

async function start() {
  const { createApp } = await import(pathToFileURL(join(base, 'src/app.js')).href);
  const secret = randomBytes(24).toString('hex');
  server = createApp({ secret, desktop: true });
  let port;
  try { port = await server.listen(Number(process.env.SPUDDECK_PORT ?? PREFERRED_PORT)); }
  catch (e) { if (e.code !== 'EADDRINUSE') throw e; port = await server.listen(0); }
  const origin = `http://127.0.0.1:${port}`;

  // Only this window holds the secret, so other programs on the PC can't drive the server.
  await session.defaultSession.cookies.set({ url: origin, name: 'spuddeck', value: secret, httpOnly: true, sameSite: 'strict' });
  session.defaultSession.setPermissionRequestHandler((_wc, permission, done) => done(permission === 'clipboard-sanitized-write'));

  win = new BrowserWindow({
    width: 1360, height: 860, minWidth: 420, minHeight: 560, show: false,
    backgroundColor: '#17130f', autoHideMenuBar: true, title: 'SpudDeck',
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: true },
  });
  const external = (url) => { if (url.startsWith('https://')) shell.openExternal(url); };
  win.webContents.setWindowOpenHandler(({ url }) => { external(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith(origin + '/')) { e.preventDefault(); external(url); } });
  win.once('ready-to-show', () => win.show());
  win.on('closed', () => { win = null; });
  await win.loadURL(origin + '/');
  log('window open', String(port));
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.on('window-all-closed', () => app.quit());
  let closed = false;
  app.on('will-quit', (e) => {
    if (closed || !server) return;
    e.preventDefault();
    closed = true;
    server.close().catch((err) => log('close', err.message)).finally(() => app.quit());
  });
  // No top-level await: an ESM main process would block 'ready'.
  app.whenReady().then(() => { Menu.setApplicationMenu(null); return start(); }).catch((e) => {
    log('start failed', e.stack);
    dialog.showErrorBox("SpudDeck couldn't start", `${e.message}\n\nThe details are in ${join(app.getPath('userData'), 'spuddeck.log')}`);
    app.quit();
  });
}
