// Draws the app icon (the logo from the top bar, on card black) to build/icon.png. Run once: `npm run icon`.
import { app, BrowserWindow } from 'electron';
import fs from 'node:fs';

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 28 28">
<rect x="0.5" y="0.5" width="27" height="27" rx="6" fill="#17130f"/>
<rect x="9.5" y="3.5" width="13" height="17" rx="2.5" fill="none" stroke="#8a6d27" stroke-width="1.6"/>
<rect x="5.5" y="7.5" width="13" height="17" rx="2.5" fill="#1f1a14" stroke="#d4a83a" stroke-width="1.6"/>
<circle cx="12" cy="16" r="3" fill="#d4a83a"/></svg>`;

app.commandLine.appendSwitch('force-device-scale-factor', '1');
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 512, height: 512, show: false, useContentSize: true, frame: false, transparent: true, webPreferences: { offscreen: true } });
  await win.loadURL('data:text/html,' + encodeURIComponent(`<body style="margin:0;background:transparent">${svg}</body>`));
  await new Promise((r) => setTimeout(r, 500));
  const img = await win.webContents.capturePage();
  fs.writeFileSync(new URL('build/icon.png', import.meta.url), img.resize({ width: 512, height: 512 }).toPNG());
  app.quit();
});
