// Trial B: download the official Ollama installer, check its signature, open it outside our package, then look for the API.
// Works unpackaged (`node get-ollama.mjs [direct|powershell|explorer]`) and inside the MSIX trial build (trialWindow).
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { pathToFileURL } from 'node:url';

export const INSTALLER_URL = 'https://ollama.com/download/OllamaSetup.exe';
export const PUBLISHER = 'Ollama Inc.';
export const METHODS = ['explorer', 'powershell', 'direct'];
// Not %TEMP%: new files under AppData are private to an MSIX package, so a process outside it would not find them.
export const DOWNLOADS = process.env.SPUD_DOWNLOAD_DIR ?? join(os.homedir(), 'Downloads'); // env override: test runs on a dev PC

// Values travel in env vars, never inside the script text. PSModulePath is dropped so Windows PowerShell finds its own modules.
function ps(script, env = {}) {
  const clean = { ...process.env, ...env };
  delete clean.PSModulePath;
  return new Promise((resolve, reject) => execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script],
    { env: clean, windowsHide: true, maxBuffer: 1e6 }, (e, out, err) => (e ? reject(new Error(err || e.message)) : resolve(out.trim()))));
}

export async function download(dest, onProgress = () => {}) {
  const res = await fetch(INSTALLER_URL);
  if (!res.ok || new URL(res.url).protocol !== 'https:') throw new Error(`Download failed: ${res.status} ${res.url}`);
  const total = Number(res.headers.get('content-length'));
  let got = 0;
  const body = Readable.fromWeb(res.body).on('data', (c) => onProgress((got += c.length), total));
  await pipeline(body, fs.createWriteStream(dest + '.partial'));
  if (total && got !== total) throw new Error(`Download cut short: ${got} of ${total} bytes`);
  fs.renameSync(dest + '.partial', dest);
  return { bytes: got };
}

// Accept only a signature Windows calls Valid AND whose certificate names the expected company.
export async function verify(file) {
  const r = JSON.parse(await ps(`$s = Get-AuthenticodeSignature -LiteralPath $env:F
    $c = $s.SignerCertificate
    [pscustomobject]@{ status = "$($s.Status)"; name = [string]$(if ($c) { $c.GetNameInfo('SimpleName', $false) }); subject = [string]$(if ($c) { $c.Subject }) } | ConvertTo-Json -Compress`, { F: file }));
  const ok = r.status === 'Valid' && r.name === PUBLISHER && /(^|, )O=Ollama Inc\.(,|$)/.test(r.subject) && /(^|, )C=CA(,|$)/.test(r.subject);
  return { ok, ...r };
}

// "powershell": installer is a grandchild of the app. "explorer": the desktop shell starts it. "direct": control case.
export async function open(file, method) {
  if (method === 'explorer') spawn('explorer.exe', [file], { detached: true, stdio: 'ignore' }).unref();
  else if (method === 'powershell') await ps('Start-Process -FilePath $env:F', { F: file });
  else spawn(file, [], { detached: true, stdio: 'ignore' }).unref();
}

// Which package (if any) do the running installer processes belong to? "none" is what we want.
export async function installerProcesses() {
  const out = await ps(`Add-Type -Namespace W -Name K -MemberDefinition '
[DllImport("kernel32.dll")] public static extern IntPtr OpenProcess(uint a, bool i, int pid);
[DllImport("kernel32.dll")] public static extern bool CloseHandle(IntPtr h);
[DllImport("kernel32.dll", CharSet=CharSet.Unicode)] public static extern int GetPackageFullName(IntPtr h, ref int len, System.Text.StringBuilder name);'
    $r = foreach ($p in Get-Process -Name 'OllamaSetup*' -ErrorAction SilentlyContinue) {
      $h = [W.K]::OpenProcess(0x1000, $false, $p.Id); $len = 256; $sb = New-Object System.Text.StringBuilder 256
      $rc = [W.K]::GetPackageFullName($h, [ref]$len, $sb); [void][W.K]::CloseHandle($h)
      [pscustomobject]@{ id = $p.Id; name = $p.ProcessName; package = $(if ($rc -eq 0) { "$sb" } elseif ($rc -eq 15700) { 'none' } else { "error $rc" }) }
    }
    ConvertTo-Json -Compress -InputObject @($r)`);
  return JSON.parse(out || '[]');
}

export async function reachable() {
  try { return (await (await fetch('http://127.0.0.1:11434/api/version', { signal: AbortSignal.timeout(3000) })).json()).version; } catch { return null; }
}

export async function run(method, log, file = join(DOWNLOADS, 'OllamaSetup.exe')) {
  log(`Ollama API before: ${(await reachable()) ?? 'not reachable'}`);
  if (!fs.existsSync(file)) {
    log(`Downloading ${INSTALLER_URL} to Downloads`);
    log(`Downloaded ${(await download(file)).bytes} bytes`);
  }
  const v = await verify(file);
  log(`Signature: ${v.status}, ${v.name} -> ${v.ok ? 'accepted' : 'REJECTED'}`);
  if (!v.ok) return false;
  await open(file, method);
  await new Promise((r) => setTimeout(r, 8000));
  log(`Installer processes (${method}): ${JSON.stringify(await installerProcesses())}`);
  log(`Ollama API after: ${(await reachable()) ?? 'not reachable'}`);
  return true;
}

export async function trialWindow(app) {
  const { dialog } = await import('electron');
  const file = join(app.getPath('downloads'), 'OllamaSetup.exe');
  const logFile = join(app.getPath('downloads'), 'spuddeck-msix-trial.txt');
  let last = '';
  const log = (line) => { fs.appendFileSync(logFile, `${new Date().toISOString()} ${line}\n`); last += line + '\n'; };
  for (;;) {
    const { response } = await dialog.showMessageBox({ title: 'MSIX trial', message: 'Get Ollama (trial)', detail: last || 'Pick how to open the installer. On its first screen, do NOT click Install: close it, then try the next one.',
      buttons: [...METHODS.map((m) => `Open via ${m}`), 'Close'], cancelId: METHODS.length });
    if (response === METHODS.length) return;
    last = '';
    try { await run(METHODS[response], log, file); } catch (e) { log(`Failed: ${e.message}`); }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await run(process.argv[2] ?? 'explorer', console.log);
}
